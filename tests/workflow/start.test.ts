import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { logLine } from "../../src/cli.js";
import {
  claimNight,
  morningOf,
  nightLiveFile,
  nightStatus,
  NightRunning,
  parseHours,
  queueSize,
  readNightLiveness,
  startNight,
  type Spawner,
} from "../../src/workflow/start.js";

const NOW = new Date(2026, 11, 21, 0, 30).getTime();
const NIGHT = "2026-12-21";

let dir: string;
let paths: { stateDir: string; runsDir: string };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "start-"));
  paths = { stateDir: join(dir, "state"), runsDir: join(dir, "runs") };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function fakeSpawn(pid = 777) {
  const calls: { command: string; args: readonly string[]; options: Parameters<Spawner>[2] }[] = [];
  let unrefs = 0;
  const spawn: Spawner = (command, args, options) => {
    calls.push({ command, args, options });
    return { pid, unref: () => void unrefs++ };
  };
  return { spawn, calls, unrefs: () => unrefs };
}

const base = { benchmarkDir: "/b", hours: 6.5, now: NOW, cli: "/app/dist/src/cli.js", node: "/usr/local/bin/node" };
const NIGHT_ARGS = ["/app/dist/src/cli.js", "night", "--hours", "6.5", "--state", "STATE", "--runs", "RUNS", "--benchmark", "/b"];
const args = () => NIGHT_ARGS.map((arg) => (arg === "STATE" ? paths.stateDir : arg === "RUNS" ? paths.runsDir : arg));

describe("startNight", () => {
  it("runs the night detached under caffeinate -i on macOS, logging to runs/<night>/night.log", () => {
    const fake = fakeSpawn();
    const started = startNight({ ...base, paths, spawn: fake.spawn, platform: "darwin", caffeinate: () => "/usr/bin/caffeinate", by: "prakhar" });
    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0] as (typeof fake.calls)[number];
    expect(call.command).toBe("/usr/bin/caffeinate");
    expect(call.args).toEqual(["-i", "/usr/local/bin/node", ...args()]);
    expect(call.options.detached).toBe(true);
    expect(call.options.stdio[0]).toBe("ignore");
    expect(call.options.stdio[1]).toBe(call.options.stdio[2]);
    expect(call.options.env.MAFIA_LOG_TIMESTAMPS).toBe("1");
    expect(fake.unrefs()).toBe(1);
    expect(started).toMatchObject({ night: NIGHT, pid: 777, deadline: NOW + 6.5 * 3_600_000, log: join(paths.runsDir, NIGHT, "night.log") });
    const log = readFileSync(started.log, "utf8");
    expect(log).toMatch(/^\d{4}-\d{2}-\d{2}T\S+Z night started by prakhar: \/usr\/bin\/caffeinate -i \/usr\/local\/bin\/node /);
    expect(log).not.toContain("note:");
    expect(readNightLiveness(paths.stateDir)).toMatchObject({ pid: 777, night: NIGHT });
  });

  it("runs without caffeinate when it is missing, and notes it", () => {
    const fake = fakeSpawn();
    const started = startNight({ ...base, paths, spawn: fake.spawn, platform: "darwin", caffeinate: () => undefined });
    expect(fake.calls[0]?.command).toBe("/usr/local/bin/node");
    expect(fake.calls[0]?.args).toEqual(args());
    expect(readFileSync(started.log, "utf8")).toMatch(/note: caffeinate not found; running without it/);
  });

  it("does not look for caffeinate off macOS", () => {
    const fake = fakeSpawn();
    let looked = 0;
    startNight({ ...base, paths, spawn: fake.spawn, platform: "linux", caffeinate: () => (looked++, "/usr/bin/caffeinate") });
    expect(looked).toBe(0);
    expect(fake.calls[0]?.command).toBe("/usr/local/bin/node");
  });

  it("refuses while a live night exists, and a second start right after the first", () => {
    const fake = fakeSpawn(process.pid);
    startNight({ ...base, paths, spawn: fake.spawn, platform: "linux" });
    writeFileSync(join(paths.stateDir, "window.json"), JSON.stringify({ night: NIGHT, startedAt: NOW, deadline: NOW + 3_600_000 }));
    expect(() => startNight({ ...base, paths, spawn: fake.spawn, platform: "linux", now: NOW + 1000 })).toThrow(NightRunning);
    expect(fake.calls).toHaveLength(1);
  });

  it("starts again once the heartbeat is stale or its process is gone", () => {
    const fake = fakeSpawn();
    mkdirSync(join(paths.stateDir, "live"), { recursive: true });
    writeFileSync(nightLiveFile(paths.stateDir), JSON.stringify({ pid: process.pid, heartbeatAt: new Date(NOW - 120_000).toISOString(), night: NIGHT }));
    startNight({ ...base, paths, spawn: fake.spawn, platform: "linux" });
    writeFileSync(nightLiveFile(paths.stateDir), JSON.stringify({ pid: 123, heartbeatAt: new Date(NOW).toISOString(), night: NIGHT }));
    startNight({ ...base, paths, spawn: fake.spawn, platform: "linux", alive: () => false });
    expect(fake.calls).toHaveLength(2);
  });

  it("keeps the open window's night and deadline (a resume)", () => {
    mkdirSync(paths.stateDir, { recursive: true });
    writeFileSync(join(paths.stateDir, "window.json"), JSON.stringify({ night: "2026-12-20", startedAt: NOW - 3_600_000, deadline: NOW + 3_600_000 }));
    const started = startNight({ ...base, paths, spawn: fakeSpawn().spawn, platform: "linux" });
    expect(started).toMatchObject({ night: "2026-12-20", deadline: NOW + 3_600_000 });
  });
});

