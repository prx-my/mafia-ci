import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { AgentModelError, SKIPPED_NO_KEY, resolveProvider, type ModelDeps } from "../agents/crew.js";
import { LEAK_CLASSES, classifyLeak, decideCase, type LeakClassification } from "../agents/detective-agent.js";
import { doctor } from "../agents/doctor.js";
import { MAX_DISCOVERY_ORDERS, rankSuspects, scout, type KnownVictim, type ScoutResult } from "../agents/scout-agent.js";
import { investigate, type EvidenceRow, type Investigation, type Verdict } from "../detective/investigate.js";
import { targetFor, type GhRun, type GitRun, type PrTarget } from "../judge/github.js";
import type { SonarDeps } from "../judge/sonar.js";
import { byCodeUnits } from "../strings.js";
import { judgeCase, shuffledOrder, type CaseJudgement, type JudgeCase } from "../judge/verify.js";
import { installNote, workRoot, type Collection, type PreparedRepo } from "../sandbox/runner.js";
import { testDepsNote } from "../sandbox/test-deps.js";
import type { CaseFact, CaseMemory, KnownCase } from "../store/case-memory.js";
import type { EffectJournal } from "../store/effects.js";
import {
  experimentKey,
  runOrServe,
  type ExperimentResult,
  type ExperimentSpec,
  type ExperimentStore,
  type Outcome,
} from "../store/experiments.js";
import { appendRecord } from "../store/records.js";
import { SKIPPED_TIRION_NOT_SIGNED_IN, repairReady } from "../tirion/auth.js";
import { tirionResultFile, type TirionExec, type TirionResult } from "../tirion/worker.js";
import type { NightBudget } from "./budget.js";
import type { NightStop } from "./stop.js";
import { agentOutcome, span } from "./trace.js";

const execFileAsync = promisify(execFile);

/** Step ids of the case workflow. Checkpoints name them: never rename one. */
export const STEP = {
  prepare: "prepare",
  discover: "discover",
  investigate: "investigate",
  doctor: "doctor",
  judge: "judge",
  record: "record",
} as const;
export type StepId = (typeof STEP)[keyof typeof STEP];
/** Every step, in workflow order. */
export const STEP_IDS: readonly StepId[] = [STEP.prepare, STEP.discover, STEP.investigate, STEP.doctor, STEP.judge, STEP.record];
/** The steps `npm run investigate` runs: Docker only, no keys. */
export const INVESTIGATE_STEP_IDS: readonly StepId[] = [STEP.prepare, STEP.discover, STEP.investigate];

const MINUTE = 60_000;
/** Each step's run limit (Omega `timeoutMs`), sized from the plan's 120 s per experiment and 300 s per install. */
export const STEP_TIMEOUT_MS: Readonly<Record<StepId, number>> = {
  prepare: 30 * MINUTE,
  discover: 30 * MINUTE,
  investigate: 180 * MINUTE,
  doctor: 20 * MINUTE,
  judge: 180 * MINUTE,
  record: 1 * MINUTE,
};

/** Shuffle seeds of the S = 8 discovery orders; verification's fresh seeds start above them. */
export const DISCOVERY_SEEDS: readonly number[] = Array.from({ length: MAX_DISCOVERY_ORDERS }, (_, i) => i + 1);

export type WorkflowMode = "investigate" | "full";

/** One case as the workflow gets it. `night` (YYYY-MM-DD) names the runs log and the spend ledger. */
export interface CaseSpec {
  caseId: string;
  repo: string;
  commit: string;
  python: string;
  mode: WorkflowMode;
  night: string;
  /** A monorepo's Python package directory (e.g. `sdks/python`): installed, collected and run from there. */
  subdir?: string;
}

export interface PreparedCase {
  workdir: string;
  image: string;
  envHash: string;
  /** Every collected test, in default order. */
  suite: string[];
}

export interface Discovery {
  seeds: number[];
  suspects: string[];
  /**
   * Per suspect, the seed of the discovery order it failed in with the most tests before it. The
   * order is rebuilt from the seed when needed ({@link failingOrderOf}), so a big suite does not
   * copy its test names into every checkpoint.
   */
  failingSeeds: Record<string, number>;
  /** Per suspect, the discovery order it failed in, cut after the suspect: only in checkpoints saved before `failingSeeds`. */
  failingOrders?: Record<string, string[]>;
  handoffChain: string[];
  /** Tests that failed in every discovery order, and what running each alone once showed (absent in old checkpoints). */
  aloneChecks?: AloneChecks;
}

/** At most this many always-failing tests of a case are run alone, in default suite order. */
export const ALONE_CHECKS_MAX = 25;

/**
 * Tests that failed in every discovery order they ran in (never passed): each of the first
 * {@link ALONE_CHECKS_MAX} ran alone once. One that passed alone is order-dependent, a suspect;
 * one that did not is broken on its own and stays out.
 */
