import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GhRun, GitRun } from "../../src/judge/github.js";
import type { SonarDeps } from "../../src/judge/sonar.js";
import {
  K_FRESH_ORDERS,
  freshSeeds,
  judgeCase,
  seededShuffle,
  shuffledOrder,
  verifyRepair,
  type JudgeCase,
  type JudgeDeps,
} from "../../src/judge/verify.js";
import { EffectJournal } from "../../src/store/effects.js";
import { ExperimentStore, type ExperimentResult, type ExperimentSpec, type Outcome } from "../../src/store/experiments.js";
import type { TirionResult } from "../../src/tirion/worker.js";

const CULPRIT = "tests/test_files.py::TestFile::test_create";
const VICTIM = "tests/test_header.py::test_new_header[a b-1]";
const OTHER = "tests/test_other.py::test_other";
const BROKEN = "tests/test_net.py::test_broken";
const SUITE = [CULPRIT, VICTIM, OTHER, BROKEN];

const CLEAN_DIFF = `diff --git a/tests/test_files.py b/tests/test_files.py
--- a/tests/test_files.py
+++ b/tests/test_files.py
@@ -1,3 +1,5 @@
 def test_create(tmp_path):
+    old = os.getcwd()
     os.chdir(tmp_path)
     assert create()
+    os.chdir(old)
`;

const SKIP_DIFF = `diff --git a/tests/test_header.py b/tests/test_header.py
--- a/tests/test_header.py
+++ b/tests/test_header.py
@@ -1,2 +1,3 @@
+@pytest.mark.skip
 def test_new_header():
     assert header()
`;

