import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MAX_REPAIR_ATTEMPTS } from "../agents/doctor.js";
import type { WorkItem } from "../queue/queue.js";
import { workRoot, workdirName } from "../sandbox/runner.js";
import { NightBudget } from "./budget.js";
import { dockerRemoveContainers, type CaseRunResult, type OpenRun } from "./night.js";
import { appendRunsLog, type CaseSpec, type WorkflowMode } from "./steps.js";

/** Cases investigated at once (plan default). */
export const CASE_CONCURRENCY = 2;
/** Below this much free disk the night starts no case (Review Focus 5). */
export const MIN_FREE_DISK_BYTES = 5 * 1024 ** 3;
const HOUR_MS = 3_600_000;

/** What the loop needs of a case run; `Night` is one. */
export type CaseOutcome = Pick<CaseRunResult, "runId" | "status" | "state">;

export interface CaseRunner {
  start(spec: CaseSpec): Promise<CaseOutcome>;
  resume(runId: string): Promise<CaseOutcome>;
  openRuns(): Promise<OpenRun[]>;
}

export type StopReason = "queue empty" | "window ended" | "paused: low disk" | "called in";

export interface FinishedCase {
  caseId: string;
  runId?: string;
  status: string;
  verdict?: string;
  error?: string;
}

export interface NightlyOptions {
  night: string;
  stateDir: string;
  runsDir: string;
  queue: { nextItem(): WorkItem | null };
  runner: CaseRunner;
  /** End of the window (epoch ms): no case starts at or after it. */
  deadline: number;
  mode?: WorkflowMode;
  concurrency?: number;
  now?: () => number;
  /** Free bytes where the cases write (default: the work root's file system). */
  freeDiskBytes?: () => number;
  /** Whether the night's shared spend cap is reached (default: the $15 night budget). */
  budgetExhausted?: () => boolean;
  /** Removes a finished case's worktrees and containers (default: `cleanupCase`). */
  cleanup?: (spec: CaseSpec) => Promise<void>;
  /** The night was called in (SIGTERM, the early edition): start and resume nothing more. */
  stop?: { readonly requested: boolean };
  /** The night's cases in the queue, logged on `night-started` for the bot's status line. */
  queued?: number;
}

export interface NightlyResult {
  stopReason: StopReason;
  started: string[];
  resumed: string[];
  finished: FinishedCase[];
}

/** Free bytes on the file system holding `path` (or its nearest existing parent). */
export function freeBytes(path: string): number {
  let dir = path;
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  const stats = statfsSync(dir);
  return Number(stats.bavail) * Number(stats.bsize);
}

/**
 * Frees a case that reached its verdict: its containers, its repair and patched worktrees, and its
 * workdir (clone and venv). The patches and case record under the state directory stay.
 */
export async function cleanupCase(spec: CaseSpec, root = workRoot(), removeContainers = dockerRemoveContainers): Promise<void> {
  const workdir = join(root, workdirName(spec.repo, spec.commit, spec.python));
  await removeContainers(workdir);
  const worktrees = join(root, "worktrees");
  for (let attempt = 1; attempt <= MAX_REPAIR_ATTEMPTS; attempt++) {
    rmSync(join(worktrees, `${spec.caseId}-${attempt}`), { recursive: true, force: true });
  }
  const patched = join(worktrees, "patched");
  const mine = new RegExp(`^${spec.caseId.replace(/[.]/g, "\\.")}-[0-9a-f]{12}(\\.ok)?$`);
  if (existsSync(patched)) {
    for (const name of readdirSync(patched)) if (mine.test(name)) rmSync(join(patched, name), { recursive: true, force: true });
  }
  rmSync(workdir, { recursive: true, force: true });
}

export interface NightWindow {
  night: string;
  startedAt: number;
  deadline: number;
  /** True when a restart continues a window that had not ended. */
  resumed: boolean;
}

/**
 * The night's window (`--hours`), kept in `state/window.json` so a restarted night keeps its
 * original deadline and night name, even past midnight. An ended window is replaced.
 */