export interface AloneChecks {
  /** Tests with a failure in every discovery order they ran in and no pass. */
  alwaysFailing: number;
  /** How many of them ran alone (at most {@link ALONE_CHECKS_MAX}). */
  checked: number;
  /** Passed alone: promoted to suspects, with their longest recorded failing order. */
  promoted: string[];
  /** Did not pass alone either (failed, error, skipped or timed out): broken on their own, left out. */
  failedAlone: string[];
  /** Always failing but over the cap, so never run alone. */
  unchecked: number;
}

/** An agent decision as recorded on the case. */
export interface DecisionLog {
  step: StepId;
  agent: "scout" | "detective";
  decision: unknown;
  decidedBy: string;
  handoffChain: string[];
  costUsd: number;
  note?: string;
}

export interface SuspectInvestigation extends Omit<Investigation, "verdict"> {
  victim: string;
  /** `inconclusive:detective`: the Detective stopped the case before this suspect. */
  verdict: Verdict | "inconclusive:detective";
  reason?: string;
}

export type Repair = { status: "not attempted"; reason: string } | { status: "attempted"; attempts: TirionResult[] };

/** The case as it moves through the steps; each step returns it, and checkpoints keep it. */
export interface CaseState {
  input: CaseSpec;
  prepared?: PreparedCase;
  discovery?: Discovery;
  investigations?: SuspectInvestigation[];
  /** The case verdict so far; anything but `proven` ends the case early. */
  verdict?: string;
  reason?: string;
  /** Index of the proven investigation the repair is about. */
  primary?: number;
  leak?: LeakClassification;
  repair?: Repair;
  judgement?: CaseJudgement;
  decisions: DecisionLog[];
  /** How the case was run when that differs from the default (e.g. a pytest plugin fallback). */
  notes?: string[];
}

/** What `npm run evidence` reads: `state/cases/<id>/case.json`. */
export interface CaseRecord {
  caseId: string;
  repo: string;
  commit: string;
  verdict: string;
  /** Why the case ended with its verdict (e.g. the install log's tail for `skipped: won't install`). */
  reason?: string;
  /** How the case was run when that differs from the default (e.g. a pytest plugin fallback). */
  notes?: string[];
  victim?: string;
  culprits: string[];
  accomplices: string[];
  evidence: EvidenceRow[];
  investigations: SuspectInvestigation[];
  leak?: LeakClassification;
  repair?: Repair;
  judgement?: CaseJudgement;
  /** Discovery's alone runs of tests that failed in every order, when there were any. */
  aloneChecks?: AloneChecks;
  runId?: string;
  updatedAt: string;
}

/** The sandbox runner (Task 3); tests pass a fake. */
export interface SandboxDeps {
  prepareRepo(url: string, commit: string, python: string, subdir?: string): Promise<PreparedRepo>;
  listTests(workdir: string, image: string, subdir?: string): Promise<Collection>;
  runOrder(workdir: string, image: string, order: string[], subdir?: string): Promise<ExperimentResult>;
}

/** Git worktrees for repairs: Tirion's per-attempt worktree, and a patched copy for verification. */
export interface WorktreeDeps {
  repairWorktree(workdir: string, caseId: string, attempt: number): Promise<string>;
  patchedWorkdir(workdir: string, caseId: string, patchPath: string, patchHash: string): Promise<string>;
}

export interface StepContext {
  stateDir: string;
  runsDir: string;
  store: ExperimentStore;
  journal: EffectJournal;
  /** Solved cases of earlier nights: hints for the Scout and ddmin, never verdicts (none: no memory). */
  caseMemory?: CaseMemory;
  budget: NightBudget;
  sandbox: SandboxDeps;
  model: ModelDeps;
  worktrees: WorktreeDeps;
  tirionExec?: TirionExec;
  /** Whether the Doctor may run: Tirion is signed in or `MAFIA_REPAIR=on` (default: {@link repairReady}). */
  tirionReady?: () => Promise<boolean>;
  gh?: GhRun;
  git?: GitRun;
  sonar?: SonarDeps;
  /** Pre-created gate repos by case id (spec §13.6); other cases verify locally. */
  targets: Readonly<Record<string, PrTarget>>;
  /**
   * Why a target repo cannot take PRs (it does not exist), else undefined; checked before the
   * Judge's PR work (default: none, the PR step finds out). The Night asks once per repo.
   */
  checkTarget?: (target: PrTarget) => Promise<string | undefined>;
  /** The workflow run executing the step, for the case record. */
  runId?: string;
  /** The night's clean stop (SIGTERM): no new experiment starts once it is requested. */
  stop?: NightStop;
}

