import { spawn as spawnProcess } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBin } from "../bin.js";
import { WorkQueue } from "../queue/queue.js";
import { isProcessAlive, isStale, readRunsLog, type Liveness, type NightPaths } from "./night.js";

/** `/goodnight` without hours. */
export const DEFAULT_NIGHT_HOURS = 6.5;
/** The longest night `/goodnight` starts. */
export const MAX_NIGHT_HOURS = 8;
const HOUR_MS = 3_600_000;
const NIGHT_HEARTBEAT_MS = 10_000;

/** The night loop's own heartbeat: the night it works and the process working it. */
export interface NightLiveness extends Liveness {
  night: string;
}

/** What `openWindow` keeps in `state/window.json`. */
export interface SavedWindow {
  night: string;
  startedAt: number;
  deadline: number;
}

export const nightLiveFile = (stateDir: string) => join(stateDir, "live", "night.json");
export const nightLogFile = (runsDir: string, night: string) => join(runsDir, night, "night.log");

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(value));
  renameSync(`${file}.tmp`, file);
}

export const readWindow = (stateDir: string) => readJson<SavedWindow>(join(stateDir, "window.json"));
export const readNightLiveness = (stateDir: string) => readJson<NightLiveness>(nightLiveFile(stateDir));

/** The local date `YYYY-MM-DD` of `t`. */
export const localDate = (t: number) => new Date(t).toLocaleDateString("en-CA");

