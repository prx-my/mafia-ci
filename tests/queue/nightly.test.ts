import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkQueue, type WorkItem } from "../../src/queue/queue.js";
import { workdirName } from "../../src/sandbox/runner.js";
import { Night, readRunsLog, type CaseSpec } from "../../src/workflow/night.js";
import {
  CASE_CONCURRENCY,
  MIN_FREE_DISK_BYTES,
  cleanupCase,
  openWindow,
  runNightly,
  type CaseOutcome,
  type CaseRunner,
} from "../../src/workflow/nightly.js";
import { fakeOdrepo } from "../workflow/fake-sandbox.js";

const NIGHT = "2026-12-20";
const GB = 1024 ** 3;
let dir: string;
let paths: { stateDir: string; runsDir: string };
const savedHome = process.env.OMEGA_HOME;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mafia-nightly-"));
  paths = { stateDir: join(dir, "state"), runsDir: join(dir, "runs") };
  process.env.OMEGA_HOME = join(dir, "omega-home");
});
afterEach(() => {
  if (savedHome === undefined) delete process.env.OMEGA_HOME;
  else process.env.OMEGA_HOME = savedHome;
  rmSync(dir, { recursive: true, force: true });
});

const item = (id: string): WorkItem => ({ id, repo: `https://github.com/o/${id}`, commit: `c-${id}`, python: "3.12", source: "benchmark" });

function listQueue(ids: string[]) {
  const items = ids.map(item);
  return {
    nextItem: () => items.shift() ?? null,
    get taken() {
      return ids.length - items.length;
    },
  };
}

/** A case runner whose cases finish when the test says so, tracking how many run at once. */
function controlledRunner(open: { id: string; caseId: string; live: boolean }[] = []) {
  let running = 0;
  let maxRunning = 0;
  const started: string[] = [];
  const resumed: string[] = [];
  const finishers = new Map<string, () => void>();
  const run = (caseId: string, runId: string) =>
    new Promise<CaseOutcome>((resolve) => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      finishers.set(caseId, () => {
        running--;
        resolve({ runId, status: "succeeded", state: { input: { caseId } as CaseSpec, verdict: "proven", decisions: [] } });
      });
    });
  const runner: CaseRunner = {
    async openRuns() {
      return open.map((r) => ({ ...r, workflowId: "mafia-case", night: NIGHT, status: "waiting", startedAt: "" }));
    },
    start(spec) {
      started.push(spec.caseId);
      return run(spec.caseId, `run-${spec.caseId}`);
    },
    resume(runId) {
      const caseId = open.find((r) => r.id === runId)?.caseId as string;
      resumed.push(runId);
      return run(caseId, `${runId}-resumed`);
    },
  };
  const finish = async (caseId: string) => {
    for (let i = 0; i < 50 && !finishers.has(caseId); i++) await new Promise((r) => setTimeout(r, 1));
    const done = finishers.get(caseId);
    if (!done) throw new Error(`${caseId} never started`);
    finishers.delete(caseId);
    done();
  };
  return {
    runner,
    started,
    resumed,
    finish,
    get maxRunning() {
      return maxRunning;
    },
    get running() {
      return running;
    },
  };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

function base(overrides: Partial<Parameters<typeof runNightly>[0]> = {}): Parameters<typeof runNightly>[0] {
  return {
    night: NIGHT,
    ...paths,
    queue: listQueue([]),
    runner: controlledRunner().runner,
    deadline: Date.now() + 60 * 60_000,
    freeDiskBytes: () => 100 * GB,
    budgetExhausted: () => false,
    cleanup: async () => {},
    ...overrides,
  };
}

describe("runNightly subdir", () => {
  it("hands a queue item's subdir to the case", async () => {
    const specs: CaseSpec[] = [];
    const runner: CaseRunner = {
      openRuns: async () => [],
      start: async (spec) => (specs.push(spec), { runId: "r", status: "succeeded", state: { input: spec, verdict: "no victims", decisions: [] } }),
      resume: async () => {
        throw new Error("no resume");
      },
    };
    const queue = new WorkQueue({ benchmark: [{ id: "beam", repo: "https://github.com/apache/beam", commit: "faae168", subdir: "sdks/python" }] }, join(paths.stateDir, "q.jsonl"));
    await runNightly(base({ queue, runner }));
    expect(specs[0]).toMatchObject({ caseId: "beam", subdir: "sdks/python" });
  });
});