/**
 * The discovery order for one seed: the shared hashed-seed shuffle of the suite, the same on every
 * run (raw seeds 1..8 never put odrepo's culprit first). The Judge's fresh orders use the same
 * shuffle with seeds above these.
 */
export function discoveryOrder(suite: readonly string[], seed: number): string[] {
  return shuffledOrder(suite, seed);
}

/** The environment part of an experiment key; a case's subdir is part of it (none keeps the old hash). */
export function envHashOf(image: string, python: string, subdir?: string): string {
  return createHash("sha256").update(JSON.stringify(subdir ? { image, python, subdir } : { image, python })).digest("hex");
}

const failedOutcome = (outcome: Outcome | undefined) => outcome === "failed" || outcome === "error";

/** One discovery run: the seed of its order, the order and each test's outcome. */
export interface DiscoveryRun {
  seed: number;
  order: string[];
  outcomes: Record<string, Outcome>;
}

/**
 * The order a suspect failed in during discovery, cut after it: the checkpoint's own copy in a
 * checkpoint saved before seeds were kept, else the discovery order of its seed, rebuilt.
 */
export function failingOrderOf(discovery: Pick<Discovery, "failingSeeds" | "failingOrders">, suite: readonly string[], victim: string): string[] {
  const saved = discovery.failingOrders?.[victim];
  if (saved) return saved;
  const seed = discovery.failingSeeds[victim];
  if (seed === undefined) throw new Error(`no failing discovery order recorded for ${victim}`);
  const order = discoveryOrder(suite, seed);
  const at = order.indexOf(victim);
  if (at < 0) throw new Error(`${victim} is not in the discovery order of seed ${seed}`);
  return order.slice(0, at + 1);
}

/**
 * Suspected victims: tests that passed in one order and failed in another. For each, the seed
 * of the failing order with the most tests before it is kept (the first on a tie), so the
 * Detective can also find accomplices among them.
 */
export function findSuspects(runs: readonly DiscoveryRun[]): {
  suspects: string[];
  failingSeeds: Record<string, number>;
} {
  const passed = new Set<string>();
  const longest = new Map<string, { seed: number; length: number }>();
  for (const { seed, order, outcomes } of runs) {
    order.forEach((test, i) => {
      const outcome = outcomes[test];
      if (outcome === "passed") passed.add(test);
      else if (failedOutcome(outcome) && (longest.get(test)?.length ?? 0) < i + 1) longest.set(test, { seed, length: i + 1 });
    });
  }
  const suspects = [...longest.keys()].filter((test) => passed.has(test)).sort(byCodeUnits);
  return { suspects, failingSeeds: Object.fromEntries(suspects.map((test) => [test, (longest.get(test) as { seed: number }).seed])) };
}

/**
 * Tests with a failed or error outcome in every discovery order they ran in, and no pass, in default
 * suite order; each with the seed of its failing order with the most tests before it (the first on a tie).
 * findSuspects misses them: a victim whose polluter runs early fails in every shuffled order.
 */
export function alwaysFailing(runs: readonly DiscoveryRun[], suite: readonly string[]): { test: string; failingSeed: number }[] {
  const out: { test: string; failingSeed: number }[] = [];
  for (const test of suite) {
    let longest: { seed: number; length: number } | undefined;
    let always = true;
    for (const { seed, order, outcomes } of runs) {
      const at = order.indexOf(test);
      if (at < 0) continue;
      if (!failedOutcome(outcomes[test])) {
        always = false;
        break;
      }
      if ((longest?.length ?? 0) < at + 1) longest = { seed, length: at + 1 };
    }
    if (always && longest) out.push({ test, failingSeed: longest.seed });
  }
  return out;
}

/**
 * Runs each of the first `max` always-failing tests alone once, as `exec([test], 0)`: the key of the
 * Detective's first alibi replicate, so the Detective is served that run from the record.
 */
export async function checkAlone(
  candidates: readonly { test: string; failingSeed: number }[],
  exec: (order: string[], replicate: number) => Promise<ExperimentResult>,
  max = ALONE_CHECKS_MAX,
): Promise<{ checks: AloneChecks; failingSeeds: Record<string, number> }> {
  const checked = candidates.slice(0, Math.max(0, max));
  const promoted: string[] = [];
  const failedAlone: string[] = [];
  const failingSeeds: Record<string, number> = {};
  for (const { test, failingSeed } of checked) {
    if ((await exec([test], 0)).outcomes[test] === "passed") {
      promoted.push(test);
      failingSeeds[test] = failingSeed;
    } else failedAlone.push(test);
  }
  return {
    checks: { alwaysFailing: candidates.length, checked: checked.length, promoted, failedAlone, unchecked: candidates.length - checked.length },
    failingSeeds,
  };
}

