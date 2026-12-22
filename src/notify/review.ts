import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { bin } from "../bin.js";
import { execGh, GAZETTE_PAGES_URL, GATE_TARGETS, prHeadSha, targetFor, type GhRun, type PrTarget } from "../judge/github.js";
import { sameSha, waitForGate, type GateStatus, type SonarDeps } from "../judge/sonar.js";
import { evidencePagePath } from "../report/evidence-page.js";
import { caseFromRecord, readSavedGazette } from "../report/gazette.js";
import { cardStatus, evidenceTitle, type EvidenceReport } from "./cards.js";
import { Night, readRunsLog, type CaseRecord, type NightPaths } from "../workflow/night.js";
import { appendRunsLog, caseRecordPath } from "../workflow/steps.js";

export type ReviewAction = "approve" | "reject" | "evidence";
export const REVIEW_ACTIONS: readonly ReviewAction[] = ["approve", "reject", "evidence"];

export interface ReviewOutcome {
  ok: boolean;
  message: string;
  /** The case's local evidence page, to attach when the night isn't public; never shown as text. */
  evidencePath?: string;
  /** The Evidence button's report (the reply is built from it). */
  evidence?: EvidenceReport;
}

/** What the Discord and Slack bots call when a button is pressed. */
export interface Reviewer {
  /** Why no button works for `night` now (the run is still open), or undefined when they do. */
  refusal(night: string): Promise<string | undefined>;
  review(action: ReviewAction, night: string, caseId: string, opts: { reason?: string; by?: string }): Promise<ReviewOutcome>;
}

export interface ReviewerDeps {
  paths: NightPaths;
  /** Gate repos by case id (default: the mdutils target). */
  targets?: Readonly<Record<string, PrTarget>>;
  /** Whether the night's run is still open (default: `nightIsOpen`). */
  isRunOpen?: (night: string) => Promise<boolean>;
  gh?: GhRun;
  /** The PR's gate status now for its head commit `sha` (default: one SonarQube query). */
  liveGate?: (projectKey: string, prNumber: number, sha: string) => Promise<GateStatus>;
  sonar?: SonarDeps;
  /** Whether the night's evidence page `cases/<file>` is on the public site (default: `isPublicNight`). */
  isPublic?: (night: string, caseFile: string) => boolean;
}

/**
 * Whether a night's evidence page is on the public site. The Pages workflow builds the site from the
 * `runs/` committed to the repo, and `scripts/pages-site.ts` publishes a night only when it has an
 * `index.html`; so the night's `index.html` and the case page must both exist and be tracked by git.
 */
export function isPublicNight(runsDir: string, night: string, caseFile: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(night)) return false;
  const files = [join(night, "index.html"), join(night, "cases", caseFile)];
  if (!files.every((file) => existsSync(join(runsDir, file)))) return false;
  try {
    execFileSync(bin("git"), ["-C", runsDir, "ls-files", "--error-unmatch", "--", ...files], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export const RUN_OPEN = "The night run is still open; the buttons work once it ends.";

/**
 * Whether the night's run is still open: no runs log yet, a night loop that started and has not
 * finished (a restarted loop starts again), or a case run of this night that is still running or
 * would be resumed. A run that ended failed is closed.
 */
export async function nightIsOpen(paths: NightPaths, night: string): Promise<boolean> {
  const log = readRunsLog(paths.runsDir, night);
  if (!log.length) return true;
  const loop = log.filter((line) => line.event === "night-started" || line.event === "night-finished").at(-1);
  if (loop && loop.event !== "night-finished") return true;
  // A run the early edition stopped stays open for a later resume, but it is not running.
  const stopped = new Set(log.filter((line) => line.event === "stopped").map((line) => line.runId));
  return (await new Night(paths).openRuns(night)).some((run) => run.live || !stopped.has(run.id));
}

function readCase(paths: NightPaths, caseId: string): CaseRecord | undefined {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(caseId)) return undefined;
  const file = caseRecordPath(paths.stateDir, caseId);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as CaseRecord) : undefined;
}

/** The last judged attempt that opened a PR. */
const prAttempt = (record: CaseRecord) => [...(record.judgement?.attempts ?? [])].reverse().find((attempt) => attempt.pr);

/** The case's status label, as its card shows it (never the raw verdict). */
const statusOf = (record: CaseRecord) => cardStatus(caseFromRecord(record)).label;

/**
 * The morning review behind the ✅ Approve, ❌ Reject and 🔁 Evidence buttons. Every button refuses
 * while the night's run is open. Approve merges only a `repaired` case's PR whose recorded gate was
 * OK, whose head is still the commit that gate passed, and whose gate for that commit is still OK
 * when pressed; Reject closes the PR with the reviewer's reason. Both
 * check the PR's state first, so a second press changes nothing. Each outcome is logged to the night.
 */
