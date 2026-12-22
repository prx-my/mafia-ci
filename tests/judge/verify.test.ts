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
  tirionExplanation,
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

/** Fake gh: PRs and comments live in memory, so a second gh sees what the first one did. */
function fakeGh(prs: { number: number; url: string }[] = [], comments: { body: string; url: string }[] = []) {
  const calls: string[][] = [];
  let next = 41;
  const gh: GhRun = async (args) => {
    calls.push(args);
    const verb = `${args[0]} ${args[1]}`;
    if (verb === "pr list") return JSON.stringify(prs);
    if (verb === "pr view") return JSON.stringify({ headRefOid: SHA, comments });
    if (verb === "pr comment") {
      const url = `https://github.com/prx-my/mdutils-mafia/pull/${args[2]}#issuecomment-${comments.length + 1}`;
      comments.push({ body: args[args.indexOf("--body") + 1] as string, url });
      return url;
    }
    if (verb !== "pr create") return "";
    next += 1;
    return `https://github.com/prx-my/mdutils-mafia/pull/${next}\n`;
  };
  return { gh, calls, comments };
}

/** The commit fake git builds and pushes for every attempt. */
const SHA = "c1".repeat(20);
const OTHER_SHA = "0d".repeat(20);

const git: GitRun = async (args) => (args[0] === "commit-tree" ? `${SHA}\n` : args[0] === "write-tree" ? "t1\n" : "");

