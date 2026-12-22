import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { EffectJournal } from "../store/effects.js";
import {
  runOrServe,
  type ExperimentResult,
  type ExperimentSpec,
  type ExperimentStore,
} from "../store/experiments.js";
import { isEmptyPatch, NO_CHANGE_NOTE, type TirionResult } from "../tirion/worker.js";
import {
  branchName,
  missingRepoReason,
  missingTargetReason,
  openPr,
  postVerdict,
  prHeadSha,
  pushedSha,
  type GhRun,
  type GitRun,
  type PrResult,
  type PrTarget,
} from "./github.js";
import { checkIntegrity } from "./integrity.js";
import { isTestsOnly, prBody, shortName } from "./pr-body.js";
import { sameSha, waitForGate, type GateStatus, type SonarDeps } from "./sonar.js";

/** Reproduction count N and fresh verification orders K (plan defaults). */
export const N_REPRO = 5;
export const K_FRESH_ORDERS = 10;
const MAX_ATTEMPTS = 2;

/** A proven case as the Judge sees it. */
export interface JudgeCase {
  caseId: string;
  repo: string;
  commit: string;
  envHash: string;
  victim: string;
  culprits: string[];
  accomplices: string[];
  /** The full suite in its default order. */
  suite: string[];
  /** Shuffle seeds used in discovery; verification never reuses them. */
  discoverySeeds: number[];
  /** Same list the Doctor gave Tirion. */
  allowedPaths: string[];
  /** The night (YYYY-MM-DD) this case ran in, for the PR footer. */
  night?: string;
}

/** The case plus the repair attempt's patch file. */
export interface VerifyCase extends JudgeCase {
  patchPath: string;
}

export type CheckName =
  | "integrity"
  | "repro-before"
  | "baseline"
  | "repro-after"
  | "alone"
  | "reverse"
  | "full-suite"
  | "fresh-orders";

/** The numbers and test lists behind a check, so reports never parse `detail`. */
export interface CheckData {
  /** Repeated runs (repro-before/after) or fresh orders tried. */
  runs?: number;
  /** Runs that failed (repro-before/after). */
  failed?: number;
  /** Fresh orders that passed. */
  passed?: number;
  /** Tests that failed in this check (baseline: every default-order failure). */
  failing?: string[];
  /** Baseline: failures caused by test order. */
  orderDependent?: string[];
  /** Baseline / full-suite: failures that also fail alone, so not ours. */
  preExisting?: string[];
  /** Alone: whether the victim failed alone before the patch. */
  victimFailedAloneBefore?: boolean;
  /** Fresh orders: the seeds tried, and the one whose order failed. */
  seeds?: number[];
  failedSeed?: number;
  /** Integrity: the rules the patch broke. */
  violations?: string[];
}

export interface Check {
  name: CheckName;
  pass: boolean;
  detail: string;
  data?: CheckData;
}

export interface VerifyDeps {
  store: ExperimentStore;
  /** Runs one experiment (applying the patch whose hash is `spec.patchHash`, or none). */
  run: (spec: ExperimentSpec) => Promise<ExperimentResult>;
}