/** Local `HH:MM` of `t`. */
export function clockTime(t: number): string {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * The morning a moment belongs to: nights run from noon to noon, so 18:00 on the 20th and 01:00 on
 * the 21st both lead to the morning of the 21st (the local date twelve hours later).
 */
export const morningOf = (t: number) => localDate(t + 12 * HOUR_MS);

/** Tonight's window: the saved window, if it started in the night that leads to `now`'s morning. */
export function tonightWindow(stateDir: string, now: number): SavedWindow | undefined {
  const window = readWindow(stateDir);
  return window && morningOf(window.startedAt) === morningOf(now) ? window : undefined;
}

export type NightStatus =
  | { state: "none" }
  | { state: "running" | "done"; night: string; done: number; total: number; deadline: number; pid?: number };

/** Distinct cases of the night whose run finished, and the queue size the loop logged. */
function progress(runsDir: string, night: string): { done: number; total: number } {
  const log = readRunsLog(runsDir, night);
  const done = new Set(log.filter((line) => line.event === "finished").map((line) => line.caseId)).size;
  const started = log.filter((line) => line.event === "night-started" && typeof line.queued === "number").at(-1);
  return { done, total: Math.max(done, (started?.queued as number | undefined) ?? 0) };
}

/**
 * Tonight's night shift: `running` while tonight's window has a live night heartbeat (fresh, and its
 * pid alive; survives a bot restart), `done` when tonight's window exists but nothing is working it,
 * and `none` when no night was started for this morning.
 */
export function nightStatus(paths: NightPaths, now = Date.now(), alive: (pid: number) => boolean = isProcessAlive): NightStatus {
  const window = tonightWindow(paths.stateDir, now);
  if (!window) return { state: "none" };
  const live = readNightLiveness(paths.stateDir);
  const running = live?.night === window.night && !isStale(live, now, alive);
  return {
    state: running ? "running" : "done",
    night: window.night,
    ...progress(paths.runsDir, window.night),
    deadline: window.deadline,
    ...(running && live ? { pid: live.pid } : {}),
  };
}

/** The night `openWindow` will use at `now`, and its deadline. */
export function nextWindow(stateDir: string, hours: number, now: number): SavedWindow {
  const saved = readWindow(stateDir);
  if (saved && now < saved.deadline) return saved;
  return { night: localDate(now), startedAt: now, deadline: now + hours * HOUR_MS };
}

/** The cases in the queue (every tier, the ones taken this night included). */
export function queueSize(benchmarkDir: string): number {
  const dir = mkdtempSync(join(tmpdir(), "mafia-queue-"));
  try {
    const queue = WorkQueue.load(benchmarkDir, join(dir, "taken.jsonl"));
    let n = 0;
    while (queue.nextItem()) n++;
    return n;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Checks `/goodnight`'s hours: a number above 0 and at most 8 (default 6.5). */
export function parseHours(value: string | number | undefined | null): number {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) return DEFAULT_NIGHT_HOURS;
  const hours = Number(value);
  if (!Number.isFinite(hours) || hours <= 0 || hours > MAX_NIGHT_HOURS) {
    throw new Error(`The night shift works more than 0 and at most ${MAX_NIGHT_HOURS} hours (default ${DEFAULT_NIGHT_HOURS}).`);
  }
  return hours;
}

export class NightRunning extends Error {
  constructor(readonly status: Exclude<NightStatus, { state: "none" }>) {
    super(`the night shift is already out (pid ${status.pid ?? "unknown"})`);
    this.name = "NightRunning";
  }
}

interface Child {
  pid?: number | undefined;
  unref(): void;
}
export type Spawner = (command: string, args: readonly string[], options: { detached: true; stdio: ["ignore", number, number]; env: NodeJS.ProcessEnv }) => Child;

export interface StartNightOptions {
  paths: NightPaths;
  benchmarkDir: string;
  hours: number;
  /** Who started it, for the log. */
  by?: string;
  now?: number;
  spawn?: Spawner;
  /** `caffeinate` (macOS), or undefined to run without it (default: looked up by absolute path on darwin). */
  caffeinate?: () => string | undefined;
  platform?: NodeJS.Platform;
  /** The CLI module to run (default: `dist/src/cli.js` beside this module). */
  cli?: string;
  node?: string;
  alive?: (pid: number) => boolean;
  env?: NodeJS.ProcessEnv;
}

export interface StartedNight {
  night: string;
  pid: number;
  deadline: number;
  /** The command line, `caffeinate -i` first when it wraps the night. */
  command: string[];
  log: string;
}

/** `caffeinate` by absolute path (`MAFIA_CAFFEINATE_BIN` overrides), or undefined when it is missing. */
export function findCaffeinate(env: NodeJS.ProcessEnv = process.env): string | undefined {
  try {
    return resolveBin("caffeinate", "MAFIA_CAFFEINATE_BIN", undefined, env);
  } catch {
    return undefined;
  }
}

const stamp = (now: number, line: string) => `${new Date(now).toISOString()} ${line}\n`;

/**
 * Starts the night as a detached child (`node dist/src/cli.js night --hours <h>` with the bot's
 * `--state`, `--runs` and `--benchmark`), its output timestamped into `runs/<night>/night.log`;
 * on macOS wrapped in `caffeinate -i` so the machine stays awake. Refuses while a night is live.
 * Writes the night heartbeat at once, so a second start in the next seconds is refused too.
 */
export function startNight(opts: StartNightOptions): StartedNight {
  const now = opts.now ?? Date.now();
  const status = nightStatus(opts.paths, now, opts.alive);
  if (status.state === "running") throw new NightRunning(status);
  const live = readNightLiveness(opts.paths.stateDir);
  if (live && !isStale(live, now, opts.alive)) throw new NightRunning({ state: "running", night: live.night, done: 0, total: 0, deadline: now, pid: live.pid });
  const window = nextWindow(opts.paths.stateDir, opts.hours, now);
  const cli = opts.cli ?? fileURLToPath(new URL("../cli.js", import.meta.url));
  const night = [
    opts.node ?? process.execPath,
    cli,
    "night",
    "--hours",
    String(opts.hours),
    "--state",
    opts.paths.stateDir,
    "--runs",
    opts.paths.runsDir,
    "--benchmark",
    opts.benchmarkDir,
  ];
  const platform = opts.platform ?? process.platform;
  const caffeinate = platform === "darwin" ? (opts.caffeinate ?? (() => findCaffeinate(opts.env)))() : undefined;
  const command = caffeinate ? [caffeinate, "-i", ...night] : night;
  const log = nightLogFile(opts.paths.runsDir, window.night);
  mkdirSync(join(log, ".."), { recursive: true });
  const fd = openSync(log, "a");
  try {
    writeSync(fd, stamp(now, `night started${opts.by ? ` by ${opts.by}` : ""}: ${command.join(" ")}`));
    if (platform === "darwin" && !caffeinate) writeSync(fd, stamp(now, "note: caffeinate not found; running without it, so the Mac may sleep"));
    const child = (opts.spawn ?? (spawnProcess as unknown as Spawner))(command[0] as string, command.slice(1), {
      detached: true,
      stdio: ["ignore", fd, fd],
      env: { ...(opts.env ?? process.env), MAFIA_LOG_TIMESTAMPS: "1" },
    });
    child.unref();
    if (child.pid === undefined) throw new Error(`the night shift could not start: ${command[0]} did not run`);
    writeJson(nightLiveFile(opts.paths.stateDir), { pid: child.pid, heartbeatAt: new Date(now).toISOString(), night: window.night } satisfies NightLiveness);
    return { night: window.night, pid: child.pid, deadline: window.deadline, command, log };
  } finally {
    closeSync(fd);
  }
}

/**
 * Claims the night for this process: refuses when another live night process holds it (the bot's
 * placeholder for our own wrapper, the parent pid, is ours), then beats every 10 s. Returns the
 * release, which removes the heartbeat.
 */
export function claimNight(stateDir: string, night: string, alive: (pid: number) => boolean = isProcessAlive): () => void {
  const live = readNightLiveness(stateDir);
  if (live && live.pid !== process.pid && live.pid !== process.ppid && !isStale(live, Date.now(), alive)) {
    throw new Error(`the night shift is already out (pid ${live.pid}); it is stale after 60 s without a heartbeat`);
  }
  const beat = () => writeJson(nightLiveFile(stateDir), { pid: process.pid, heartbeatAt: new Date().toISOString(), night } satisfies NightLiveness);
  beat();
  const timer = setInterval(beat, NIGHT_HEARTBEAT_MS);
  timer.unref();
  return () => {
    clearInterval(timer);
    const current = readNightLiveness(stateDir);
    if (current?.pid === process.pid && existsSync(nightLiveFile(stateDir))) rmSync(nightLiveFile(stateDir), { force: true });
  };
}
