import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Investigation } from "../../src/detective/investigate.js";
import { shuffledOrder } from "../../src/judge/verify.js";
import {
  DISCOVERY_SEEDS,
  STEP,
  STEP_IDS,
  STEP_TIMEOUT_MS,
  allowedPathsFor,
  caseVerdict,
  discoveryOrder,
  envHashOf,
  findSuspects,
  gitWorktrees,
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
