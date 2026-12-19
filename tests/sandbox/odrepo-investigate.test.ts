// Needs Docker (colima on the Mac). Task 5's integration test: the Detective's deterministic
// core against the real odrepo fixture, through runOrder + runOrServe.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { investigate } from "../../src/detective/investigate.js";
import { prepareRepo, runOrder } from "../../src/sandbox/runner.js";
import { ExperimentStore, runOrServe } from "../../src/store/experiments.js";
import { envHashOf } from "../../src/workflow/steps.js";

const LEAK = "test_a.py::test_leak";
const VICTIM = "test_b.py::test_victim";
const OK = "test_c.py::test_ok";
const PARAM = "test_d.py::test_param[a b-1]";

let root: string;
let source: string;
let commit: string;
const savedWorkRoot = process.env.MAFIA_WORK_ROOT;

beforeAll(() => {
  mkdirSync(join(homedir(), ".mafia-ci"), { recursive: true });
  root = mkdtempSync(join(homedir(), ".mafia-ci", "test-"));
  process.env.MAFIA_WORK_ROOT = join(root, "work");
  source = join(root, "odrepo");
  cpSync(join(import.meta.dirname, "..", "fixtures", "odrepo"), source, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=mafia", "-c", "user.email=mafia@example.invalid", "-c", "commit.gpgsign=false", ...args], {
      cwd: source,
      encoding: "utf8",
    }).trim();
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "odrepo");
  commit = git("rev-parse", "HEAD");
});

afterAll(() => {
  if (savedWorkRoot === undefined) delete process.env.MAFIA_WORK_ROOT;
  else process.env.MAFIA_WORK_ROOT = savedWorkRoot;
  if (root) rmSync(root, { recursive: true, force: true });
});

describe("investigate on odrepo (runOrder + runOrServe)", () => {
  it("proves test_a.py::test_leak, and a second investigation is served from the store", async () => {
    const prepared = await prepareRepo(source, commit, "3.12");
    expect(prepared.reason).toBeUndefined();
    const store = new ExperimentStore(join(root, "experiments.jsonl"));
    let ran = 0;
    const exec = (order: string[], replicate: number) =>
      runOrServe(
        store,
        { repo: source, commit, patchHash: "none", order, envHash: envHashOf(prepared.image, "3.12"), replicate },
        (spec) => {
          ran++;
          return runOrder(prepared.workdir, prepared.image, spec.order);
        },
      );

    const result = await investigate(VICTIM, [OK, LEAK, PARAM, VICTIM], exec);

    expect(result.verdict).toBe("proven");
    expect(result.culprits).toEqual([LEAK]);
    expect(result.accomplices).toEqual([]);
    expect(result.evidence.find((row) => row.label === "alone")?.result).toBe("0/5 failed");
    expect(ran).toBe(result.experiments);

    const again = await investigate(VICTIM, [OK, LEAK, PARAM, VICTIM], exec);
    expect(again).toEqual(result);
    expect(ran).toBe(result.experiments);
    expect(store.counters()).toEqual({ completed: result.experiments, repeated: 0 });
  }, 900_000);
});