/** The case verdict from its suspects: proven if any is, brittle if all are, else the first other verdict. */
export function caseVerdict(investigations: readonly Pick<SuspectInvestigation, "verdict">[]): { verdict: string; primary?: number } {
  const proven = investigations.findIndex((inv) => inv.verdict === "proven");
  if (proven >= 0) return { verdict: "proven", primary: proven };
  if (investigations.length > 0 && investigations.every((inv) => inv.verdict === "brittle")) return { verdict: "brittle" };
  return { verdict: investigations.find((inv) => inv.verdict !== "brittle")?.verdict ?? "inconclusive:no-repro" };
}

/** The files Tirion may edit: those of the culprits, accomplices and victim. */
export function allowedPathsFor(victim: string, culprits: string[], accomplices: string[]): string[] {
  return [...new Set([...culprits, ...accomplices, victim].map((test) => test.split("::")[0] ?? test))];
}

/** Worktrees under `root` (default: `<work root>/worktrees`), made with `git worktree add`. */
export function gitWorktrees(root = join(workRoot(), "worktrees")): WorktreeDeps {
  const git = (cwd: string, ...args: string[]) => execFileAsync("git", ["-C", cwd, ...args], { maxBuffer: 16 * 1024 * 1024 });
  const add = async (workdir: string, path: string) => {
    if (existsSync(path)) rmSync(path, { recursive: true, force: true });
    await git(workdir, "worktree", "prune");
    mkdirSync(dirname(path), { recursive: true });
    await git(workdir, "worktree", "add", "--detach", "--force", path, "HEAD");
  };
  return {
    async repairWorktree(workdir, caseId, attempt) {
      const path = join(root, `${caseId}-${attempt}`);
      // An existing worktree is the same attempt after a restart: Tirion resumes its session there.
      if (!existsSync(join(path, ".git"))) await add(workdir, path);
      return path;
    },
    async patchedWorkdir(workdir, caseId, patchPath, patchHash) {
      const path = join(root, "patched", `${caseId}-${patchHash.slice(0, 12)}`);
      const marker = `${path}.ok`;
      if (existsSync(marker) && existsSync(path)) return path;
      await add(workdir, path);
      await git(path, "apply", "--binary", patchPath);
      // Same mount point in the container, so the installed venv works unchanged.
      const venv = join(workdir, ".venv");
      if (existsSync(venv)) cpSync(venv, join(path, ".venv"), { recursive: true, verbatimSymlinks: true });
      writeFileSync(marker, patchHash);
      return path;
    },
  };
}

/** Appends one line to `runs/<night>.jsonl`. */
export function appendRunsLog(runsDir: string, night: string, line: Record<string, unknown>): void {
  appendRecord(join(runsDir, `${night}.jsonl`), { at: new Date().toISOString(), ...line });
}

export function caseRecordPath(stateDir: string, caseId: string): string {
  return join(stateDir, "cases", caseId, "case.json");
}

/** Writes the case record that `npm run evidence` prints (whole file, replaced by rename). */
export function writeCaseRecord(ctx: Pick<StepContext, "stateDir" | "runId">, state: CaseState): CaseRecord {
  const primary = state.primary === undefined ? undefined : state.investigations?.[state.primary];
  const record: CaseRecord = {
    caseId: state.input.caseId,
    repo: state.input.repo,
    commit: state.input.commit,
    verdict: state.verdict ?? "open",
    ...(state.reason ? { reason: state.reason } : {}),
    ...(state.notes?.length ? { notes: state.notes } : {}),
    victim: primary?.victim,
    culprits: primary?.culprits ?? [],
    accomplices: primary?.accomplices ?? [],
    evidence: primary?.evidence ?? state.investigations?.flatMap((inv) => inv.evidence) ?? [],
    investigations: state.investigations ?? [],
    leak: state.leak,
    repair: state.repair,
    judgement: state.judgement,
    ...(state.discovery?.aloneChecks?.alwaysFailing ? { aloneChecks: state.discovery.aloneChecks } : {}),
    runId: ctx.runId,
    updatedAt: new Date().toISOString(),
  };
  const file = caseRecordPath(ctx.stateDir, state.input.caseId);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
  return record;
}

/** A case that already has a verdict other than `proven` passes through the later steps. */
const finished = (state: CaseState) => state.verdict !== undefined && state.verdict !== "proven";

/**
 * Runs one model-backed agent call under the night budget, recording its cost. Past the cap it
 * runs without a provider (the deterministic default). A failed model run is recorded with the
 * cost it spent, and the deterministic default stands in.
 */
async function underBudget<T extends { costUsd: number }>(
  ctx: StepContext,
  label: string,
  call: (deps: ModelDeps) => Promise<T>,
): Promise<{ value: T; note?: string }> {
  const capped = ctx.budget.exhausted() && resolveProvider(ctx.model) !== undefined;
  try {
    const value = await call(ctx.budget.modelDeps(ctx.model));
    ctx.budget.record(`${label}:${randomUUID()}`, value.costUsd, label);
    return capped ? { value, note: "night budget reached" } : { value };
  } catch (error) {
    if (!(error instanceof AgentModelError)) throw error;
    ctx.budget.record(`${label}:${randomUUID()}`, error.costUsd, `${label} (failed)`);
    return { value: await call({ env: {} }), note: `model run failed: ${error.message}` };
  }
}