describe("runNightly", () => {
  it("never runs more than 2 cases at once and pulls the next item as a slot frees", async () => {
    expect(CASE_CONCURRENCY).toBe(2);
    const c = controlledRunner();
    const night = runNightly(base({ queue: listQueue(["a", "b", "c", "d", "e"]), runner: c.runner }));

    await tick();
    expect(c.started).toEqual(["a", "b"]);
    await c.finish("b");
    await tick();
    expect(c.started).toEqual(["a", "b", "c"]);
    for (const id of ["a", "c", "d", "e"]) await c.finish(id);
    const result = await night;

    expect(c.maxRunning).toBe(2);
    expect(c.started).toEqual(["a", "b", "c", "d", "e"]);
    expect(result.stopReason).toBe("queue empty");
    expect(result.finished.map((f) => f.caseId).sort((a, b) => a.localeCompare(b))).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("starts no new case after the window ends, finishes the open ones, then stops", async () => {
    let now = 1_000;
    const c = controlledRunner();
    const queue = listQueue(["a", "b", "c", "d"]);
    const night = runNightly(base({ queue, runner: c.runner, deadline: 2_000, now: () => now }));

    await tick();
    expect(c.started).toEqual(["a", "b"]);
    now = 2_000;
    await c.finish("a");
    await tick();
    expect(c.started).toEqual(["a", "b"]);
    await c.finish("b");
    const result = await night;

    expect(result.stopReason).toBe("window ended");
    expect(result.finished.map((f) => f.caseId)).toEqual(["a", "b"]);
    expect(queue.taken).toBe(2);
    const log = readRunsLog(paths.runsDir, NIGHT);
    expect(log.at(-1)).toMatchObject({ event: "night-finished", stopReason: "window ended", started: 2, finished: 2 });
  });

  it("keeps running queued cases once the night budget is spent, and logs it once", async () => {
    let spent = false;
    const c = controlledRunner();
    const night = runNightly(base({ queue: listQueue(["a", "b", "c", "d"]), runner: c.runner, budgetExhausted: () => spent }));
    await tick();
    spent = true;
    for (const id of ["a", "b", "c", "d"]) await c.finish(id);
    const result = await night;
    expect(c.started).toEqual(["a", "b", "c", "d"]);
    expect(result.stopReason).toBe("queue empty");
    const spentLines = readRunsLog(paths.runsDir, NIGHT).filter((line) => line.event === "budget-spent");
    expect(spentLines).toHaveLength(1);
  });

  it("pauses on low disk: records it, does not take the item, and starts nothing", async () => {
    const c = controlledRunner();
    const queue = listQueue(["a", "b"]);
    const result = await runNightly(base({ queue, runner: c.runner, freeDiskBytes: () => MIN_FREE_DISK_BYTES - 1 }));

    expect(MIN_FREE_DISK_BYTES).toBe(5 * GB);
    expect(c.started).toEqual([]);
    expect(queue.taken).toBe(0);
    expect(result.stopReason).toBe("paused: low disk");
    const paused = readRunsLog(paths.runsDir, NIGHT).filter((line) => line.event === "paused");
    expect(paused).toHaveLength(1);
    expect(paused[0]).toMatchObject({ reason: "paused: low disk", freeBytes: MIN_FREE_DISK_BYTES - 1 });
  });

  it("waits for a running case to free disk before starting another", async () => {
    let free = 100 * GB;
    const c = controlledRunner();
    const night = runNightly(
      base({
        queue: listQueue(["a", "b", "c"]),
        runner: c.runner,
        freeDiskBytes: () => free,
        cleanup: async () => {
          free = 100 * GB;
        },
      }),
    );
    await tick();
    expect(c.started).toEqual(["a", "b"]);
    free = 1 * GB;
    await c.finish("a"); // its cleanup frees the disk again
    await tick();
    expect(c.started).toEqual(["a", "b", "c"]);
    await c.finish("b");
    await c.finish("c");
    expect((await night).stopReason).toBe("queue empty");
  });

  it("cleans each case's worktree and containers when it reaches a verdict", async () => {
    const cleaned: string[] = [];
    const c = controlledRunner();
    const night = runNightly(
      base({
        queue: listQueue(["a", "b"]),
        runner: c.runner,
        cleanup: async (spec) => {
          cleaned.push(spec.caseId);
        },
      }),
    );
    await c.finish("b");
    await c.finish("a");
    await night;
    expect(cleaned).toEqual(["b", "a"]);
  });

  it("keeps a failed case's worktree for a resume, and the night goes on after a case throws", async () => {
    const cleaned: string[] = [];
    const runner: CaseRunner = {
      openRuns: async () => [],
      resume: async () => {
        throw new Error("unused");
      },
      async start(spec) {
        if (spec.caseId === "boom") throw new Error("docker went away");
        return { runId: "r", status: "failed", state: { input: spec, decisions: [] } };
      },
    };
    const result = await runNightly(
      base({
        queue: listQueue(["boom", "flaky"]),
        runner,
        cleanup: async (spec) => {
          cleaned.push(spec.caseId);
        },
      }),
    );
    expect(cleaned).toEqual([]);
    expect(result.finished).toEqual([
      { caseId: "boom", status: "error", error: "docker went away" },
      { caseId: "flaky", runId: "r", status: "failed" },
    ]);
  });

  it("resumes runs a crash left open before pulling new work, within the 2-case limit", async () => {
    const c = controlledRunner([
      { id: "old-1", caseId: "x", live: false },
      { id: "old-2", caseId: "y", live: true },
      { id: "old-3", caseId: "z", live: false },
    ]);
    const night = runNightly(base({ queue: listQueue(["a"]), runner: c.runner }));
    await tick();
    expect(c.resumed).toEqual(["old-1", "old-3"]);
    expect(c.started).toEqual([]);
    await c.finish("x");
    await tick();
    expect(c.started).toEqual(["a"]);
    await c.finish("z");
    await c.finish("a");
    const result = await night;
    expect(result.resumed).toEqual(["old-1", "old-3"]);
    expect(c.maxRunning).toBe(2);
  });

  it("runs real case workflows two at a time on one Night without repeating an experiment", async () => {
    const { sandbox } = fakeOdrepo({ delayMs: 2 });
    const night = new Night(paths, { sandbox, model: { env: {} }, tirionSignedIn: async () => undefined });
    const result = await runNightly(base({ queue: listQueue(["a", "b", "c"]), runner: night }));

    expect(result.finished.map((f) => [f.caseId, f.status, f.verdict]).sort((a, b) => a.join().localeCompare(b.join()))).toEqual([
      ["a", "succeeded", "proven"],
      ["b", "succeeded", "proven"],
      ["c", "succeeded", "proven"],
    ]);
    expect(night.store.counters().repeated).toBe(0);
    expect(await night.openRuns()).toEqual([]);
  });
});

describe("cleanupCase", () => {
  it("removes the case's containers, repair and patched worktrees and workdir, and nothing of other cases", async () => {
    const root = join(dir, "work");
    const spec: CaseSpec = { caseId: "mdutils", repo: "https://github.com/didix21/mdutils", commit: "2ef859e", python: "3.12", mode: "full", night: NIGHT };
    const workdir = join(root, workdirName(spec.repo, spec.commit, spec.python));
    const keep = [join(root, "worktrees", "mdutils-control-1"), join(root, "worktrees", "patched", "mdutils-control-0123456789ab")];
    const gone = [workdir, join(root, "worktrees", "mdutils-1"), join(root, "worktrees", "mdutils-2"), join(root, "worktrees", "patched", "mdutils-0123456789ab")];
    for (const path of [...keep, ...gone]) mkdirSync(path, { recursive: true });
    writeFileSync(join(root, "worktrees", "patched", "mdutils-0123456789ab.ok"), "x");
    const containers: string[] = [];

    await cleanupCase(spec, root, async (w) => {
      containers.push(w);
    });

    expect(containers).toEqual([workdir]);
    for (const path of gone) expect(existsSync(path)).toBe(false);
    expect(existsSync(join(root, "worktrees", "patched", "mdutils-0123456789ab.ok"))).toBe(false);
    for (const path of keep) expect(existsSync(path)).toBe(true);
  });
});

describe("openWindow", () => {
  it("opens a window of --hours and keeps it across a restart, even past midnight", () => {
    const start = Date.parse("2026-12-20T22:00:00+05:30");
    const first = openWindow(paths.stateDir, 6.5, start);
    expect(first).toMatchObject({ resumed: false, deadline: start + 6.5 * 3600_000 });
    expect(first.night).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const again = openWindow(paths.stateDir, 6.5, start + 3 * 3600_000);
    expect(again).toEqual({ ...first, resumed: true });
    expect(JSON.parse(readFileSync(join(paths.stateDir, "window.json"), "utf8"))).toMatchObject({ deadline: first.deadline });
  });

  it("opens a new window once the old one has ended", () => {
    const start = Date.parse("2026-12-20T22:00:00Z");
    openWindow(paths.stateDir, 1, start);
    const next = openWindow(paths.stateDir, 2, start + 25 * 3600_000);
    expect(next).toMatchObject({ resumed: false, deadline: start + 27 * 3600_000 });
  });

  it("refuses a non-positive window", () => {
    expect(() => openWindow(paths.stateDir, 0, 0)).toThrow(/--hours/);
  });
});