let dir: string;
let store: ExperimentStore;
let journal: EffectJournal;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "judge-verify-"));
  store = new ExperimentStore(join(dir, "experiments.jsonl"));
  journal = new EffectJournal(join(dir, "effects.jsonl"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function writePatch(name: string, diff: string): { path: string; hash: string } {
  const path = join(dir, name);
  writeFileSync(path, diff);
  return { path, hash: createHash("sha256").update(diff).digest("hex") };
}

/**
 * A fake pytest: BROKEN always fails; before the patch the victim fails when
 * the culprit ran earlier; `breaks` lists tests a patch newly breaks.
 */
function fakeRun(breaks: Record<string, string[]> = {}) {
  const specs: ExperimentSpec[] = [];
  const run = async (spec: ExperimentSpec): Promise<ExperimentResult> => {
    specs.push(spec);
    const outcomes: Record<string, Outcome> = {};
    spec.order.forEach((test, i) => {
      let fail = test === BROKEN;
      if (test === VICTIM && spec.patchHash === "none" && spec.order.slice(0, i).includes(CULPRIT)) fail = true;
      if ((breaks[spec.patchHash] ?? []).includes(test)) fail = true;
      outcomes[test] = fail ? "failed" : "passed";
    });
    return { outcomes, durationMs: 1, logPath: "/dev/null" };
  };
  return { run, specs };
}

function theCase(): JudgeCase {
  return {
    caseId: "mdutils",
    repo: "https://github.com/didix21/mdutils",
    commit: "2ef859e",
    envHash: "env1",
    victim: VICTIM,
    culprits: [CULPRIT],
    accomplices: [],
    suite: SUITE,
    discoverySeeds: [1, 2, 3, 4, 5, 6, 7, 8],
    allowedPaths: ["tests/test_files.py"],
  };
}

function fakeGh() {
  const calls: string[][] = [];
  let next = 41;
  const gh: GhRun = async (args) => {
    calls.push(args);
    if (args[1] === "list") return "[]";
    next += 1;
    return `https://github.com/prx-my/mdutils-mafia/pull/${next}\n`;
  };
  return { gh, calls };
}

const git: GitRun = async (args) => (args[0] === "commit-tree" ? "c1\n" : args[0] === "write-tree" ? "t1\n" : "");

function fakeSonar(status: string): SonarDeps {
  return {
    now: () => 0,
    sleep: async () => undefined,
    fetch: (async () => new Response(JSON.stringify({ projectStatus: { status } }))) as unknown as typeof fetch,
  };
}

function deps(run: JudgeDeps["run"], extra: Partial<JudgeDeps> = {}): JudgeDeps {
  return { store, run, journal, repoDir: dir, ...extra };
}

function tirion(patch: { path: string; hash: string }): TirionResult {
  return { outcome: "succeeded", patchPath: patch.path, patchHash: patch.hash, reused: false };
}

describe("seeds and shuffles", () => {
  it("shuffles deterministically per seed and keeps every test", () => {
    expect(seededShuffle(SUITE, 9)).toEqual(seededShuffle(SUITE, 9));
    expect([...seededShuffle(SUITE, 9)].sort((a, b) => a.localeCompare(b))).toEqual([...SUITE].sort((a, b) => a.localeCompare(b)));
  });

  it("picks K fresh seeds never used in discovery", () => {
    const seeds = freshSeeds([1, 5, 3], K_FRESH_ORDERS);
    expect(K_FRESH_ORDERS).toBe(10);
    expect(seeds).toHaveLength(10);
    expect(seeds.some((s) => [1, 3, 5].includes(s))).toBe(false);
  });

  it("hashes the seed before shuffling, so consecutive seeds give varied orders", () => {
    const seeds = freshSeeds([1, 2, 3, 4, 5, 6, 7, 8], K_FRESH_ORDERS);
    const orders = seeds.map((seed) => shuffledOrder(SUITE, seed));
    expect(shuffledOrder(SUITE, 9)).toEqual(shuffledOrder(SUITE, 9));
    expect([...shuffledOrder(SUITE, 9)].sort((a, b) => a.localeCompare(b))).toEqual([...SUITE].sort((a, b) => a.localeCompare(b)));
    expect(new Set(orders.map((order) => order.join())).size).toBeGreaterThan(6);
  });
});

describe("verifyRepair", () => {
  it("passes a clean repair through spec §7.3 steps 1–6 with the patch hash in every patched key", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const f = fakeRun();
    const result = await verifyRepair({ ...theCase(), patchPath: patch.path }, patch.hash, deps(f.run));
    expect(result.checks.map((c) => [c.name, c.pass])).toEqual([
      ["integrity", true],
      ["repro-before", true],
      ["baseline", true],
      ["repro-after", true],
      ["alone", true],
      ["reverse", true],
      ["full-suite", true],
      ["fresh-orders", true],
    ]);
    expect(result.pass).toBe(true);
    const patched = f.specs.filter((s) => s.patchHash !== "none");
    expect(patched.length).toBeGreaterThan(0);
    expect(patched.every((s) => s.patchHash === patch.hash)).toBe(true);
    const fresh = patched.filter((s) => s.order.length === SUITE.length && s.order.join() !== SUITE.join());
    expect(fresh.length).toBeLessThanOrEqual(K_FRESH_ORDERS);
    // The K fresh orders are the hashed-seed shuffles of seeds never used in discovery.
    const expected = freshSeeds(theCase().discoverySeeds, K_FRESH_ORDERS).map((seed) => shuffledOrder(SUITE, seed).join());
    const ran = new Set(patched.map((s) => s.order.join()));
    expect(expected.filter((order) => !ran.has(order))).toEqual([]);
    // BROKEN fails alone too, so it is pre-existing, not ours.
    expect(result.checks.find((c) => c.name === "baseline")?.detail).toContain(`pre-existing, not ours: ${BROKEN}`);
  });

  it("is served from the store on a re-run: zero new experiments", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    await verifyRepair({ ...theCase(), patchPath: patch.path }, patch.hash, deps(fakeRun().run));
    const again = fakeRun();
    const reloaded = new ExperimentStore(join(dir, "experiments.jsonl"));
    const result = await verifyRepair({ ...theCase(), patchPath: patch.path }, patch.hash, deps(again.run, { store: reloaded }));
    expect(result.pass).toBe(true);
    expect(again.specs).toHaveLength(0);
    expect(reloaded.counters().repeated).toBe(0);
  });

  it("rejects a patch whose file does not match its hash", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const f = fakeRun();
    await expect(verifyRepair({ ...theCase(), patchPath: patch.path }, "0".repeat(64), deps(f.run))).rejects.toThrow(/hash/);
    expect(f.specs).toHaveLength(0);
  });

  it("rejects when the order-dependent failure is still there after the patch", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const f = fakeRun({ [patch.hash]: [VICTIM] });
    const result = await verifyRepair({ ...theCase(), patchPath: patch.path }, patch.hash, deps(f.run));
    expect(result.pass).toBe(false);
    expect(result.checks.at(-1)).toMatchObject({ name: "repro-after", pass: false });
  });
});