describe("nightStatus", () => {
  it("is none without tonight's window, running with a live heartbeat, done without one", () => {
    expect(nightStatus(paths, NOW)).toEqual({ state: "none" });
    mkdirSync(join(paths.stateDir, "live"), { recursive: true });
    // Yesterday morning's night is not tonight's.
    writeFileSync(join(paths.stateDir, "window.json"), JSON.stringify({ night: "2026-12-20", startedAt: NOW - 24 * 3_600_000, deadline: NOW - 17 * 3_600_000 }));
    expect(nightStatus(paths, NOW)).toEqual({ state: "none" });
    writeFileSync(join(paths.stateDir, "window.json"), JSON.stringify({ night: NIGHT, startedAt: NOW, deadline: NOW + 3_600_000 }));
    writeFileSync(nightLiveFile(paths.stateDir), JSON.stringify({ pid: process.pid, heartbeatAt: new Date(NOW).toISOString(), night: NIGHT }));
    expect(nightStatus(paths, NOW + 5000)).toMatchObject({ state: "running", night: NIGHT, pid: process.pid, deadline: NOW + 3_600_000 });
    expect(nightStatus(paths, NOW + 61_000)).toMatchObject({ state: "done", night: NIGHT });
  });

  it("puts a night from the evening before and one after midnight in the same morning", () => {
    expect(morningOf(new Date(2026, 11, 20, 18).getTime())).toBe(NIGHT);
    expect(morningOf(new Date(2026, 11, 21, 1).getTime())).toBe(NIGHT);
    expect(morningOf(new Date(2026, 11, 21, 11, 59).getTime())).toBe(NIGHT);
    expect(morningOf(new Date(2026, 11, 21, 12).getTime())).toBe("2026-12-22");
  });
});

describe("the night process", () => {
  it("claims the night, refusing another live night process, and releases its heartbeat", () => {
    mkdirSync(join(paths.stateDir, "live"), { recursive: true });
    writeFileSync(nightLiveFile(paths.stateDir), JSON.stringify({ pid: 999_999, heartbeatAt: new Date().toISOString(), night: NIGHT }));
    expect(() => claimNight(paths.stateDir, NIGHT, () => true)).toThrow(/already out \(pid 999999\)/);
    // The bot's placeholder names the wrapper (our parent): the night is ours.
    writeFileSync(nightLiveFile(paths.stateDir), JSON.stringify({ pid: process.ppid, heartbeatAt: new Date().toISOString(), night: NIGHT }));
    const release = claimNight(paths.stateDir, NIGHT);
    expect(readNightLiveness(paths.stateDir)).toMatchObject({ pid: process.pid, night: NIGHT });
    release();
    expect(existsSync(nightLiveFile(paths.stateDir))).toBe(false);
  });

  it("timestamps its log lines when the bot started it", () => {
    const when = new Date("2026-12-21T01:00:00.000Z");
    expect(logLine("Night 2026-12-21", { MAFIA_LOG_TIMESTAMPS: "1" }, when)).toBe("2026-12-21T01:00:00.000Z Night 2026-12-21");
    expect(logLine("Night 2026-12-21", {}, when)).toBe("Night 2026-12-21");
  });
});

describe("hours and the queue", () => {
  it("defaults to 6.5 hours and takes at most 8", () => {
    expect(parseHours(undefined)).toBe(6.5);
    expect(parseHours(" ")).toBe(6.5);
    expect(parseHours("3")).toBe(3);
    expect(parseHours(8)).toBe(8);
    for (const bad of ["0", "-1", "8.5", "soon"]) expect(() => parseHours(bad)).toThrow(/at most 8 hours/);
  });

  it("counts the cases in the queue without taking any", () => {
    const benchmark = join(dir, "benchmark");
    mkdirSync(benchmark);
    writeFileSync(join(benchmark, "cases.json"), JSON.stringify([{ id: "a", repo: "r/a", commit: "1" }, { id: "b", repo: "r/b", commit: "2" }]));
    writeFileSync(join(benchmark, "backlog.json"), JSON.stringify([{ id: "c", repo: "r/c", commit: "3" }, { id: "a", repo: "r/a", commit: "1" }]));
    expect(queueSize(benchmark)).toBe(3);
    expect(queueSize(benchmark)).toBe(3);
  });
});