function logged(
  step: StepId,
  agent: DecisionLog["agent"],
  result: { decision: unknown; decidedBy: string; handoffChain: string[]; costUsd: number },
  note?: string,
): DecisionLog {
  return { step, agent, decision: result.decision, decidedBy: result.decidedBy, handoffChain: result.handoffChain, costUsd: result.costUsd, ...(note ? { note } : {}) };
}

/** Every unpatched experiment of the case, through the store (served if recorded, else run once). */
function experiments(ctx: StepContext, state: CaseState) {
  const prepared = state.prepared as PreparedCase;
  const { repo, commit } = state.input;
  return (order: string[], replicate: number): Promise<ExperimentResult> =>
    runOrServe(ctx.store, { repo, commit, patchHash: "none", order, envHash: prepared.envHash, replicate }, (spec) =>
      guarded(ctx, () => {
        markInFlight(ctx, spec);
        return ctx.sandbox.runOrder(prepared.workdir, prepared.image, spec.order, state.input.subdir);
      }),
    );
}

/** The repo's known cases from case memory; none without a memory or when recall fails (a hint is never required). */
async function recallCases(ctx: StepContext, state: CaseState): Promise<KnownCase[]> {
  if (!ctx.caseMemory) return [];
  try {
    return await ctx.caseMemory.recall(state.input.repo);
  } catch (error) {
    appendRunsLog(ctx.runsDir, state.input.night, { event: "case-memory-error", caseId: state.input.caseId, error: (error as Error).message });
    return [];
  }
}

/** What case memory keeps of a case with a final verdict, or undefined without a proven victim. */
export function caseFactOf(state: CaseState): CaseFact | undefined {
  const primary = state.primary === undefined ? undefined : state.investigations?.[state.primary];
  if (!primary || state.verdict === undefined) return undefined;
  const last = state.judgement?.attempts.at(-1);
  const leak = state.leak?.leak;
  return {
    night: state.input.night,
    commit: state.input.commit,
    victim: primary.victim,
    culprits: primary.culprits,
    leak: leak !== undefined && (LEAK_CLASSES as readonly string[]).includes(leak) ? (leak as CaseFact["leak"]) : "unclassified",
    verdict: state.verdict,
    gate: last?.gate ?? "none",
    ...(last?.pr ? { pr: last.pr.url } : {}),
  };
}

/** Writes the case's record to case memory (only verdicts that prove something are kept). */
async function rememberCase(ctx: StepContext, state: CaseState): Promise<void> {
  const fact = caseFactOf(state);
  if (!ctx.caseMemory || !fact) return;
  try {
    await ctx.caseMemory.remember(state.input.repo, fact);
  } catch (error) {
    appendRunsLog(ctx.runsDir, state.input.night, { event: "case-memory-error", caseId: state.input.caseId, error: (error as Error).message });
  }
}

/** Runs a new experiment, unless the night was called in (then throws `NightStopped`). */
function guarded<T>(ctx: Pick<StepContext, "stop">, run: () => Promise<T>): Promise<T> {
  return ctx.stop ? ctx.stop.guard(run) : run();
}

/** Records that an experiment started, so a restart can count the one a crash interrupted. */
function markInFlight(ctx: Pick<StepContext, "stateDir">, spec: ExperimentSpec): void {
  appendRecord(join(ctx.stateDir, "inflight.jsonl"), { key: experimentKey(spec), at: new Date().toISOString() });
}

/** `prepare`: clone, image and install (install triage), then collect the suite. */
export async function prepareStep(state: CaseState, ctx: StepContext): Promise<CaseState> {
  const { repo, commit, python, subdir } = state.input;
  const prepared = await ctx.sandbox.prepareRepo(repo, commit, python, subdir);
  if (!prepared.installOk) return { ...state, verdict: "skipped: won't install", reason: prepared.reason };
  const { tests: suite, notes: collectNotes, error } = await ctx.sandbox.listTests(prepared.workdir, prepared.image, subdir);
  const depsNote = prepared.testDeps ? testDepsNote(prepared.testDeps) : undefined;
  const notes = [
    ...(prepared.installStep ? [installNote(prepared.installStep)] : []),
    ...(depsNote ? [depsNote] : []),
    ...(collectNotes ?? []),
  ];
  const withNotes = notes.length ? { notes: [...(state.notes ?? []), ...notes] } : {};
  // A suite pytest cannot collect is the repo's state, not a crash: the case ends skipped.
  if (error !== undefined) return { ...state, ...withNotes, verdict: "skipped: won't collect", reason: error };
  return {
    ...state,
    prepared: { workdir: prepared.workdir, image: prepared.image, envHash: envHashOf(prepared.image, python, subdir), suite },
    ...withNotes,
  };
}

