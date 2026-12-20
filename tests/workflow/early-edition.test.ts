// The early edition's clean stop: a night called in (SIGTERM) stops after the experiments in
// progress, checkpoints, and a later resume repeats none of them. In-process first, then a child
// process like resume.test.ts, which gets a real SIGTERM.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nightIsOpen } from "../../src/notify/review.js";
import { Night, readRunsLog } from "../../src/workflow/night.js";
import { NightStop } from "../../src/workflow/stop.js";
import { LEAK, VICTIM, fakeOdrepo } from "./fake-sandbox.js";

const ROOT = join(import.meta.dirname, "..", "..");
const WORKER = join(ROOT, "dist", "tests", "workflow", "fake-night-worker.js");
const NIGHT = "2026-12-20";
let dir: string;
const savedHome = process.env.OMEGA_HOME;

beforeAll(() => {
  execFileSync(process.execPath, [join(ROOT, "node_modules", "typescript", "bin", "tsc"), "-p", join(ROOT, "tsconfig.json")], {
    cwd: ROOT,
    stdio: "inherit",
  });
  dir = mkdtempSync(join(tmpdir(), "mafia-early-"));
  process.env.OMEGA_HOME = join(dir, "omega-home");
}, 180_000);

afterAll(() => {
  if (savedHome === undefined) delete process.env.OMEGA_HOME;
  else process.env.OMEGA_HOME = savedHome;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** Recorded experiments (complete lines of experiments.jsonl). */
function recorded(stateDir: string): number {
  try {
    return readFileSync(join(stateDir, "experiments.jsonl"), "utf8").split("\n").filter(Boolean).length;
  } catch {
    return 0;
  }
}

async function until(check: () => boolean, timeoutMs = 60_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((wake) => setTimeout(wake, 20));
  }
}

async function resumeAndCheck(paths: { stateDir: string; runsDir: string }, before: number): Promise<void> {
  const { sandbox, runs } = fakeOdrepo();
  const result = await new Night(paths, { sandbox, model: { env: {} } }).resume();
  expect(result.status).toBe("succeeded");
  expect(result.state.verdict).toBe("proven");
  expect(result.state.investigations?.[result.state.primary ?? -1]).toMatchObject({ victim: VICTIM, culprits: [LEAK] });
  expect(result.experiments.repeated).toBe(0);
  expect(result.experiments.interrupted).toBe(0);
  expect(result.experiments.completedAtStart).toBe(before);
  expect(runs.length).toBe(result.experiments.completed - before);
}

describe("the early edition's stop", () => {
  it("halts a case run after the experiments in progress; the resume repeats 0", async () => {
    const paths = { stateDir: join(dir, "in-process", "state"), runsDir: join(dir, "in-process", "runs") };
    const stop = new NightStop();
    const night = new Night(paths, { sandbox: fakeOdrepo({ delayMs: 20 }).sandbox, model: { env: {} }, stop });
    const running = night.start({ caseId: "odrepo", repo: "file:///fixtures/odrepo", commit: "abc123", python: "3.12", mode: "investigate", night: NIGHT });
    await until(() => recorded(paths.stateDir) >= 8);
    stop.request();
    const halted = await running;
    expect(halted.status).toBe("stopped");
    const before = recorded(paths.stateDir);
    expect(halted.experiments.completed).toBe(before);
    expect(before).toBeGreaterThanOrEqual(8);

    const open = await new Night(paths).openRuns(NIGHT);
    expect(open).toEqual([expect.objectContaining({ id: halted.runId, live: false, status: "waiting" })]);
    expect(readRunsLog(paths.runsDir, NIGHT).find((line) => line.event === "stopped")).toMatchObject({ runId: halted.runId, repeated: 0 });
    // The paper may be printed: a stopped run is not a running one.
    expect(await nightIsOpen(paths, NIGHT)).toBe(false);

    await resumeAndCheck(paths, before);
  }, 60_000);

  it("stops the night process on SIGTERM; the resume repeats 0", async () => {
    const paths = { stateDir: join(dir, "child", "state"), runsDir: join(dir, "child", "runs") };
    const child = spawn(process.execPath, [WORKER, paths.stateDir, paths.runsDir, "100"], { stdio: ["ignore", "pipe", "inherit"] });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    const exit = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
    await until(() => recorded(paths.stateDir) >= 10);
    child.kill("SIGTERM");
    expect(await exit).toBe(0);
    expect(output).toContain("SIGTERM: the night shift is called in");
    expect(output).toContain("night stopped: called in");

    const log = readRunsLog(paths.runsDir, NIGHT);
    expect(log.find((line) => line.event === "night-started")).toMatchObject({ queued: 1 });
    expect(log.filter((line) => line.event === "stopped")).toHaveLength(1);
    expect(log.at(-1)).toMatchObject({ event: "night-finished", stopReason: "called in" });
    const before = recorded(paths.stateDir);
    expect(before).toBeGreaterThanOrEqual(10);

    await resumeAndCheck(paths, before);
  }, 120_000);
});