describe("judgeCase", () => {
  it("a new failure → rejected, no PR", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const gh = fakeGh();
    const verdict = await judgeCase(theCase(), async () => tirion(patch), deps(fakeRun({ [patch.hash]: [OTHER] }).run, {
      target: { repo: "prx-my/mdutils-mafia", sonarProjectKey: "k", base: "main" },
      gh: gh.gh,
      git,
    }));
    expect(verdict.verdict).toBe("repair-rejected:full-suite");
    expect(verdict.attempts[0]?.reasons.join("\n")).toContain(`new failure: ${OTHER}`);
    expect(gh.calls).toEqual([]);
  });

  it("an integrity violation → rejected before any experiment or PR", async () => {
    const patch = writePatch("p1.diff", SKIP_DIFF);
    const f = fakeRun();
    const gh = fakeGh();
    const attempts: number[] = [];
    const verdict = await judgeCase(
      theCase(),
      async (attempt) => {
        attempts.push(attempt);
        return tirion(patch);
      },
      deps(f.run, { target: { repo: "prx-my/mdutils-mafia", sonarProjectKey: "k", base: "main" }, gh: gh.gh, git }),
    );
    expect(verdict.verdict).toBe("repair-rejected:integrity");
    expect(verdict.attempts[0]?.checks).toEqual([expect.objectContaining({ name: "integrity", pass: false })]);
    expect(f.specs).toHaveLength(0);
    expect(gh.calls).toEqual([]);
    expect(attempts).toEqual([1, 2]);
  });

  it("gate ERROR → repair-rejected:gate after one Doctor retry with the reasons", async () => {
    const p1 = writePatch("p1.diff", CLEAN_DIFF);
    const p2 = writePatch("p2.diff", CLEAN_DIFF.replace("old = os.getcwd()", "cwd = os.getcwd()").replace("os.chdir(old)", "os.chdir(cwd)"));
    const seen: [number, string[]][] = [];
    const gh = fakeGh();
    const verdict = await judgeCase(
      theCase(),
      async (attempt, reasons) => {
        seen.push([attempt, reasons]);
        return tirion(attempt === 1 ? p1 : p2);
      },
      deps(fakeRun().run, {
        target: { repo: "prx-my/mdutils-mafia", sonarProjectKey: "prx-my_mdutils-mafia", base: "main" },
        gh: gh.gh,
        git,
        sonar: fakeSonar("ERROR"),
      }),
    );
    expect(verdict.verdict).toBe("repair-rejected:gate");
    expect(verdict.attempts).toHaveLength(2);
    expect(seen[0]).toEqual([1, []]);
    expect(seen[1]?.[0]).toBe(2);
    expect(seen[1]?.[1].join("\n")).toMatch(/gate: SonarQube quality gate ERROR on PR #42/);
    expect(verdict.attempts[1]?.pr?.number).toBe(43);
    expect(journal.result("sonar:mdutils:1")).toEqual({ status: "ERROR", prNumber: 42 });
  });

  it("all checks pass and the gate is OK → repaired", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const verdict = await judgeCase(theCase(), async () => tirion(patch), deps(fakeRun().run, {
      target: { repo: "prx-my/mdutils-mafia", sonarProjectKey: "k", base: "main" },
      gh: fakeGh().gh,
      git,
      sonar: fakeSonar("OK"),
    }));
    expect(verdict.verdict).toBe("repaired");
    expect(verdict.attempts).toHaveLength(1);
    expect(verdict.attempts[0]?.gate).toBe("OK");
  });

  it("a target without a gate repo → verified-locally:no-gate, no PR", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const gh = fakeGh();
    const verdict = await judgeCase(theCase(), async () => tirion(patch), deps(fakeRun().run, { gh: gh.gh }));
    expect(verdict.verdict).toBe("verified-locally:no-gate");
    expect(gh.calls).toEqual([]);
  });

  it("a target found missing up front → verified-locally:no-gate with the reason, no PR", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const gh = fakeGh();
    const reason = "target repo prx-my/mdutils-mafia does not exist: Could not resolve to a Repository";
    const verdict = await judgeCase(theCase(), async () => tirion(patch), deps(fakeRun().run, { gh: gh.gh, noGateReason: reason }));
    expect(verdict).toMatchObject({ verdict: "verified-locally:no-gate", reason });
    expect(verdict.attempts[0]).toMatchObject({ verdict: "verified-locally:no-gate", reason, retry: false });
    expect(gh.calls).toEqual([]);
  });

  it("a PR whose target repo turns out missing → verified-locally:no-gate with the reason, not a failure", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const attempts: number[] = [];
    const gh: GhRun = async () => {
      throw new Error("gh pr failed: GraphQL: Could not resolve to a Repository with the name 'prx-my/mdutils-mafia'. (repository)");
    };
    const verdict = await judgeCase(
      theCase(),
      async (attempt) => (attempts.push(attempt), tirion(patch)),
      deps(fakeRun().run, { target: { repo: "prx-my/mdutils-mafia", sonarProjectKey: "k", base: "main" }, gh, git }),
    );
    expect(verdict.verdict).toBe("verified-locally:no-gate");
    expect(verdict.reason).toBe(
      "target repo prx-my/mdutils-mafia does not exist: gh pr failed: GraphQL: Could not resolve to a Repository with the name 'prx-my/mdutils-mafia'. (repository)",
    );
    expect(verdict.attempts[0]?.checks.length).toBeGreaterThan(0);
    expect(attempts).toEqual([1]);
  });

  it("other PR failures still throw", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const gh: GhRun = async () => {
      throw new Error("gh pr failed: HTTP 401: Bad credentials");
    };
    await expect(
      judgeCase(theCase(), async () => tirion(patch), deps(fakeRun().run, {
        target: { repo: "prx-my/mdutils-mafia", sonarProjectKey: "k", base: "main" },
        gh,
        git,
      })),
    ).rejects.toThrow(/Bad credentials/);
  });

  it("does not retry when the case no longer reproduces before the patch", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const attempts: number[] = [];
    const passing = async (spec: ExperimentSpec): Promise<ExperimentResult> => ({
      outcomes: Object.fromEntries(spec.order.map((t) => [t, "passed" as Outcome])),
      durationMs: 1,
      logPath: "/dev/null",
    });
    const verdict = await judgeCase(
      theCase(),
      async (attempt) => {
        attempts.push(attempt);
        return tirion(patch);
      },
      deps(passing),
    );
    expect(verdict.verdict).toBe("repair-rejected:repro-before");
    expect(attempts).toEqual([1]);
  });

  it("a failed Tirion attempt is rejected and retried", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const verdict = await judgeCase(
      theCase(),
      async (attempt) => (attempt === 1 ? { outcome: "failed", reused: false } : tirion(patch)),
      deps(fakeRun().run),
    );
    expect(verdict.attempts[0]?.verdict).toBe("repair-rejected:tirion-failed");
    expect(verdict.verdict).toBe("verified-locally:no-gate");
  });
});