/**
 * `discover`: the Scout decides how many shuffled full-suite orders to run (at most S = 8,
 * seeds 1..8) and when to hand the suspects to the Detective or skip the repo.
 */
export async function discoverStep(state: CaseState, ctx: StepContext): Promise<CaseState> {
  if (finished(state) || !state.prepared) return state;
  const prepared = state.prepared;
  const exp = experiments(ctx, state);
  const knownCases: KnownVictim[] = (await recallCases(ctx, state)).map(({ victim, verdict, gate, pr }) => ({
    victim,
    verdict,
    gate,
    ...(pr ? { pr } : {}),
  }));
  const decisions = [...state.decisions];
  const runs: DiscoveryRun[] = [];
  const seeds: number[] = [];
  let found = findSuspects(runs);
  let last: ScoutResult | undefined;
  for (;;) {
    const facts = {
      repo: state.input.repo,
      commit: state.input.commit,
      installed: true,
      testCount: prepared.suite.length,
      ordersRun: seeds.length,
      suspects: found.suspects,
      ...(knownCases.length ? { knownCases } : {}),
    };
    const { value, note } = await underBudget(ctx, "scout", (deps) =>
      span("agent.scout", { caseId: state.input.caseId }, () => scout(facts, deps), agentOutcome, "llm"),
    );
    decisions.push(logged(STEP.discover, "scout", value, note));
    last = value;
    if (value.decision.action !== "shuffle") break;
    const next = DISCOVERY_SEEDS.slice(seeds.length, seeds.length + value.decision.orders);
    if (next.length === 0) break;
    for (const seed of next) {
      const order = discoveryOrder(prepared.suite, seed);
      runs.push({ seed, order, outcomes: (await exp(order, 0)).outcomes });
      seeds.push(seed);
    }
    found = findSuspects(runs);
  }
  const decision = last?.decision;
  // Tests that failed in every order are run alone once each, unless the Scout chose to skip the
  // repo (a rule's skip after all S orders only means it found no suspects, so it does not count).
  const scoutSkipped = decision?.action === "skip" && last?.decidedBy !== "rule";
  let aloneChecks: AloneChecks | undefined;
  if (seeds.length > 0 && !scoutSkipped) {
    const alone = await checkAlone(alwaysFailing(runs, prepared.suite), exp);
    aloneChecks = alone.checks;
    found = {
      suspects: [...found.suspects, ...alone.checks.promoted].sort(byCodeUnits),
      failingSeeds: { ...found.failingSeeds, ...alone.failingSeeds },
    };
  }
  // New victims first: a known victim whose fix passed the gate (or whose PR is open) comes last.
  const discovery: Discovery = {
    seeds,
    ...found,
    suspects: rankSuspects(found.suspects, knownCases),
    handoffChain: last?.handoffChain ?? [],
    ...(aloneChecks ? { aloneChecks } : {}),
  };
  if (scoutSkipped || found.suspects.length === 0) {
    const verdict = found.suspects.length === 0 && seeds.length > 0 ? "no victims" : `skipped: ${decision?.action === "skip" ? decision.reason : "no suspects"}`;
    return { ...state, decisions, discovery, verdict, reason: decision?.reason };
  }
  if (last?.detective?.action === "inconclusive") {
    return { ...state, decisions, discovery, verdict: "inconclusive:detective", reason: last.detective.reason };
  }
  return { ...state, decisions, discovery };
}

/**
 * `investigate`: per suspect, the Detective decides whether to go on (stop rules first, e.g. the
 * per-case experiment cap), then runs alibi, repro, ddmin, the reverse control and accomplice
 * pairs. Culprits and accomplices proven for earlier suspects of the case are tried first, one
 * pair each, so a shared culprit skips ddmin and the full accomplice scan. Every experiment goes through the store, so a re-run after a crash costs only what was
 * not recorded yet. A proven case gets its leak classified.
 */
