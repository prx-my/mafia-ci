import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Investigation } from "../../src/detective/investigate.js";
import { shuffledOrder } from "../../src/judge/verify.js";
import { ExperimentStore, experimentKey, type ExperimentResult, type Outcome } from "../../src/store/experiments.js";
import { NightBudget } from "../../src/workflow/budget.js";
import {
  ALONE_CHECKS_MAX,
  DISCOVERY_SEEDS,
  STEP,
  STEP_IDS,
  STEP_TIMEOUT_MS,
  allowedPathsFor,
  alwaysFailing,
  caseVerdict,
  discoverStep,
  discoveryOrder,
  envHashOf,
  findSuspects,
  gitWorktrees,
  investigateStep,
  writeCaseRecord,
  type CaseState,
  type SandboxDeps,
  type StepContext,
} from "../../src/workflow/steps.js";
import { LEAK, ODREPO_SUITE, OK, PARAM, VICTIM } from "./fake-sandbox.js";

describe("step ids", () => {
  it("are the stable constants of the plan, each with a timeout", () => {
    expect(STEP_IDS).toEqual(["prepare", "discover", "investigate", "doctor", "judge", "record"]);
    expect(STEP.investigate).toBe("investigate");
    for (const id of STEP_IDS) expect(STEP_TIMEOUT_MS[id]).toBeGreaterThan(0);
  });
});

describe("discovery orders", () => {
  it("are S = 8 seeded shuffles that never change between runs", () => {
    expect(DISCOVERY_SEEDS).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const first = DISCOVERY_SEEDS.map((seed) => discoveryOrder(ODREPO_SUITE, seed));
    const again = DISCOVERY_SEEDS.map((seed) => discoveryOrder(ODREPO_SUITE, seed));
    expect(again).toEqual(first);
    for (const order of first) expect([...order].sort((a, b) => a.localeCompare(b))).toEqual([...ODREPO_SUITE].sort((a, b) => a.localeCompare(b)));
  });

  it("mix small seeds well enough to put odrepo's culprit both before and after the victim", () => {
    const leakFirst = DISCOVERY_SEEDS.map((seed) => {
      const order = discoveryOrder(ODREPO_SUITE, seed);
      return order.indexOf(LEAK) < order.indexOf(VICTIM);
    });
    expect(leakFirst).toContain(true);
    expect(leakFirst).toContain(false);
    expect(new Set(DISCOVERY_SEEDS.map((seed) => discoveryOrder(ODREPO_SUITE, seed).join())).size).toBeGreaterThan(4);
  });

  it("use the same hashed-seed shuffle as the Judge's fresh orders", () => {
    for (const seed of DISCOVERY_SEEDS) expect(discoveryOrder(ODREPO_SUITE, seed)).toEqual(shuffledOrder(ODREPO_SUITE, seed));
  });
});

describe("findSuspects", () => {
  const passed = "passed" as const;
  const failed = "failed" as const;

  it("flags a test that passes in one order and fails in another, with its failing order up to the victim", () => {
    const runs = [
      { order: [VICTIM, LEAK, OK], outcomes: { [VICTIM]: passed, [LEAK]: passed, [OK]: passed } },
      { order: [LEAK, VICTIM, OK], outcomes: { [LEAK]: passed, [VICTIM]: failed, [OK]: passed } },
    ];
    expect(findSuspects(runs)).toEqual({ suspects: [VICTIM], failingOrders: { [VICTIM]: [LEAK, VICTIM] } });
  });

  it("ignores tests that fail in every order or pass in every order", () => {
    const runs = [
      { order: [OK, PARAM], outcomes: { [OK]: passed, [PARAM]: failed } },
      { order: [PARAM, OK], outcomes: { [OK]: passed, [PARAM]: "error" as const } },
    ];
    expect(findSuspects(runs)).toEqual({ suspects: [], failingOrders: {} });
  });

  it("keeps the failing order with the longest prefix, so accomplices can be found", () => {
    const runs = [
      { order: [LEAK, VICTIM, OK, PARAM], outcomes: { [LEAK]: passed, [VICTIM]: failed, [OK]: passed, [PARAM]: passed } },
      { order: [OK, PARAM, LEAK, VICTIM], outcomes: { [LEAK]: passed, [VICTIM]: failed, [OK]: passed, [PARAM]: passed } },
      { order: [VICTIM, OK, PARAM, LEAK], outcomes: { [LEAK]: passed, [VICTIM]: passed, [OK]: passed, [PARAM]: passed } },
    ];
    expect(findSuspects(runs).failingOrders[VICTIM]).toEqual([OK, PARAM, LEAK, VICTIM]);
  });
});

