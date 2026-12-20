import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { dirname, join } from "node:path";
import { bin } from "../bin.js";
import type { EffectJournal } from "../store/effects.js";

export interface TirionTask {
  caseId: string;
  attempt: number;
  worktree: string;
  brief: string;
  allowedPaths: string[];
  costCapUsd: number;
  timeoutSec: number;
}

export interface TirionResult {
  outcome: "succeeded" | "failed" | "retryable";
  sessionId?: string;
  costUsd?: number;
  patchPath?: string;
  patchHash?: string;
  /** `stopped early: <reason>`: the session ended non-zero but left edits, kept for the Judge to verify. */
  note?: string;
  reused: boolean;
}

/** Runs Tirion for the task, writing its result-json to `resultFile`; resolves to the exit code. */
export type TirionExec = (task: TirionTask, resultFile: string) => Promise<number>;

/** Tirion's documented "connection lost; the same command is safe to run again" exit code. */
const EXIT_RETRYABLE = 75;
const SETTINGS_FILE = "tirion-settings.toml";
/** Pathspec that keeps the cost-cap settings file we write out of the patch. */
const PATCH_PATHSPEC = ["--", ".", `:(exclude)${SETTINGS_FILE}`];
/** Grace on top of Tirion's own --timeout before we kill the process ourselves. */
const KILL_GRACE_SEC = 30;
const SESSION_SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function effectId(task: TirionTask): string {
  return `tirion:${task.caseId}:${task.attempt}`;
}

export function sessionIdFor(task: TirionTask): string {
  return `tirion-${task.caseId}-${task.attempt}`;
}

/** Tirion's result-json for one attempt: `state/cases/<caseId>/tirion-<attempt>.json` under the state root. */
export function tirionResultFile(caseId: string, attempt: number, root = process.cwd()): string {
  return join(root, "state", "cases", caseId, `tirion-${attempt}.json`);
}

/** Where a task's artifacts live under the state root (default: the process cwd). */
export function tirionPaths(task: TirionTask, root = process.cwd()): { patchPath: string; resultFile: string } {
  return {
    patchPath: join(root, "patches", `${effectId(task)}.diff`),
    resultFile: tirionResultFile(task.caseId, task.attempt, root),
  };
}

/**
 * Runs one Tirion repair attempt at most once per (case, attempt), keyed by the
 * effect `tirion:<caseId>:<attempt>`:
 * - complete → the stored result, `reused: true`, no call;
 * - begun with `patches/<id>.diff` on disk (crash after the patch, before
 *   `complete`) → reconciled as complete, `reused: true`, no call;
 * - otherwise begin, run, write the patch with `git diff`, complete.
 * A retryable exit (75) leaves the effect begun with no patch, so the next call
 * runs again and `--resume-existing` reopens the same session. Any other non-zero
 * exit (e.g. `permission_fail` under fail-on-ask) that left edits keeps them:
 * `succeeded` with `note: "stopped early: <reason>"`, so the Judge verifies the
 * patch; with no edits it is `failed`.
 */
export async function runTirion(
  task: TirionTask,
  journal: EffectJournal,
  exec: TirionExec = execTirion,
  root = process.cwd(),
): Promise<TirionResult> {
  if (!SESSION_SLUG.test(task.caseId) || task.caseId.length > 100) {
    throw new Error(`case id ${JSON.stringify(task.caseId)} cannot form a Tirion session id`);
  }
  const id = effectId(task);
  const { patchPath, resultFile } = tirionPaths(task, root);

  const state = journal.state(id);
  if (state === "complete") return { ...(journal.result(id) as Omit<TirionResult, "reused">), reused: true };
  if (state === "begun" && existsSync(patchPath)) {
    const { note, ...session } = readSession(task, resultFile);
    const stored = { outcome: "succeeded" as const, ...session, ...patchFacts(patchPath), ...(note ? { note: `stopped early: ${note}` } : {}) };
    journal.complete(id, stored);
    return { ...stored, reused: true };
  }

  journal.begin(id, "tirion", { worktree: task.worktree, sessionId: sessionIdFor(task), resultFile });
  mkdirSync(dirname(resultFile), { recursive: true });
  const exitCode = await exec(task, resultFile);
  const { note, ...session } = readSession(task, resultFile);
  if (exitCode === EXIT_RETRYABLE) return { outcome: "retryable", ...session, reused: false };

  let stored: Omit<TirionResult, "reused">;
  if (exitCode === 0) {
    stored = { outcome: "succeeded", ...session, ...writePatch(task.worktree, patchPath) };
  } else {
    const patch = writePatch(task.worktree, patchPath, { skipEmpty: true });
    stored = patch
      ? { outcome: "succeeded", ...session, ...patch, note: `stopped early: ${note ?? `exit ${exitCode}`}` }
      : { outcome: "failed", ...session };
  }
  journal.complete(id, stored);
  return { ...stored, reused: false };
}

/**
 * Session id and cost from Tirion's result-json, tolerating a missing or partial file.
 * Cost is `usage.session.estimated_usd_micros` (integer micro-USD, a local estimate).
 * `note` is why the session stopped (`exit_classification`, with `incomplete.reason`)
 * when that is not `success`.
 */
function readSession(task: TirionTask, resultFile: string): { sessionId: string; costUsd?: number; note?: string } {
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(readFileSync(resultFile, "utf8")) as Record<string, unknown>;
  } catch {
    // no result: the run died before writing it
  }
  const sessionId = typeof parsed.session_id === "string" ? parsed.session_id : sessionIdFor(task);
  const value = field(field(field(parsed, "usage"), "session"), "estimated_usd_micros");
  const classification = parsed.exit_classification;
  const incomplete = field(field(parsed, "incomplete"), "reason");
  const note =
    typeof classification === "string" && classification !== "success"
      ? `${classification}${typeof incomplete === "string" ? ` (${incomplete})` : ""}`
      : undefined;
  return {
    sessionId,
    ...(typeof value === "number" && Number.isFinite(value) ? { costUsd: value / 1e6 } : {}),
    ...(note ? { note } : {}),
  };
}