export function createReviewer(deps: ReviewerDeps): Reviewer {
  const isOpen = deps.isRunOpen ?? ((night: string) => nightIsOpen(deps.paths, night));
  const gh = deps.gh ?? execGh;
  const targets = deps.targets ?? GATE_TARGETS;
  const liveGate =
    deps.liveGate ?? ((projectKey: string, pr: number, sha: string) => waitForGate(projectKey, pr, sha, 0, deps.sonar));

  const prState = async (target: PrTarget, pr: number) =>
    (JSON.parse(await gh(["pr", "view", String(pr), "--repo", target.repo, "--json", "state"])) as { state: string }).state;

  async function approve(record: CaseRecord): Promise<ReviewOutcome> {
    const judged = prAttempt(record);
    if (!judged?.pr) return { ok: false, message: `Case ${record.caseId} has no pull request to merge (${statusOf(record)}).` };
    if (record.verdict !== "repaired" || judged.verdict !== "repaired") {
      return { ok: false, message: `Case ${record.caseId} is not repaired (${statusOf(record)}): PR #${judged.pr.number} is not merged.` };
    }
    if (judged.gate !== "OK") return { ok: false, message: `PR #${judged.pr.number}: the recorded gate is ${judged.gate ?? "NONE"}, not OK.` };
    const target = targetFor(targets, record.caseId);
    if (!target) return { ok: false, message: `Case ${record.caseId} has no gate repo configured; nothing is merged.` };
    // The PR must still be at the commit the recorded gate passed, and the live gate is read for that commit.
    if (!judged.gateSha) return { ok: false, message: `PR #${judged.pr.number}: no commit is recorded for its gate; not merged.` };
    const head = await prHeadSha(target.repo, judged.pr.number, gh);
    if (!sameSha(head, judged.gateSha)) {
      return { ok: false, message: `PR #${judged.pr.number} changed since SonarQube passed it; wait for the new analysis.` };
    }
    const gate = await liveGate(target.sonarProjectKey, judged.pr.number, head);
    if (gate !== "OK") return { ok: false, message: `PR #${judged.pr.number}: the SonarQube gate is ${gate} now, not OK; not merged.` };
    const state = await prState(target, judged.pr.number);
    if (state === "MERGED") return { ok: true, message: `PR #${judged.pr.number} is already merged.` };
    if (state !== "OPEN") return { ok: false, message: `PR #${judged.pr.number} is ${state.toLowerCase()}; not merged.` };
    await gh(["pr", "merge", String(judged.pr.number), "--repo", target.repo, "--squash"]);
    return { ok: true, message: `Merged PR #${judged.pr.number} (${judged.pr.url}).` };
  }

  async function reject(record: CaseRecord, reason: string, by: string): Promise<ReviewOutcome> {
    const judged = prAttempt(record);
    const target = targetFor(targets, record.caseId);
    if (!judged?.pr || !target) return { ok: false, message: `Case ${record.caseId} has no pull request to close (${statusOf(record)}).` };
    const state = await prState(target, judged.pr.number);
    if (state === "CLOSED") return { ok: true, message: `PR #${judged.pr.number} is already closed.` };
    if (state !== "OPEN") return { ok: false, message: `PR #${judged.pr.number} is ${state.toLowerCase()}; not closed.` };
    const comment = `Rejected by ${by} in the morning review: ${reason}`;
    await gh(["pr", "close", String(judged.pr.number), "--repo", target.repo, "--comment", comment]);
    return { ok: true, message: `Closed PR #${judged.pr.number}: ${reason}` };
  }

  /** The Evidence report: the case from its record, its number on the night, and the public page or the local file. */
  function evidence(record: CaseRecord, night: string): ReviewOutcome {
    const c = caseFromRecord(record);
    const listed = readSavedGazette(deps.paths.runsDir, night)?.facts?.cases;
    const index = Array.isArray(listed) ? listed.findIndex((item) => item?.caseId === record.caseId) : -1;
    const n = index >= 0 ? index + 1 : undefined;
    const path = evidencePagePath(deps.paths.runsDir, night, record.caseId);
    const file = basename(path);
    const isPublic = deps.isPublic ?? ((on: string, name: string) => isPublicNight(deps.paths.runsDir, on, name));
    const pageUrl = isPublic(night, file) ? `${GAZETTE_PAGES_URL}/${night}/cases/${file}` : undefined;
    return {
      ok: true,
      message: `${evidenceTitle(c, n)}: ${cardStatus(c).label}`,
      evidence: { case: c, ...(n ? { n } : {}), ...(pageUrl ? { pageUrl } : {}) },
      ...(pageUrl ? {} : { evidencePath: path }),
    };
  }

  return {
    async refusal(night) {
      return (await isOpen(night)) ? RUN_OPEN : undefined;
    },
    async review(action, night, caseId, opts) {
      if (await isOpen(night)) return { ok: false, message: RUN_OPEN };
      const by = opts.by ?? "someone";
      const reason = opts.reason?.trim() ?? "";
      if (action === "reject" && !reason) return { ok: false, message: "A rejection needs a reason." };
      const record = readCase(deps.paths, caseId);
      if (!record) return { ok: false, message: `There is no case record for ${caseId}.` };
      let outcome: ReviewOutcome;
      if (action === "evidence") return evidence(record, night);
      try {
        outcome = action === "approve" ? await approve(record) : await reject(record, reason, by);
      } catch (error) {
        outcome = { ok: false, message: `Failed: ${error instanceof Error ? error.message : String(error)}` };
      }
      appendRunsLog(deps.paths.runsDir, night, { event: "review", action, caseId, by, ok: outcome.ok, message: outcome.message });
      return outcome;
    },
  };
}