describe("alwaysFailing", () => {
  it("lists tests that failed in every order they ran in, in default suite order, with their longest failing order", () => {
    const runs = [
      { order: [PARAM, OK, VICTIM, LEAK], outcomes: { [PARAM]: "failed" as const, [OK]: "error" as const, [VICTIM]: "failed" as const, [LEAK]: "passed" as const } },
      { order: [VICTIM, OK, PARAM, LEAK], outcomes: { [PARAM]: "error" as const, [OK]: "failed" as const, [VICTIM]: "passed" as const, [LEAK]: "skipped" as const } },
    ];
    expect(alwaysFailing(runs, ODREPO_SUITE)).toEqual([
      { test: OK, failingOrder: [PARAM, OK] },
      { test: PARAM, failingOrder: [VICTIM, OK, PARAM] },
    ]);
  });
});

/** A suite where STUCK fails whenever another test is in the run and passes alone; BROKEN always fails. */
const STUCK = "test_e.py::test_stuck";
const BROKEN = "test_f.py::test_broken";

function stubborn(suite: string[]) {
  const runs: string[][] = [];
  const sandbox: SandboxDeps = {
    async prepareRepo() {
      throw new Error("not used");
    },
    async listTests() {
      return { tests: suite };
    },
    async runOrder(_workdir, _image, order): Promise<ExperimentResult> {
      runs.push(order);
      const outcomes: Record<string, Outcome> = {};
      order.forEach((test, i) => {
        let failed: boolean;
        if (test === BROKEN) failed = true;
        else if (test === VICTIM) failed = order.slice(0, i).includes(LEAK);
        else if (test.startsWith("test_e.py")) failed = order.length > 1;
        else failed = false;
        outcomes[test] = failed ? "failed" : "passed";
      });
      return { outcomes, durationMs: 1, logPath: `/fake/log-${runs.length}.txt` };
    },
  };
  return { sandbox, runs };
}