function field(obj: unknown, key: string): unknown {
  return typeof obj === "object" && obj !== null ? (obj as Record<string, unknown>)[key] : undefined;
}

function patchFacts(patchPath: string): { patchPath: string; patchHash: string } {
  return { patchPath, patchHash: createHash("sha256").update(readFileSync(patchPath)).digest("hex") };
}

/**
 * Writes the worktree's changes, new files included, as a binary-safe diff.
 * Written to a temp file and renamed, so an existing patch file is always whole.
 * With `skipEmpty`, an empty diff writes nothing and returns undefined.
 */
function writePatch(worktree: string, patchPath: string): { patchPath: string; patchHash: string };
function writePatch(
  worktree: string,
  patchPath: string,
  opts: { skipEmpty: true },
): { patchPath: string; patchHash: string } | undefined;
function writePatch(
  worktree: string,
  patchPath: string,
  opts: { skipEmpty?: boolean } = {},
): { patchPath: string; patchHash: string } | undefined {
  const gitBin = bin("git");
  const git = (args: string[], input?: Buffer) =>
    execFileSync(gitBin, args, { cwd: worktree, input, maxBuffer: 64 * 1024 * 1024 });
  // `git add --all` with an exclude pathspec still fails ("paths are ignored") when the
  // settings file is git-ignored, so mark only the untracked, non-ignored files.
  const untracked = git(["ls-files", "-z", "--others", "--exclude-standard", ...PATCH_PATHSPEC]);
  if (untracked.length > 0) {
    git(["--literal-pathspecs", "add", "--intent-to-add", "--pathspec-from-file=-", "--pathspec-file-nul"], untracked);
  }
  const diff = git(["diff", "--binary", ...PATCH_PATHSPEC]);
  if (opts.skipEmpty && diff.length === 0) return undefined;
  mkdirSync(dirname(patchPath), { recursive: true });
  const tmp = `${patchPath}.tmp`;
  writeFileSync(tmp, diff);
  renameSync(tmp, patchPath);
  return patchFacts(patchPath);
}

/**
 * Puts the per-session cost cap in the worktree's `tirion-settings.toml`
 * (`[limits] session_cost_cap_usd`, the `/limits cap` equivalent). Refuses to
 * overwrite a different settings file rather than clobber a target repo's own.
 */
export function writeCostCap(worktree: string, usd: number): void {
  const file = join(worktree, SETTINGS_FILE);
  const content = `[limits]\nsession_cost_cap_usd = ${usd}\n`;
  if (existsSync(file)) {
    if (readFileSync(file, "utf8") === content) return;
    throw new Error(`${file} already exists with other settings; refusing to overwrite it`);
  }
  writeFileSync(file, content);
}

/**
 * Secrets the repair agent must not see: it runs untrusted repository code, and
 * ANTHROPIC_API_KEY could switch Tirion from the user's plan sign-in to API billing.
 */
export const TIRION_SCRUBBED_ENV = [
  "ANTHROPIC_API_KEY",
  "DISCORD_BOT_TOKEN",
  "DISCORD_CHANNEL_ID",
  "SLACK_BOT_TOKEN",
  "SLACK_APP_TOKEN",
  "SLACK_CHANNEL_ID",
  "SONAR_TOKEN",
  "GITHUB_TOKEN",
] as const;

/** `env` without the TIRION_SCRUBBED_ENV keys; everything else passes through. */
export function tirionEnv(env: Readonly<NodeJS.ProcessEnv> = process.env): NodeJS.ProcessEnv {
  const scrubbed: NodeJS.ProcessEnv = { ...env };
  for (const key of TIRION_SCRUBBED_ENV) delete scrubbed[key];
  return scrubbed;
}

/** Runs headless Tirion with the flags verified in `tirion --help` (0.5.0.983). */
export function execTirion(task: TirionTask, resultFile: string, tirionBin = bin("tirion")): Promise<number> {
  writeCostCap(task.worktree, task.costCapUsd);
  mkdirSync(dirname(resultFile), { recursive: true });
  const prompt =
    task.allowedPaths.length > 0 ? `${task.brief}\n\nEdit only these paths: ${task.allowedPaths.join(", ")}` : task.brief;
  const args = [
    "-C", task.worktree,
    "--prompt", prompt,
    "--format", "result-json",
    "--result-file", resultFile,
    "--timeout", String(task.timeoutSec),
    "--prompt-permission-mode", "fail-on-ask",
    "--access", "workspace",
    "--max-model-requests", "60",
    "--session-id", sessionIdFor(task),
    "--resume-existing",
  ];
  const log = openSync(resultFile.replace(/\.json$/, "") + ".log", "a");
  return new Promise<number>((resolve, reject) => {
    const child = spawn(tirionBin, args, { stdio: ["ignore", log, log], env: tirionEnv() });
    const backstop = setTimeout(() => child.kill("SIGKILL"), (task.timeoutSec + KILL_GRACE_SEC) * 1000);
    let closed = false;
    // A spawn failure emits both "error" and "close"; release the log once.
    const done = () => {
      clearTimeout(backstop);
      if (closed) return;
      closed = true;
      closeSync(log);
    };
    child.on("error", (err) => {
      done();
      reject(err);
    });
    child.on("close", (code, signal) => {
      done();
      resolve(code ?? 128 + (signal ? constants.signals[signal] : 0));
    });
  });
}