export async function investigateStep(state: CaseState, ctx: StepContext): Promise<CaseState> {
  if (finished(state) || !state.discovery) return state;
  const discovery = state.discovery;
  const suite = state.prepared?.suite ?? [];
  const exp = experiments(ctx, state);
  const decisions = [...state.decisions];
  const investigations: SuspectInvestigation[] = [];
  const knownCases = await recallCases(ctx, state);
  let total = 0;
  for (const victim of discovery.suspects) {
    const prior = knownCases.find((known) => known.victim === victim)?.culprits ?? [];
    const facts = { caseId: state.input.caseId, victim, evidence: [], experiments: total, ...(prior.length ? { priorCulprits: prior } : {}) };
    const { value, note } = await underBudget(ctx, "detective", (deps) =>
      span("agent.decideCase", { caseId: state.input.caseId, victim }, () => decideCase(facts, deps), agentOutcome, "llm"),
    );
    decisions.push(logged(STEP.investigate, "detective", value, note));
    if (value.decision.action === "inconclusive") {
      investigations.push({ victim, verdict: "inconclusive:detective", reason: value.decision.reason, culprits: [], accomplices: [], evidence: [], experiments: 0 });
      continue;
    }
    const known = [...new Set(investigations.filter((p) => p.verdict === "proven").flatMap((p) => [...p.culprits, ...p.accomplices]))];
    // Recalled culprits are only ddmin's first candidate set: tonight's experiments decide.
    const inv = await investigate(victim, failingOrderOf(discovery, suite, victim), exp, { known, prior });
    total += inv.experiments;
    investigations.push({ victim, ...inv });
  }
  const { verdict, primary } = caseVerdict(investigations);
  let next: CaseState = { ...state, decisions, investigations, verdict, ...(primary === undefined ? {} : { primary }) };
  if (primary !== undefined) next = { ...next, leak: await classify(ctx, next, investigations[primary] as SuspectInvestigation) };
  writeCaseRecord(ctx, next);
  // `npm run investigate` ends here, so this is the case's final verdict; `run` remembers it at `record`.
  if (state.input.mode === "investigate") await rememberCase(ctx, next);
  return next;
}

async function classify(ctx: StepContext, state: CaseState, inv: SuspectInvestigation): Promise<LeakClassification> {
  const prepared = state.prepared as PreparedCase;
  const culpritFile = inv.culprits[0]?.split("::")[0] ?? "";
  const source = readOr(join(prepared.workdir, culpritFile), "(culprit source unavailable)");
  const key = experimentKey({
    repo: state.input.repo,
    commit: state.input.commit,
    patchHash: "none",
    order: [...inv.culprits, inv.victim],
    envHash: prepared.envHash,
    replicate: 0,
  });
  const logPath = ctx.store.get(key)?.logPath;
  const log = logPath ? readOr(logPath, "(log unavailable)").slice(-8000) : "(log unavailable)";
  const ids = { caseId: state.input.caseId, victim: inv.victim };
  return (
    await underBudget(ctx, "classifyLeak", (deps) =>
      span("agent.classifyLeak", ids, () => classifyLeak(source, log, deps), agentOutcome, "llm"),
    )
  ).value;
}

function readOr(file: string, fallback: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return fallback;
  }
}

/** Repair attempt `attempt` with headless Tirion in its own worktree; its cost counts toward the night. */
async function repairAttempt(ctx: StepContext, state: CaseState, attempt: number, rejectionReasons: string[] = []): Promise<TirionResult> {
  const prepared = state.prepared as PreparedCase;
  const inv = state.investigations?.[state.primary ?? -1] as SuspectInvestigation;
  const worktree = await ctx.worktrees.repairWorktree(prepared.workdir, state.input.caseId, attempt);
  const result = await doctor(
    {
      caseId: state.input.caseId,
      attempt,
      worktree,
      victim: inv.victim,
      culprits: inv.culprits,
      accomplices: inv.accomplices,
      evidence: inv.evidence,
      leak: state.leak?.leak ?? SKIPPED_NO_KEY,
      leakExplanation: state.leak?.explanation,
      allowedPaths: allowedPathsFor(inv.victim, inv.culprits, inv.accomplices),
      ...(rejectionReasons.length ? { rejectionReasons } : {}),
    },
    { journal: ctx.journal, exec: ctx.tirionExec, root: dirname(ctx.stateDir) },
  );
  ctx.budget.record(`tirion:${state.input.caseId}:${attempt}`, result.costUsd ?? 0, "tirion");
  return result;
}

/**
 * Why a repair cannot start now, or undefined when it can. Tirion authenticates on its own (e.g. a
 * Claude plan), so the Doctor needs no `ANTHROPIC_API_KEY`: only a signed-in Tirion (or
 * `MAFIA_REPAIR=on`) and budget.
 */
async function repairBlocked(ctx: StepContext): Promise<string | undefined> {
  if (!(await (ctx.tirionReady ?? (() => repairReady(process.env)))())) return SKIPPED_TIRION_NOT_SIGNED_IN;
  if (ctx.budget.exhausted()) return "skipped: night budget reached";
  return undefined;
}

/** `doctor`: the first Tirion repair attempt for a proven case (needs a signed-in Tirion and budget). */
export async function doctorStep(state: CaseState, ctx: StepContext): Promise<CaseState> {
  if (state.verdict !== "proven" || state.primary === undefined) return state;
  const blocked = await repairBlocked(ctx);
  if (blocked) return { ...state, repair: { status: "not attempted", reason: blocked } };
  return { ...state, repair: { status: "attempted", attempts: [await repairAttempt(ctx, state, 1)] } };
}

