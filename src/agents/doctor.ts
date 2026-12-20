import type { EvidenceRow } from "../detective/investigate.js";
import type { EffectJournal } from "../store/effects.js";
import { runTirion, type TirionExec, type TirionResult } from "../tirion/worker.js";

/** Leak classes from the Detective's classification (Task 7), or why there is none. */
export type LeakClass = "cwd" | "env" | "mock" | "global" | "time" | "file" | "other";

/** The fields of a proven case the Doctor needs to brief Tirion. */
export interface DoctorCase {
  caseId: string;
  /** Repair attempt, 1 or 2 (at most 2 per case). */
  attempt: number;
  /** The case attempt's isolated git worktree. */
  worktree: string;
  victim: string;
  culprits: string[];
  accomplices: string[];
  evidence: EvidenceRow[];
  leak: LeakClass | "skipped: no key";
  leakExplanation?: string;
  /** Repo-relative paths Tirion may edit; the Judge's integrity check uses the same list. */
  allowedPaths: string[];
  /** Attempt 2: why the Judge rejected attempt 1 (checks, integrity violations, gate). */
  rejectionReasons?: string[];
}

export interface DoctorDeps {
  journal: EffectJournal;
  exec?: TirionExec;
  /** State root for patches and result files (default: the process cwd). */
  root?: string;
  timeoutSec?: number;
}

/** Per-session Tirion cost cap (plan budget). */
export const TIRION_COST_CAP_USD = 1.5;
export const MAX_REPAIR_ATTEMPTS = 2;
const DEFAULT_TIMEOUT_SEC = 600;

/** The structured brief handed to Tirion: facts from the case record only. */
export function buildBrief(c: DoctorCase): string {
  const list = (items: string[]) => (items.length ? items.map((t) => `- ${t}`).join("\n") : "- (none)");
  const leak =
    c.leak === "skipped: no key"
      ? "Leak class: unknown (not classified: skipped: no key). Find the leaked state from the culprit's source."
      : `Leak class: ${c.leak}${c.leakExplanation ? `: ${c.leakExplanation}` : ""}`;
  return [
    "Repair an order-dependent pytest failure.",
    "",
    `Victim (passes alone, fails after the culprit):\n- ${c.victim}`,
    `Culprit (leaks state into the victim):\n${list(c.culprits)}`,
    `Accomplices (each alone also breaks the victim; same leak):\n${list(c.accomplices)}`,
    "",
    "Evidence:",
    "| experiment | order | victim result |",
    "|---|---|---|",
    ...c.evidence.map((row) => `| ${row.label} | ${row.order.join(" → ")} | ${row.result} |`),
    "",
    leak,
    "",
    ...(c.rejectionReasons?.length ? ["The Judge rejected the previous attempt:", list(c.rejectionReasons), ""] : []),
    "Fix the culprit's cleanup; never touch assertions.",
    "Do not run tests, do not install packages, do not create virtualenvs, do not use the network.",
    "The Judge runs the suite in an isolated sandbox after you.",
    "Read the culprit and the victim, make the smallest cleanup fix in the culprit (or a fixture it uses), and stop.",
    "Restore whatever state the culprit leaks (isolation and cleanup only). Do not delete or skip tests,",
    "add ordering, sleeps or config changes. Edit only these paths:",
    list(c.allowedPaths),
  ].join("\n");
}

/**
 * The Doctor: briefs headless Tirion on one proven case and runs one repair
 * attempt through the idempotent worker (reused on restart).
 */
export async function doctor(caseRecord: DoctorCase, deps: DoctorDeps): Promise<TirionResult> {
  const { attempt } = caseRecord;
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > MAX_REPAIR_ATTEMPTS) {
    throw new Error(`repair attempt ${attempt} is not 1..${MAX_REPAIR_ATTEMPTS}`);
  }
  return runTirion(
    {
      caseId: caseRecord.caseId,
      attempt,
      worktree: caseRecord.worktree,
      brief: buildBrief(caseRecord),
      allowedPaths: caseRecord.allowedPaths,
      costCapUsd: TIRION_COST_CAP_USD,
      timeoutSec: deps.timeoutSec ?? DEFAULT_TIMEOUT_SEC,
    },
    deps.journal,
    deps.exec,
    deps.root,
  );
}