describe("discoverStep: tests that fail in every order", () => {
  const root = mkdtempSync(join(tmpdir(), "mafia-discover-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  let n = 0;

  const setup = (suite: string[]) => {
    const dir = join(root, String(++n));
    const stateDir = join(dir, "state");
    mkdirSync(stateDir, { recursive: true });
    const fake = stubborn(suite);
    const ctx = (sandbox: SandboxDeps = fake.sandbox) =>
      ({
        stateDir,
        runsDir: join(dir, "runs"),
        store: new ExperimentStore(join(stateDir, "experiments.jsonl")),
        budget: new NightBudget(join(stateDir, "spend.jsonl"), "2026-12-20"),
        sandbox,
        model: { env: {} },
      }) as unknown as StepContext;
    const state: CaseState = {
      input: { caseId: "stubborn", repo: "file:///fixtures/stubborn", commit: "abc123", python: "3.12", mode: "investigate", night: "2026-12-20" },
      prepared: { workdir: "/fake/stubborn", image: "mafia-py:3.12", envHash: "env", suite },
      decisions: [],
    };
    return { fake, ctx, state };
  };
  const longestFailingOrder = (suite: string[], test: string) => {
    let longest: string[] = [];
    for (const seed of DISCOVERY_SEEDS) {
      const order = discoveryOrder(suite, seed);
      const at = order.indexOf(test);
      if (at + 1 > longest.length) longest = order.slice(0, at + 1);
    }
    return longest;
  };

  it("promotes a test that passes alone, with its longest failing order, and leaves out one that fails alone", async () => {
    const suite = [...ODREPO_SUITE, STUCK, BROKEN];
    const { fake, ctx, state } = setup(suite);

    const next = await discoverStep(state, ctx());

    expect(next.verdict).toBeUndefined();
    expect(next.discovery?.suspects).toEqual([VICTIM, STUCK]);
    expect(next.discovery?.failingOrders[STUCK]).toEqual(longestFailingOrder(suite, STUCK));
    expect(next.discovery?.aloneChecks).toEqual({ alwaysFailing: 2, checked: 2, promoted: [STUCK], failedAlone: [BROKEN], unchecked: 0 });
    expect(fake.runs.filter((order) => order.length === 1)).toEqual([[STUCK], [BROKEN]]);
  });

  it("checks at most ALONE_CHECKS_MAX tests alone, in default suite order, and counts the rest as unchecked", async () => {
    const suite = Array.from({ length: ALONE_CHECKS_MAX + 5 }, (_, i) => `test_e.py::test_stuck_${String(i).padStart(2, "0")}`);
    const { fake, ctx, state } = setup(suite);

    const next = await discoverStep(state, ctx());

    expect(ALONE_CHECKS_MAX).toBe(25);
    expect(next.verdict).toBeUndefined();
    expect(next.discovery?.aloneChecks).toEqual({
      alwaysFailing: 30,
      checked: 25,
      promoted: suite.slice(0, 25),
      failedAlone: [],
      unchecked: 5,
    });
    expect(next.discovery?.suspects).toEqual(suite.slice(0, 25));
    expect(fake.runs.filter((order) => order.length === 1)).toEqual(suite.slice(0, 25).map((test) => [test]));
  });

  it("ends with no victims when every always-failing test fails alone too", async () => {
    const { ctx, state } = setup([OK, BROKEN]);

    const next = await discoverStep(state, ctx());

    expect(next.verdict).toBe("no victims");
    expect(next.discovery?.aloneChecks).toEqual({ alwaysFailing: 1, checked: 1, promoted: [], failedAlone: [BROKEN], unchecked: 0 });
  });

  it("serves the alone runs from the record after a restart (none repeated)", async () => {
    const suite = [...ODREPO_SUITE, STUCK, BROKEN];
    const { ctx, state } = setup(suite);
    const first = await discoverStep(state, ctx());

    const again = stubborn(suite);
    const restarted = ctx(again.sandbox);
    const second = await discoverStep(state, restarted);

    expect(again.runs).toHaveLength(0);
    expect(restarted.store.counters().repeated).toBe(0);
    expect(second.discovery).toEqual(first.discovery);
  });

  it("lets the Detective serve its first alibi replicate from discovery's alone run (same key)", async () => {
    const suite = [...ODREPO_SUITE, STUCK, BROKEN];
    const { fake, ctx, state } = setup(suite);
    const c = ctx();
    const discovered = await discoverStep(state, c);
    const aloneKey = experimentKey({ repo: state.input.repo, commit: state.input.commit, patchHash: "none", order: [STUCK], envHash: "env", replicate: 0 });
    expect(c.store.get(aloneKey)?.outcomes[STUCK]).toBe("passed");
    const before = fake.runs.length;

    const investigated = await investigateStep(discovered, c);

    const stuck = investigated.investigations?.find((inv) => inv.victim === STUCK);
    expect(stuck?.evidence[0]).toMatchObject({ label: "alone", order: [STUCK], result: "0/5 failed" });
    // Replicates 1..4 ran; replicate 0 was served from discovery's record.
    expect(fake.runs.slice(before).filter((order) => order.length === 1 && order[0] === STUCK)).toHaveLength(4);
    expect(c.store.counters().repeated).toBe(0);
    expect(writeCaseRecord(c, investigated).aloneChecks).toEqual(discovered.discovery?.aloneChecks);
  });
});

describe("envHashOf", () => {
  it("is stable and depends on the image and python version", () => {
    expect(envHashOf("mafia-py:3.12", "3.12")).toBe(envHashOf("mafia-py:3.12", "3.12"));
    expect(envHashOf("mafia-py:3.12", "3.12")).not.toBe(envHashOf("mafia-py:3.11", "3.11"));
  });

  it("depends on the subdirectory pytest runs from, and is unchanged without one", () => {
    expect(envHashOf("mafia-py:3.12", "3.12", undefined)).toBe(envHashOf("mafia-py:3.12", "3.12"));
    expect(envHashOf("mafia-py:3.12", "3.12", "sdks/python")).not.toBe(envHashOf("mafia-py:3.12", "3.12"));
  });
});

describe("caseVerdict", () => {
  const inv = (verdict: Investigation["verdict"]): Investigation => ({
    verdict,
    culprits: verdict === "proven" ? [LEAK] : [],
    accomplices: [],
    evidence: [],
    experiments: 1,
  });

  it("is proven when any suspect is proven, and names that suspect", () => {
    expect(caseVerdict([inv("inconclusive:not-OD"), inv("proven")])).toEqual({ verdict: "proven", primary: 1 });
  });

  it("is brittle only when every suspect is brittle", () => {
    expect(caseVerdict([inv("brittle"), inv("brittle")])).toEqual({ verdict: "brittle" });
    expect(caseVerdict([inv("brittle"), inv("inconclusive:no-repro")])).toEqual({ verdict: "inconclusive:no-repro" });
  });

  it("is inconclusive when nothing was investigated", () => {
    expect(caseVerdict([])).toEqual({ verdict: "inconclusive:no-repro" });
  });
});

describe("allowedPathsFor", () => {
  it("allows the test files of the victim, culprits and accomplices, once each", () => {
    expect(allowedPathsFor("tests/a.py::T::test_v", ["tests/b.py::test_c"], ["tests/b.py::test_d"])).toEqual([
      "tests/b.py",
      "tests/a.py",
    ]);
  });
});

describe("gitWorktrees", () => {
  const root = mkdtempSync(join(tmpdir(), "mafia-worktrees-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=m", "-c", "user.email=m@example.invalid", "-c", "commit.gpgsign=false", ...args], {
      cwd,
      encoding: "utf8",
    });

  it("makes a repair worktree and a patched copy that keeps the venv", async () => {
    const workdir = join(root, "repo");
    mkdirSync(join(workdir, ".venv", "bin"), { recursive: true });
    writeFileSync(join(workdir, ".venv", "bin", "python"), "venv");
    writeFileSync(join(workdir, "test_a.py"), "x = 1\n");
    git(workdir, "init", "-q");
    writeFileSync(join(workdir, ".git", "info", "exclude"), ".venv/\n");
    git(workdir, "add", "-A");
    git(workdir, "commit", "-q", "-m", "init");

    const wt = gitWorktrees(join(root, "wt"));
    const worktree = await wt.repairWorktree(workdir, "case1", 1);
    expect(readFileSync(join(worktree, "test_a.py"), "utf8")).toBe("x = 1\n");
    expect(await wt.repairWorktree(workdir, "case1", 1)).toBe(worktree);

    writeFileSync(join(worktree, "test_a.py"), "x = 2\n");
    const patchPath = join(root, "fix.diff");
    writeFileSync(patchPath, git(worktree, "diff"));
    const patched = await wt.patchedWorkdir(workdir, "case1", patchPath, "abcdef0123456789");
    expect(readFileSync(join(patched, "test_a.py"), "utf8")).toBe("x = 2\n");
    expect(readFileSync(join(patched, ".venv", "bin", "python"), "utf8")).toBe("venv");
    expect(readFileSync(join(workdir, "test_a.py"), "utf8")).toBe("x = 1\n");
    expect(await wt.patchedWorkdir(workdir, "case1", patchPath, "abcdef0123456789")).toBe(patched);
    expect(existsSync(join(patched, ".git"))).toBe(true);
  });
});