export function openWindow(stateDir: string, hours: number, now = Date.now()): NightWindow {
  if (!(hours > 0)) throw new Error("--hours must be a positive number");
  const file = join(stateDir, "window.json");
  if (existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Omit<NightWindow, "resumed">;
    if (now < saved.deadline) return { night: saved.night, startedAt: saved.startedAt, deadline: saved.deadline, resumed: true };
  }
  const window = { night: new Date(now).toLocaleDateString("en-CA"), startedAt: now, deadline: now + hours * HOUR_MS };
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(window)}\n`);
  renameSync(`${file}.tmp`, file);
  return { ...window, resumed: false };
}

const targetOf = (spec: Pick<CaseSpec, "repo" | "commit" | "python">) => JSON.stringify([spec.repo, spec.commit, spec.python]);

/**
 * The night loop. First it resumes the case runs a crash left open, then it pulls work from the
 * queue, at most `concurrency` (2) cases at once; each case is its own durable run. It stops
 * starting cases when the window ends, the queue is empty, or free disk is under 5 GB with
 * nothing running to free it ("paused: low disk"); open cases always finish. A spent budget does
 * not end the night: it is logged once (`budget-spent`), the cases stop calling models and
 * repairing, and the experiments go on.
 * A case that reaches a verdict is cleaned up; a failed run keeps its workdir for a resume.
 */
export async function runNightly(opts: NightlyOptions): Promise<NightlyResult> {
  const now = opts.now ?? Date.now;
  const concurrency = opts.concurrency ?? CASE_CONCURRENCY;
  const freeDisk = opts.freeDiskBytes ?? (() => freeBytes(workRoot()));
  const budgetExhausted =
    opts.budgetExhausted ?? (() => new NightBudget(join(opts.stateDir, "spend.jsonl"), opts.night).exhausted());
  const cleanup = opts.cleanup ?? ((spec: CaseSpec) => cleanupCase(spec));
  const log = (line: Record<string, unknown>) => appendRunsLog(opts.runsDir, opts.night, line);

  const running = new Map<number, { promise: Promise<void>; target?: string }>();
  const started: string[] = [];
  const resumed: string[] = [];
  const finished: FinishedCase[] = [];
  let next = 0;

  const launch = (caseId: string, run: () => Promise<CaseOutcome>, target?: string) => {
    const slot = next++;
    const promise = (async () => {
      try {
        const result = await run();
        const spec = result.state.input;
        const verdict = result.state.verdict;
        finished.push({ caseId, runId: result.runId, status: result.status, ...(verdict === undefined ? {} : { verdict }) });
        running.delete(slot);
        const shared = [...running.values()].some((other) => other.target !== undefined && other.target === targetOf(spec));
        if (result.status === "succeeded" && verdict !== undefined && !shared) {
          try {
            await cleanup(spec);
            log({ event: "cleaned", caseId, runId: result.runId });
          } catch (error) {
            log({ event: "cleanup-failed", caseId, error: (error as Error).message });
          }
        }
      } catch (error) {
        finished.push({ caseId, status: "error", error: (error as Error).message });
        log({ event: "case-error", caseId, error: (error as Error).message });
      } finally {
        running.delete(slot);
      }
    })();
    running.set(slot, { promise, target });
  };
  const waitForOne = () => Promise.race([...running.values()].map((entry) => entry.promise));

  const pending = (await opts.runner.openRuns()).filter((run) => !run.live);
  log({
    event: "night-started",
    deadline: new Date(opts.deadline).toISOString(),
    openRuns: pending.map((run) => run.id),
    ...(opts.queued === undefined ? {} : { queued: opts.queued }),
  });

  let stopReason: StopReason | undefined;
  let lowDisk = false;
  let budgetLogged = false;
  while (!stopReason) {
    if (opts.stop?.requested) {
      stopReason = "called in";
      break;
    }
    if (running.size >= concurrency) {
      await waitForOne();
      continue;
    }
    const open = pending.shift();
    if (open) {
      resumed.push(open.id);
      launch(open.caseId, () => opts.runner.resume(open.id));
      continue;
    }
    if (now() >= opts.deadline) {
      stopReason = "window ended";
      break;
    }
    if (!budgetLogged && budgetExhausted()) {
      budgetLogged = true;
      log({ event: "budget-spent" });
    }

    const free = freeDisk();
    if (free < MIN_FREE_DISK_BYTES) {
      if (!lowDisk) log({ event: "paused", reason: "paused: low disk", freeBytes: free, running: running.size });
      lowDisk = true;
      if (running.size === 0) stopReason = "paused: low disk";
      else await waitForOne();
      continue;
    }
    lowDisk = false;

    const item = opts.queue.nextItem();
    if (!item) {
      stopReason = "queue empty";
      break;
    }
    const spec: CaseSpec = {
      caseId: item.id,
      repo: item.repo,
      commit: item.commit,
      python: item.python,
      mode: opts.mode ?? "full",
      night: opts.night,
      ...(item.subdir ? { subdir: item.subdir } : {}),
    };
    started.push(item.id);
    log({ event: "case-started", caseId: item.id, source: item.source });
    launch(item.id, () => opts.runner.start(spec), targetOf(spec));
  }

  while (running.size > 0) await waitForOne();
  // Called in while the last cases ran: they halted, so that is why the night ended.
  if (opts.stop?.requested) stopReason = "called in";
  log({ event: "night-finished", stopReason, started: started.length, resumed: resumed.length, finished: finished.length });
  return { stopReason, started, resumed, finished };
}