/** mulberry32: a small deterministic PRNG, so a seed always names the same order. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates with a seeded PRNG. */
export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  const rand = prng(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/**
 * The shuffled order of `items` for `seed`, used for both discovery and the fresh verification
 * orders. The seed is hashed first because mulberry32 mixes small consecutive seeds poorly (seeds
 * 2 and 3 give the same order of 4 tests). Orders for the same seed are identical everywhere, so
 * seeds disjoint from discovery give orders the agents never saw.
 */
export function shuffledOrder<T>(items: readonly T[], seed: number): T[] {
  return seededShuffle(items, createHash("sha256").update(`mafia-discovery:${seed}`).digest().readUInt32BE(0));
}

/** `k` seeds above every discovery seed, so none was ever seen by the agents. */
export function freshSeeds(discoverySeeds: number[], k: number): number[] {
  const start = Math.max(0, ...discoverySeeds) + 1;
  return Array.from({ length: k }, (_, i) => start + i);
}

function failed(result: ExperimentResult, test: string): boolean {
  const outcome = result.outcomes[test];
  return outcome === undefined || outcome === "failed" || outcome === "error" || outcome === "timeout";
}

/**
 * Spec §7.3 steps 1–6, after the §7.4 integrity rules, stopping at the first
 * failed check. Every experiment goes through `runOrServe` with the patch hash
 * (or "none") in its key, so a re-run after a crash is served from the store.
 *
 * "Passes" is relative to a baseline (spec §13.1): the full suite in default
 * order before the patch. A baseline failure that also fails alone is
 * "pre-existing, not ours" and may remain; every other baseline failure is
 * order-dependent and must be gone, and no new failure may appear. The
 * victim, culprits and accomplices must never fail after the patch.
 */
export async function verifyRepair(
  c: VerifyCase,
  patchHash: string,
  deps: VerifyDeps,
): Promise<{ pass: boolean; checks: Check[] }> {
  const patch = readFileSync(c.patchPath);
  const actual = createHash("sha256").update(patch).digest("hex");
  if (actual !== patchHash) throw new Error(`patch ${c.patchPath} has hash ${actual}, not ${patchHash}`);

  const checks: Check[] = [];
  const add = (name: CheckName, pass: boolean, detail: string, data: CheckData) => {
    checks.push({ name, pass, detail, data });
    return pass;
  };
  const done = () => ({ pass: checks.every((check) => check.pass), checks });
  const exp = (order: string[], patched: boolean, replicate = 0) =>
    runOrServe(
      deps.store,
      { repo: c.repo, commit: c.commit, patchHash: patched ? patchHash : "none", order, envHash: c.envHash, replicate },
      deps.run,
    );

  const integrity = checkIntegrity(patch.toString("utf8"), c.allowedPaths);
  if (!add("integrity", integrity.ok, integrity.ok ? "clean" : integrity.violations.join("; "), { violations: integrity.violations })) {
    return done();
  }

  // 1. Before the patch, the minimal failing sequence reproduces N/N.
  const sequence = [...c.culprits, c.victim];
  let before = 0;
  for (let r = 0; r < N_REPRO; r++) if (failed(await exp(sequence, false, r), c.victim)) before++;
  if (!add("repro-before", before === N_REPRO, `${before}/${N_REPRO} failed before the patch`, { runs: N_REPRO, failed: before })) {
    return done();
  }

  // Baseline: the full suite in default order, unpatched; split its failures.
  const caseSet = new Set([c.victim, ...c.culprits, ...c.accomplices]);
  const baseline = await exp(c.suite, false);
  const baseFailures = c.suite.filter((t) => failed(baseline, t));
  const preExisting: string[] = [];
  const orderDependent: string[] = [];
  for (const test of baseFailures) {
    if (!caseSet.has(test) && failed(await exp([test], false), test)) preExisting.push(test);
    else orderDependent.push(test);
  }
  const allowed = new Set(preExisting);
  add(
    "baseline",
    true,
    [
      `${baseFailures.length} failed in default order`,
      `order-dependent: ${orderDependent.join(", ") || "none"}`,
      `pre-existing, not ours: ${preExisting.join(", ") || "none"}`,
    ].join("; "),
    { failing: baseFailures, orderDependent, preExisting },
  );

  // 2. After the patch, the same sequence passes N/N.
  let after = 0;
  for (let r = 0; r < N_REPRO; r++) {
    const result = await exp(sequence, true, r);
    if (sequence.some((t) => failed(result, t))) after++;
  }
  if (!add("repro-after", after === 0, `${after}/${N_REPRO} failed after the patch`, { runs: N_REPRO, failed: after })) {
    return done();
  }

  // 3. Culprit and victim each pass alone (the victim alone before the patch is recorded for the report).
  const victimFailedAloneBefore = failed(await exp([c.victim], false), c.victim);
  const aloneFailures: string[] = [];
  for (const test of sequence) if (failed(await exp([test], true), test)) aloneFailures.push(test);
  if (!add("alone", aloneFailures.length === 0, describe(aloneFailures, "fails alone"), { failing: aloneFailures, victimFailedAloneBefore })) {
    return done();
  }

  // 4. The reverse order passes.
  const reverse = [c.victim, ...c.culprits];
  const reverseResult = await exp(reverse, true);
  const reverseFailures = reverse.filter((t) => failed(reverseResult, t));
  if (!add("reverse", reverseFailures.length === 0, describe(reverseFailures, "fails in reverse order"), { failing: reverseFailures })) {
    return done();
  }

  // 6. The full suite in default order: no new failures, every order-dependent one gone.
  const full = await exp(c.suite, true);
  const fullFailing = c.suite.filter((t) => failed(full, t));
  const fullBad = fullFailing
    .filter((t) => !allowed.has(t))
    .map((t) => (baseFailures.includes(t) ? `still failing: ${t}` : `new failure: ${t}`));
  const fullData = { failing: fullFailing, preExisting: fullFailing.filter((t) => allowed.has(t)) };
  if (!add("full-suite", fullBad.length === 0, fullBad.join("; ") || `no failures beyond ${preExisting.length} pre-existing`, fullData)) {
    return done();
  }

  // 5. K fresh shuffled orders, seeds never used in discovery.
  const seeds = freshSeeds(c.discoverySeeds, K_FRESH_ORDERS);
  let passedOrders = 0;
  for (const seed of seeds) {
    const order = shuffledOrder(c.suite, seed);
    const result = await exp(order, true);
    const bad = order.filter((t) => failed(result, t) && !allowed.has(t));
    if (bad.length > 0) {
      add("fresh-orders", false, `seed ${seed}: ${bad.join(", ")} failed`, {
        runs: seeds.length,
        passed: passedOrders,
        seeds,
        failedSeed: seed,
        failing: bad,
      });
      return done();
    }
    passedOrders++;
  }
  add("fresh-orders", true, `${seeds.length}/${seeds.length} fresh orders passed (seeds ${seeds[0]}–${seeds.at(-1)})`, {
    runs: seeds.length,
    passed: passedOrders,
    seeds,
  });
  return done();
}

function describe(tests: string[], what: string): string {
  return tests.length ? tests.map((t) => `${t} ${what}`).join("; ") : "passed";
}

export type JudgeVerdict = "repaired" | `repair-rejected:${string}` | "verified-locally:no-gate";

export interface AttemptJudgement {
  attempt: number;
  verdict: JudgeVerdict;
  checks: Check[];
  /** Why the attempt was rejected; handed to the Doctor for the retry. */
  reasons: string[];
  /** Whether another Doctor attempt can help. */
  retry: boolean;
  patchHash?: string;
  pr?: PrResult;
  gate?: GateStatus;
  /** The PR commit the gate was matched against (the commit pushed for this attempt). */
  gateSha?: string;
  /** Why a verified attempt had no gate (e.g. the target repo does not exist). */
  reason?: string;
}

export interface CaseJudgement {
  verdict: JudgeVerdict;
  attempts: AttemptJudgement[];
  /** The last attempt's `reason`, if any. */
  reason?: string;
}

/** One Doctor attempt; `reasons` are the previous attempt's rejection reasons (empty on attempt 1). */
export type Repair = (attempt: number, reasons: string[]) => Promise<TirionResult>;

export interface JudgeDeps extends VerifyDeps {
  journal: EffectJournal;
  /** A local clone of the target with the case commit (the PR commit is built from it). */
  repoDir: string;
  /** The pre-created gate repo; absent → `verified-locally:no-gate` (spec §13.6). */
  target?: PrTarget;
  /** Why there is no gate repo for this case (e.g. the target was found missing up front). */
  noGateReason?: string;
  gh?: GhRun;
  git?: GitRun;
  sonar?: SonarDeps;
  gateTimeoutMs?: number;
  /** Tirion's result-json for an attempt; its `final_text` becomes the PR's explanation block. */
  tirionResultFile?: (attempt: number) => string;
}

/**
 * The Judge for one case: at most 2 attempts. A rejected attempt goes back to
 * the Doctor once with its reasons, unless a retry cannot help (the case no
 * longer reproduces, or the gate gave no result).
 */
export async function judgeCase(c: JudgeCase, repair: Repair, deps: JudgeDeps): Promise<CaseJudgement> {
  const attempts: AttemptJudgement[] = [];
  let reasons: string[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const judged = await judgeAttempt(c, attempt, await repair(attempt, reasons), deps);
    attempts.push(judged);
    if (!judged.retry) break;
    reasons = judged.reasons;
  }
  const last = attempts.at(-1) as AttemptJudgement;
  return { verdict: last.verdict, attempts, ...(last.reason ? { reason: last.reason } : {}) };
}

/** Verifies one repair attempt, then (with a target) opens the PR and waits for the gate. */
export async function judgeAttempt(
  c: JudgeCase,
  attempt: number,
  repair: TirionResult,
  deps: JudgeDeps,
): Promise<AttemptJudgement> {
  const rejected = (reason: string, reasons: string[], retry: boolean, extra: Partial<AttemptJudgement> = {}) => ({
    attempt,
    verdict: `repair-rejected:${reason}` as const,
    checks: [],
    reasons,
    retry,
    ...extra,
  });

  if (repair.outcome !== "succeeded" || !repair.patchPath || !repair.patchHash) {
    const reason = repair.note === NO_CHANGE_NOTE ? NO_CHANGE_NOTE : `tirion: the repair attempt ended ${repair.outcome}`;
    return rejected(`tirion-${repair.outcome}`, [reason], true);
  }
  // A stored empty patch (an old journal or case record) is no fix and must not reach `git apply`.
  if (isEmptyPatch(repair.patchPath)) return rejected("tirion-failed", [NO_CHANGE_NOTE], true);
  const { patchPath, patchHash } = repair;

  const { pass, checks } = await verifyRepair({ ...c, patchPath }, patchHash, deps);
  if (!pass) {
    const failedChecks = checks.filter((check) => !check.pass);
    const first = failedChecks[0] as Check;
    return rejected(
      first.name,
      failedChecks.map((check) => `${check.name}: ${check.detail}`),
      first.name !== "repro-before",
      { checks, patchHash },
    );
  }

  const noGate = (reason?: string): AttemptJudgement => ({
    attempt,
    verdict: "verified-locally:no-gate",
    checks,
    reasons: [],
    retry: false,
    patchHash,
    ...(reason ? { reason } : {}),
  });
  if (!deps.target) return noGate(deps.noGateReason);

  const branch = branchName(c.caseId, attempt, patchHash);
  const patch = readFileSync(patchPath, "utf8");
  const testsOnly = isTestsOnly(patch);
  const body = prBody({
    c,
    attempt,
    checks,
    patch,
    patchHash,
    branch,
    gate: knownGate(c, attempt, deps.journal, pushedSha(deps.journal, c.caseId, attempt)),
    explanation: tirionExplanation(deps.tirionResultFile?.(attempt)),
  });
  let pr: PrResult;
  try {
    pr = await openPr(deps.target, branch, patchPath, {
      caseId: c.caseId,
      attempt,
      journal: deps.journal,
      repoDir: deps.repoDir,
      baseCommit: c.commit,
      title: prTitle(c),
      body,
      gh: deps.gh,
      git: deps.git,
      labels: ["mafia-ci", "order-dependent-test", ...(testsOnly ? (["tests-only"] as const) : [])],
    });
  } catch (err) {
    // A target repo that does not exist is a missing gate, not a failed run.
    const detail = missingRepoReason(err);
    if (!detail) throw err;
    return noGate(missingTargetReason(deps.target, detail));
  }
  // The commit this run pushed; a PR reused without a push in this run is at its current head.
  const sha = pushedSha(deps.journal, c.caseId, attempt) ?? (await prHeadSha(deps.target.repo, pr.number, deps.gh));
  const gate = await gateFor(c, attempt, deps.target, pr.number, sha, deps);
  if (gate !== "NONE") {
    await postVerdict(deps.target, { caseId: c.caseId, attempt, journal: deps.journal, prNumber: pr.number, gate, sha, gh: deps.gh });
  }
  const extra = { checks, patchHash, pr, gate, gateSha: sha };
  if (gate === "OK") return { attempt, verdict: "repaired", reasons: [], retry: false, ...extra };
  if (gate === "ERROR") {
    return rejected("gate", [`gate: SonarQube quality gate ERROR on PR #${pr.number} (${pr.url})`], true, extra);
  }
  return rejected("gate-none", [`gate: no SonarQube gate result on PR #${pr.number}`], false, extra);
}

/** `sonar:<caseId>:<attempt>`; with `sha`, the id for a later commit once the plain id is complete. */
function gateId(c: JudgeCase, attempt: number, sha?: string): string {
  return `sonar:${c.caseId}:${attempt}${sha ? `:${sha.toLowerCase()}` : ""}`;
}

/**
 * The gate result already in the journal (a re-run) for commit `sha`, else undefined. A journaled
 * gate counts only when it was matched against that same commit.
 */
function knownGate(c: JudgeCase, attempt: number, journal: EffectJournal, sha: string | undefined): GateStatus | undefined {
  if (!sha) return undefined;
  for (const id of [gateId(c, attempt), gateId(c, attempt, sha)]) {
    if (journal.state(id) !== "complete") continue;
    const known = journal.result(id) as { status: GateStatus; sha?: unknown };
    if (sameSha(known.sha, sha)) return known.status;
  }
  return undefined;
}

/** Tirion's final text from its result-json, or undefined when the file or field is missing. */
export function tirionExplanation(resultFile: string | undefined): string | undefined {
  if (!resultFile) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(resultFile, "utf8")) as { final_text?: unknown };
    return typeof parsed.final_text === "string" && parsed.final_text.trim() ? parsed.final_text : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The gate result for commit `sha` of the PR, effect id `sonar:<caseId>:<attempt>` (or, when that
 * one is complete for another commit, `sonar:<caseId>:<attempt>:<sha>`). Only OK/ERROR complete it,
 * so a restart re-polls.
 */
async function gateFor(
  c: JudgeCase,
  attempt: number,
  target: PrTarget,
  prNumber: number,
  sha: string,
  deps: JudgeDeps,
): Promise<GateStatus> {
  const known = knownGate(c, attempt, deps.journal, sha);
  if (known) return known;
  const plain = gateId(c, attempt);
  const id = deps.journal.state(plain) === "complete" ? gateId(c, attempt, sha) : plain;
  deps.journal.begin(id, "sonar", { projectKey: target.sonarProjectKey, prNumber, sha });
  const status = await waitForGate(target.sonarProjectKey, prNumber, sha, deps.gateTimeoutMs, deps.sonar);
  if (status !== "NONE") deps.journal.complete(id, { status, prNumber, sha });
  return status;
}

function prTitle(c: JudgeCase): string {
  const culprit = c.culprits[0] ? shortName(c.culprits[0]) : "culprit";
  return `fix(tests): stop ${culprit} leaking state into ${shortName(c.victim)}`;
}