/** SonarQube's PR analyses: PRs 42 and 43 analysed at `sha` with gate `status`. */
function fakeSonar(status: string, sha = SHA): SonarDeps {
  const pullRequests = ["42", "43"].map((key) => ({ key, commit: { sha }, status: { qualityGateStatus: status } }));
  return {
    now: () => 0,
    sleep: async () => undefined,
    fetch: (async () => new Response(JSON.stringify({ pullRequests }))) as unknown as typeof fetch,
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
    // The numbers behind each check are structured, so the PR body never parses `detail`.
    const data = Object.fromEntries(result.checks.map((c) => [c.name, c.data]));
    expect(data).toEqual({
      integrity: { violations: [] },
      "repro-before": { runs: 5, failed: 5 },
      baseline: { failing: [VICTIM, BROKEN], orderDependent: [VICTIM], preExisting: [BROKEN] },
      "repro-after": { runs: 5, failed: 0 },
      alone: { failing: [], victimFailedAloneBefore: false },
      reverse: { failing: [] },
      "full-suite": { failing: [BROKEN], preExisting: [BROKEN] },
      "fresh-orders": { runs: 10, passed: 10, seeds: freshSeeds(theCase().discoverySeeds, K_FRESH_ORDERS) },
    });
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
    expect(result.checks.at(-1)).toMatchObject({ name: "repro-after", pass: false, data: { runs: 5, failed: 5 } });
  });

  it("records the failing seed and how many fresh orders passed", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const seeds = freshSeeds(theCase().discoverySeeds, K_FRESH_ORDERS);
    // Break OTHER only when it runs first in a shuffled order: some fresh order hits it, the default order does not.
    const base = fakeRun();
    const run = async (spec: ExperimentSpec): Promise<ExperimentResult> => {
      const result = await base.run(spec);
      if (spec.patchHash !== "none" && spec.order.length === SUITE.length && spec.order[0] === OTHER) result.outcomes[OTHER] = "failed";
      return result;
    };
    const firstBad = seeds.findIndex((seed) => shuffledOrder(SUITE, seed)[0] === OTHER);
    expect(firstBad).toBeGreaterThanOrEqual(0);
    const result = await verifyRepair({ ...theCase(), patchPath: patch.path }, patch.hash, deps(run));
    expect(result.checks.at(-1)).toMatchObject({
      name: "fresh-orders",
      pass: false,
      data: { runs: 10, passed: firstBad, failedSeed: seeds[firstBad], failing: [OTHER] },
    });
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
    expect(journal.result("sonar:mdutils:1")).toEqual({ status: "ERROR", prNumber: 42, sha: SHA });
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

  it("a gate for another commit of the PR stays pending → gate-none, no verdict", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const gh = fakeGh();
    const verdict = await judgeCase(theCase(), async () => tirion(patch), deps(fakeRun().run, {
      target: { repo: "prx-my/mdutils-mafia", sonarProjectKey: "k", base: "main" },
      gh: gh.gh,
      git,
      sonar: fakeSonar("OK", OTHER_SHA),
      gateTimeoutMs: 0,
    }));
    expect(verdict.verdict).toBe("repair-rejected:gate-none");
    expect(verdict.attempts[0]).toMatchObject({ gate: "NONE", gateSha: SHA });
    expect(gh.comments).toEqual([]);
    expect(journal.state("sonar:mdutils:1")).toBe("begun");
  });

  it("records the pushed commit with the gate and never reuses a journaled gate for another commit", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    journal.begin("sonar:mdutils:1", "sonar", { projectKey: "prx-my_mdutils-mafia", prNumber: 42, sha: OTHER_SHA });
    journal.complete("sonar:mdutils:1", { status: "OK", prNumber: 42, sha: OTHER_SHA });
    const gh = fakeGh();
    const verdict = await judgeCase(theCase(), async () => tirion(patch), deps(fakeRun().run, {
      target: { repo: "prx-my/mdutils-mafia", sonarProjectKey: "prx-my_mdutils-mafia", base: "main" },
      gh: gh.gh,
      git,
      sonar: fakeSonar("ERROR"),
    }));
    expect(verdict.attempts[0]).toMatchObject({ verdict: "repair-rejected:gate", gate: "ERROR", gateSha: SHA });
    expect(journal.result(`sonar:mdutils:1:${SHA}`)).toEqual({ status: "ERROR", prNumber: 42, sha: SHA });
    const create = gh.calls.find((c) => c[0] === "pr" && c[1] === "create") as string[];
    expect(create[create.indexOf("--body") + 1]).not.toContain("| SonarQube quality gate |  | passed |");
    expect(gh.comments[0]?.body).toContain(`**failed** on ${SHA.slice(0, 7)}`);
  });

  it("names the matched commit in the verdict comment, not whatever head the PR has later", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const base = fakeGh();
    const gh: GhRun = async (args) =>
      args[0] === "pr" && args[1] === "view" ? JSON.stringify({ headRefOid: OTHER_SHA, comments: [] }) : base.gh(args);
    await judgeCase(theCase(), async () => tirion(patch), deps(fakeRun().run, {
      target: { repo: "prx-my/mdutils-mafia", sonarProjectKey: "k", base: "main" },
      gh,
      git,
      sonar: fakeSonar("OK"),
    }));
    expect(base.comments[0]?.body).toContain(`**passed** on ${SHA.slice(0, 7)}`);
  });

  describe("the PR a reader sees", () => {
    const target = { repo: "prx-my/mdutils-mafia", sonarProjectKey: "prx-my_mdutils-mafia", base: "main" as const };
    const explanationFile = () => {
      const file = join(dir, "tirion-1.json");
      writeFileSync(file, JSON.stringify({ final_text: "Restored the cwd after test_create." }));
      return file;
    };

    it("opens the PR with the plain-words body and labels, then posts one verdict comment", async () => {
      const patch = writePatch("p1.diff", CLEAN_DIFF);
      const gh = fakeGh();
      const night = { ...theCase(), night: "2026-12-19" };
      const file = explanationFile();
      await judgeCase(night, async () => tirion(patch), deps(fakeRun().run, {
        target, gh: gh.gh, git, sonar: fakeSonar("OK"), tirionResultFile: () => file,
      }));
      const create = gh.calls.find((c) => c[1] === "create" && c[0] === "pr") as string[];
      const body = create[create.indexOf("--body") + 1] as string;
      expect(body).toContain("## What was wrong\n`test_new_header[a b-1]` fails whenever `test_create` runs before it. It passes on its own.");
      expect(body).toContain("1 file changed, +2 −0, test code only.");
      expect(body).toContain("| Whole suite, default order | 2 failing (1 of them pre-existing, not ours) | 0 failing (plus 1 pre-existing, not ours) |");
      expect(body).toContain("Restored the cwd after test_create.");
      expect(body).toContain("· night 19 December 2026 · case `mdutils` · attempt 1 · patch `" + patch.hash.slice(0, 7) + "`");
      expect(create.filter((_, i) => create[i - 1] === "--label")).toEqual(["mafia-ci", "order-dependent-test", "tests-only"]);
      expect(gh.comments).toHaveLength(1);
      expect(gh.comments[0]?.body).toContain("**Verdict: repaired.** SonarQube quality gate **passed** on c1c1c1c");
      expect(gh.calls).toContainEqual(["pr", "edit", "42", "--repo", target.repo, "--add-label", "gate: passed", "--remove-label", "gate: failed"]);
      expect(journal.state("comment:mdutils:1")).toBe("complete");
    });

    it("a re-run refreshes the reused PR with pr edit and never posts the verdict twice", async () => {
      const patch = writePatch("p1.diff", CLEAN_DIFF);
      const first = fakeGh();
      await judgeCase(theCase(), async () => tirion(patch), deps(fakeRun().run, { target, gh: first.gh, git, sonar: fakeSonar("OK") }));
      const again = fakeGh([], first.comments);
      const reloaded = new EffectJournal(join(dir, "effects.jsonl"));
      const verdict = await judgeCase(theCase(), async () => tirion(patch), deps(fakeRun().run, {
        journal: reloaded, target, gh: again.gh, git, sonar: fakeSonar("OK"),
      }));
      expect(verdict.attempts[0]?.pr).toMatchObject({ number: 42, reused: true });
      const edit = again.calls.find((c) => c[1] === "edit" && c.includes("--body")) as string[];
      expect(edit.slice(0, 4)).toEqual(["pr", "edit", "42", "--repo"]);
      expect(edit[edit.indexOf("--body") + 1]).toContain("| SonarQube quality gate |  | passed |");
      expect(edit.filter((_, i) => edit[i - 1] === "--add-label")).toEqual(["mafia-ci", "order-dependent-test", "tests-only"]);
      expect(again.calls.some((c) => c[0] === "pr" && (c[1] === "create" || c[1] === "comment"))).toBe(false);
      expect(first.comments).toHaveLength(1);
    });

    it("no gate result (NONE) → no verdict comment and no gate label", async () => {
      const patch = writePatch("p1.diff", CLEAN_DIFF);
      const gh = fakeGh();
      const verdict = await judgeCase(theCase(), async () => tirion(patch), deps(fakeRun().run, {
        target, gh: gh.gh, git, sonar: fakeSonar("NONE"), gateTimeoutMs: 0,
      }));
      expect(verdict.verdict).toBe("repair-rejected:gate-none");
      expect(gh.comments).toEqual([]);
      expect(gh.calls.some((c) => c.some((arg) => arg.startsWith("gate:")))).toBe(false);
      expect(journal.state("comment:mdutils:1")).toBe("none");
    });

    it("leaves out the explanation when Tirion's result has no final text", async () => {
      expect(tirionExplanation(undefined)).toBeUndefined();
      expect(tirionExplanation(join(dir, "missing.json"))).toBeUndefined();
      const file = join(dir, "empty.json");
      writeFileSync(file, JSON.stringify({ final_text: 3 }));
      expect(tirionExplanation(file)).toBeUndefined();
      expect(tirionExplanation(explanationFile())).toBe("Restored the cwd after test_create.");
    });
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
  it("retries an attempt where Tirion made no change, with that plain reason", async () => {
    const patch = writePatch("p1.diff", CLEAN_DIFF);
    const briefs: string[][] = [];
    const verdict = await judgeCase(
      theCase(),
      async (attempt, reasons) => {
        briefs.push(reasons);
        return attempt === 1 ? { outcome: "failed", note: "Tirion made no change", reused: false } : tirion(patch);
      },
      deps(fakeRun().run),
    );
    expect(verdict.attempts[0]).toMatchObject({ verdict: "repair-rejected:tirion-failed", reasons: ["Tirion made no change"], retry: true });
    expect(briefs).toEqual([[], ["Tirion made no change"]]);
    expect(verdict.verdict).toBe("verified-locally:no-gate");
  });
  it("rejects a stored empty patch without running it, and stops at 2 attempts", async () => {
    const empty = writePatch("empty.diff", "");
    const f = fakeRun();
    const attempts: number[] = [];
    const verdict = await judgeCase(
      theCase(),
      async (attempt) => (attempts.push(attempt), tirion(empty)),
      deps(f.run),
    );
    expect(attempts).toEqual([1, 2]);
    expect(f.specs).toHaveLength(0);
    expect(verdict.verdict).toBe("repair-rejected:tirion-failed");
    expect(verdict.attempts.map((a) => a.reasons)).toEqual([["Tirion made no change"], ["Tirion made no change"]]);
  });
});