/**
 * `judge`: verification (spec §7.3), integrity, the PR and the gate for targets, with at most one
 * more Doctor attempt whose brief carries the Judge's rejection reasons.
 */
export async function judgeStep(state: CaseState, ctx: StepContext): Promise<CaseState> {
  if (state.repair?.status !== "attempted" || !state.prepared || !state.discovery) return state;
  const prepared = state.prepared;
  const inv = state.investigations?.[state.primary ?? -1] as SuspectInvestigation;
  const attempts = [...state.repair.attempts];
  const patches = new Map<string, string>();
  const remember = (result: TirionResult) => {
    if (result.patchHash && result.patchPath) patches.set(result.patchHash, result.patchPath);
    return result;
  };
  attempts.forEach(remember);
  const c: JudgeCase = {
    caseId: state.input.caseId,
    repo: state.input.repo,
    commit: state.input.commit,
    envHash: prepared.envHash,
    victim: inv.victim,
    culprits: inv.culprits,
    accomplices: inv.accomplices,
    suite: prepared.suite,
    discoverySeeds: state.discovery.seeds,
    allowedPaths: allowedPathsFor(inv.victim, inv.culprits, inv.accomplices),
    night: state.input.night,
  };
  const listed = targetFor(ctx.targets, state.input.caseId);
  const noGateReason = listed && ctx.checkTarget ? await ctx.checkTarget(listed) : undefined;
  const target = noGateReason ? undefined : listed;
  const judgement = await judgeCase(
    c,
    async (attempt, reasons) => {
      const known = attempts[attempt - 1];
      if (known) return known;
      if (await repairBlocked(ctx)) return { outcome: "failed", reused: false };
      const result = remember(await repairAttempt(ctx, state, attempt, reasons));
      attempts.push(result);
      return result;
    },
    {
      store: ctx.store,
      journal: ctx.journal,
      repoDir: prepared.workdir,
      target,
      ...(noGateReason ? { noGateReason } : {}),
      gh: ctx.gh,
      git: ctx.git,
      sonar: ctx.sonar,
      tirionResultFile: (attempt) => tirionResultFile(state.input.caseId, attempt, dirname(ctx.stateDir)),
      run: (spec) =>
        guarded(ctx, async () => {
          markInFlight(ctx, spec);
          const patchPath = patches.get(spec.patchHash);
          if (spec.patchHash !== "none" && !patchPath) throw new Error(`no patch file for hash ${spec.patchHash}`);
          const workdir = patchPath
            ? await ctx.worktrees.patchedWorkdir(prepared.workdir, state.input.caseId, patchPath, spec.patchHash)
            : prepared.workdir;
          return ctx.sandbox.runOrder(workdir, prepared.image, spec.order, state.input.subdir);
        }),
    },
  );
  return {
    ...state,
    repair: { status: "attempted", attempts },
    judgement,
    verdict: judgement.verdict,
    ...(judgement.reason ? { reason: judgement.reason } : {}),
  };
}

/** `record`: the final case record and its line in the night's runs log. */
export async function recordStep(state: CaseState, ctx: StepContext): Promise<CaseState> {
  const record = writeCaseRecord(ctx, state);
  appendRunsLog(ctx.runsDir, state.input.night, {
    event: "case",
    runId: ctx.runId,
    caseId: record.caseId,
    verdict: record.verdict,
    reason: record.reason,
    victim: record.victim,
    culprits: record.culprits,
    accomplices: record.accomplices,
    leak: record.leak?.leak,
    repair: state.repair?.status === "attempted" ? "attempted" : `not attempted (${state.repair?.reason ?? "not proven"})`,
  });
  await rememberCase(ctx, state);
  return state;
}

type StepFunction = (state: CaseState, ctx: StepContext) => Promise<CaseState>;

/** `fn` as one `step.<id>` span (omega-sdk `traced()`): the step and case ids, the verdict so far. */
const tracedStep =
  (id: StepId, fn: StepFunction): StepFunction =>
  (state, ctx) =>
    span(`step.${id}`, { step: id, caseId: state.input.caseId }, () => fn(state, ctx), (next) => ({ verdict: next.verdict ?? null }));

export const STEP_FUNCTIONS: Readonly<Record<StepId, StepFunction>> = {
  prepare: tracedStep(STEP.prepare, prepareStep),
  discover: tracedStep(STEP.discover, discoverStep),
  investigate: tracedStep(STEP.investigate, investigateStep),
  doctor: tracedStep(STEP.doctor, doctorStep),
  judge: tracedStep(STEP.judge, judgeStep),
  record: tracedStep(STEP.record, recordStep),
};
