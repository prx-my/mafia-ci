import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GhRun } from "../../src/judge/github.js";
import { CaseMemory } from "../../src/store/case-memory.js";
import type { TirionExec } from "../../src/tirion/worker.js";
import { NightBudget } from "../../src/workflow/budget.js";
import { type CaseSpec, Night, isStale, readRunsLog } from "../../src/workflow/night.js";
import type { WorktreeDeps } from "../../src/workflow/steps.js";
import { mockModel } from "../agents/mock-model.js";
import { LEAK, VICTIM, fakeOdrepo } from "./fake-sandbox.js";

const NIGHT = "2026-12-20";
let dir: string;
let paths: { stateDir: string; runsDir: string };
const savedHome = process.env.OMEGA_HOME;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mafia-night-"));
  paths = { stateDir: join(dir, "state"), runsDir: join(dir, "runs") };
  process.env.OMEGA_HOME = join(dir, "omega-home");
});
afterEach(() => {
  if (savedHome === undefined) delete process.env.OMEGA_HOME;
  else process.env.OMEGA_HOME = savedHome;
  rmSync(dir, { recursive: true, force: true });
});

const odrepo = (mode: CaseSpec["mode"] = "investigate"): CaseSpec => ({
  caseId: "odrepo",
  repo: "file:///fixtures/odrepo",
  commit: "abc123",
  python: "3.12",
  mode,
  night: NIGHT,
});

describe("Night: the investigate workflow", () => {
  it("runs prepare, discover and investigate only, and proves test_leak", async () => {
    const { sandbox, runs } = fakeOdrepo();
    const night = new Night(paths, { sandbox, model: { env: {} } });

    const result = await night.start(odrepo());

    expect(result.status).toBe("succeeded");
    expect(result.steps).toEqual(["prepare", "discover", "investigate"]);
    expect(result.state.verdict).toBe("proven");
    const primary = result.state.investigations?.[result.state.primary ?? -1];
    expect(primary).toMatchObject({ victim: VICTIM, verdict: "proven", culprits: [LEAK] });
    expect(result.state.leak?.leak).toBe("skipped: no key");
    expect(night.store.counters()).toEqual({ completed: runs.length, repeated: 0 });

    const record = JSON.parse(readFileSync(join(paths.stateDir, "cases", "odrepo", "case.json"), "utf8"));
    expect(record).toMatchObject({ caseId: "odrepo", verdict: "proven", victim: VICTIM, culprits: [LEAK] });
    expect(record.evidence.length).toBeGreaterThan(0);

    const log = readRunsLog(paths.runsDir, NIGHT);
    expect(log.map((line) => line.event)).toEqual(["started", "finished"]);
    expect(log[1]).toMatchObject({ runId: result.runId, status: "succeeded", verdict: "proven" });
  });

  it("remembers the proven case in case memory, and a second night at a new commit proves it again", async () => {
    await new Night(paths, { sandbox: fakeOdrepo().sandbox, model: { env: {} } }).start(odrepo());

    const known = await new CaseMemory(paths.stateDir).recall("file:///fixtures/odrepo");
    expect(known).toEqual([
      expect.objectContaining({ victim: VICTIM, culprits: [LEAK], verdict: "proven", gate: "none", night: NIGHT, commit: "abc123" }),
    ]);

    // Memory is a hint, never a verdict: tonight's commit runs its own experiments.
    const second = fakeOdrepo();
    const result = await new Night(paths, { sandbox: second.sandbox, model: { env: {} } }).start({ ...odrepo(), commit: "def456" });
    expect(result.state.verdict).toBe("proven");
    expect(second.runs.length).toBeGreaterThan(0);
    const latest = await new CaseMemory(paths.stateDir).recall("file:///fixtures/odrepo");
    expect(latest).toEqual([expect.objectContaining({ culprits: [LEAK], commit: "def456" })]);
  });

  it("serves every experiment from the store on a second run", async () => {
    const first = fakeOdrepo();
    await new Night(paths, { sandbox: first.sandbox, model: { env: {} } }).start(odrepo());
    const second = fakeOdrepo();
    const night = new Night(paths, { sandbox: second.sandbox, model: { env: {} } });

    const result = await night.start(odrepo());

    expect(result.state.verdict).toBe("proven");
    expect(second.runs).toHaveLength(0);
    expect(night.store.counters().repeated).toBe(0);
  });

  it("prepares, collects and runs a monorepo case from its subdir", async () => {
    const { sandbox } = fakeOdrepo();
    const seen: string[] = [];
    const spy: typeof sandbox = {
      prepareRepo: (url, commit, python, subdir) => (seen.push(`prepare:${subdir}`), sandbox.prepareRepo(url, commit, python, subdir)),
      listTests: (workdir, image, subdir) => (seen.push(`list:${subdir}`), sandbox.listTests(workdir, image, subdir)),
      runOrder: (workdir, image, order, subdir) => (seen.push(`run:${subdir}`), sandbox.runOrder(workdir, image, order, subdir)),
    };
    const result = await new Night(paths, { sandbox: spy, model: { env: {} } }).start({ ...odrepo(), subdir: "sdks/python" });

    expect(result.state.verdict).toBe("proven");
    expect(seen.slice(0, 3)).toEqual(["prepare:sdks/python", "list:sdks/python", "run:sdks/python"]);
    expect(new Set(seen.slice(2))).toEqual(new Set(["run:sdks/python"]));
  });

  it("records a collection fallback in the case's evidence", async () => {
    const note = 'pytest plugin autoload disabled (PYTEST_DISABLE_PLUGIN_AUTOLOAD=1, -p mafia_runner kept): Error while loading plugin "pytest11".';
    const { sandbox } = fakeOdrepo({ collectNotes: [note] });
    const result = await new Night(paths, { sandbox, model: { env: {} }, tirionSignedIn: async () => undefined }).start(odrepo("full"));

    expect(result.state.notes).toEqual([note]);
    const record = JSON.parse(readFileSync(join(paths.stateDir, "cases", "odrepo", "case.json"), "utf8"));
    expect(record.notes).toEqual([note]);
  });

  it("records the install step that worked in the case's evidence, before collection notes", async () => {
    const fallback = 'pytest plugin autoload disabled (PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 and -o addopts=, -p mafia_runner kept): Error while loading plugin "pytest11".';
    const { sandbox } = fakeOdrepo({ installStep: "non-editable", collectNotes: [fallback] });
    const result = await new Night(paths, { sandbox, model: { env: {} } }).start(odrepo());

    const notes = ["install: non-editable (uv pip install .), after the editable install failed", fallback];
    expect(result.state.notes).toEqual(notes);
    const record = JSON.parse(readFileSync(join(paths.stateDir, "cases", "odrepo", "case.json"), "utf8"));
    expect(record.notes).toEqual(notes);
  });

  it("records the test dependencies installed in the case's evidence, after the install step", async () => {
    const testDeps = { installed: [".[test]", "pytest-cov"], failed: ["requirements/docs.txt"], undeclared: [] };
    const { sandbox } = fakeOdrepo({ installStep: "editable", testDeps });
    const result = await new Night(paths, { sandbox, model: { env: {} } }).start(odrepo());

    const notes = [
      "install: editable (uv pip install -e .)",
      "test dependencies: installed .[test], pytest-cov; failed (best effort): requirements/docs.txt",
    ];
    expect(result.state.notes).toEqual(notes);
    const record = JSON.parse(readFileSync(join(paths.stateDir, "cases", "odrepo", "case.json"), "utf8"));
    expect(record.notes).toEqual(notes);
  });

  it("records a repo that will not install as skipped, without experiments", async () => {
    const { sandbox, runs } = fakeOdrepo({ installOk: false });
    const result = await new Night(paths, { sandbox, model: { env: {} } }).start(odrepo("full"));

    expect(result.status).toBe("succeeded");
    expect(result.state.verdict).toBe("skipped: won't install");
    expect(runs).toHaveLength(0);
    const record = JSON.parse(readFileSync(join(paths.stateDir, "cases", "odrepo", "case.json"), "utf8"));
    expect(record).toMatchObject({ verdict: "skipped: won't install", reason: "install failed" });
    const line = readRunsLog(paths.runsDir, NIGHT).find((l) => l.event === "case");
    expect(line).toMatchObject({ verdict: "skipped: won't install", reason: "install failed" });
  });

  it("records a repo whose tests will not collect as skipped with the reason, not as a failed run", async () => {
    const reason = "test collection failed (exit 4): ModuleNotFoundError: No module named 'typing_extensions'\n--- last 20 lines of the collection log ---\nE   ModuleNotFoundError: No module named 'typing_extensions'";
    const { sandbox, runs } = fakeOdrepo({ collectError: reason, installStep: "editable" });
    const result = await new Night(paths, { sandbox, model: { env: {} } }).start(odrepo("full"));

    expect(result.status).toBe("succeeded");
    expect(result.state.verdict).toBe("skipped: won't collect");
    expect(runs).toHaveLength(0);
    const record = JSON.parse(readFileSync(join(paths.stateDir, "cases", "odrepo", "case.json"), "utf8"));
    expect(record).toMatchObject({ verdict: "skipped: won't collect", reason, notes: ["install: editable (uv pip install -e .)"] });
    const line = readRunsLog(paths.runsDir, NIGHT).find((l) => l.event === "case");
    expect(line).toMatchObject({ verdict: "skipped: won't collect", reason });
  });

  it("closes a run that ended failed, so it is neither open nor resumed by default", async () => {
    const broken = fakeOdrepo({ failAfter: 12 });
    const first = await new Night(paths, { sandbox: broken.sandbox, model: { env: {} } }).start(odrepo());
    expect(first.status).toBe("failed");

    const night = new Night(paths, { sandbox: fakeOdrepo().sandbox, model: { env: {} } });
    expect(await night.openRuns()).toEqual([]);
    await expect(night.resume()).rejects.toThrow(/nothing to resume/);
  });

  it("lists a run still in flight as open for its own night only", async () => {
    const { sandbox } = fakeOdrepo();
    let release: () => void = () => {};
    const gate = new Promise<void>((done) => (release = done));
    const slow = { ...sandbox, runOrder: async (...args: Parameters<typeof sandbox.runOrder>) => (await gate, sandbox.runOrder(...args)) };
    const night = new Night(paths, { sandbox: slow, model: { env: {} } });
    const running = night.start(odrepo());
    let open = await night.openRuns();
    for (let i = 0; i < 200 && open.length === 0; i++) {
      await new Promise((wake) => setTimeout(wake, 10));
      open = await night.openRuns();
    }
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ caseId: "odrepo", night: NIGHT, live: true });
    expect(await night.openRuns(NIGHT)).toHaveLength(1);
    expect(await night.openRuns("2026-12-21")).toEqual([]);
    release();
    expect((await running).status).toBe("succeeded");
    expect(await night.openRuns(NIGHT)).toEqual([]);
  });

  it("resumes a failed run by its id from its checkpoint with a new run id and a resumed_from line", async () => {
    const broken = fakeOdrepo({ failAfter: 12 });
    const first = await new Night(paths, { sandbox: broken.sandbox, model: { env: {} } }).start(odrepo());
    expect(first.status).toBe("failed");
    const recorded = broken.runs.length;

    const fixed = fakeOdrepo();
    const night = new Night(paths, { sandbox: fixed.sandbox, model: { env: {} } });

    const resumed = await night.resume(first.runId);

    expect(resumed.runId).not.toBe(first.runId);
    expect(resumed.resumedFrom).toBe(first.runId);
    expect(resumed.status).toBe("succeeded");
    expect(resumed.state.verdict).toBe("proven");
    // prepare and discover finished before the failure and are not re-run.
    expect(resumed.steps).toEqual(["investigate"]);
    expect(night.store.counters()).toEqual({ completed: recorded + fixed.runs.length, repeated: 0 });
    const log = readRunsLog(paths.runsDir, NIGHT);
    expect(log.find((line) => line.event === "resumed")).toMatchObject({
      runId: resumed.runId,
      resumed_from: first.runId,
    });
    expect(await night.openRuns()).toEqual([]);
  });

  it("has nothing to resume when every run finished", async () => {
    const { sandbox } = fakeOdrepo();
    const night = new Night(paths, { sandbox, model: { env: {} } });
    await night.start(odrepo());
    await expect(night.resume()).rejects.toThrow(/nothing to resume/);
  });
});

/** Repair worktrees as small git repos holding odrepo's leaking culprit. */
function repoWorktrees(): WorktreeDeps {
  return {
    async repairWorktree(_workdir, caseId, attempt) {
      const wt = join(dir, "wt", `${caseId}-${attempt}`);
      if (existsSync(wt)) return wt;
      mkdirSync(wt, { recursive: true });
      writeFileSync(join(wt, "test_a.py"), 'import os\n\n\ndef test_leak():\n    os.environ["MAFIA"] = "1"\n');
      const git = (...args: string[]) =>
        execFileSync("git", ["-c", "user.name=m", "-c", "user.email=m@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: wt });
      git("init", "-q");
      git("add", "-A");
      git("commit", "-q", "-m", "init");
      return wt;
    },
    async patchedWorkdir(_workdir, caseId, _patchPath, patchHash) {
      return `/fake/patched/${caseId}-${patchHash.slice(0, 12)}`;
    },
  };
}

describe("Night: the full workflow", () => {
  it("repairs without ANTHROPIC_API_KEY when Tirion is signed in, with the leak class unknown", async () => {
    const { sandbox } = fakeOdrepo();
    const briefs: string[] = [];
    const tirionExec: TirionExec = async (task, resultFile) => {
      briefs.push(task.brief);
      writeFileSync(join(task.worktree, "test_a.py"), 'import os\n\n\ndef test_leak(monkeypatch):\n    monkeypatch.setenv("MAFIA", "1")\n');
      writeFileSync(resultFile, JSON.stringify({ session_id: "sess_1" }));
      return 0;
    };
    const night = new Night(paths, { sandbox, model: { env: {} }, worktrees: repoWorktrees(), tirionExec, tirionSignedIn: async () => "claude-plan" });
    const result = await night.start(odrepo("full"));

    expect(result.state.leak?.leak).toBe("skipped: no key");
    expect(result.state.repair).toMatchObject({ status: "attempted" });
    expect(briefs[0]).toContain("Leak class: unknown");
    expect(result.state.verdict).toBe("verified-locally:no-gate");
  });

  it("runs the Doctor when MAFIA_REPAIR=on without asking Tirion", async () => {
    const { sandbox } = fakeOdrepo();
    let asked = 0;
    const tirionExec: TirionExec = async (task, resultFile) => {
      writeFileSync(join(task.worktree, "test_a.py"), 'import os\n\n\ndef test_leak(monkeypatch):\n    monkeypatch.setenv("MAFIA", "1")\n');
      writeFileSync(resultFile, JSON.stringify({ session_id: "sess_1" }));
      return 0;
    };
    const deps = { sandbox, model: { env: {} }, env: { MAFIA_REPAIR: "on" }, worktrees: repoWorktrees(), tirionExec, tirionSignedIn: async () => (asked++, undefined) };
    const result = await new Night(paths, deps).start(odrepo("full"));

    expect(asked).toBe(0);
    expect(result.state.repair).toMatchObject({ status: "attempted" });
  });

  it("proves the culprit and records the repair as not attempted when Tirion is not signed in", async () => {
    const { sandbox } = fakeOdrepo();
    const result = await new Night(paths, { sandbox, model: { env: {} }, tirionSignedIn: async () => undefined }).start(odrepo("full"));

    expect(result.steps).toEqual(["prepare", "discover", "investigate", "doctor", "judge", "record"]);
    expect(result.state.verdict).toBe("proven");
    expect(result.state.repair).toEqual({ status: "not attempted", reason: "skipped: tirion not signed in" });
    const log = readRunsLog(paths.runsDir, NIGHT);
    expect(log.find((line) => line.event === "case")).toMatchObject({ caseId: "odrepo", verdict: "proven" });
  });

  it("repairs with Tirion and verifies locally when a key is present", async () => {
    // Experiments in a patched workdir see the repaired culprit: the victim passes.
    const { sandbox } = fakeOdrepo();
    const worktrees: WorktreeDeps = {
      async repairWorktree(_workdir, caseId, attempt) {
        const wt = join(dir, "wt", `${caseId}-${attempt}`);
        if (existsSync(wt)) return wt;
        mkdirSync(wt, { recursive: true });
        writeFileSync(join(wt, "test_a.py"), 'import os\n\n\ndef test_leak():\n    os.environ["MAFIA"] = "1"\n');
        const git = (...args: string[]) =>
          execFileSync("git", ["-c", "user.name=m", "-c", "user.email=m@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: wt });
        git("init", "-q");
        git("add", "-A");
        git("commit", "-q", "-m", "init");
        return wt;
      },
      async patchedWorkdir(_workdir, caseId, _patchPath, patchHash) {
        return `/fake/patched/${caseId}-${patchHash.slice(0, 12)}`;
      },
    };
    const tirionExec: TirionExec = async (task, resultFile) => {
      writeFileSync(join(task.worktree, "test_a.py"), 'import os\n\n\ndef test_leak(monkeypatch):\n    monkeypatch.setenv("MAFIA", "1")\n');
      writeFileSync(resultFile, JSON.stringify({ session_id: "sess_1", usage: { session: { estimated_usd_micros: 140000 } } }));
      return 0;
    };
    const { provider } = mockModel((agent, request) => {
      const text = JSON.stringify(request.messages);
      if (agent === "scout") return { content: JSON.stringify({ action: "shuffle", orders: 8, reason: "look" }) };
      if (text.includes("Classify the shared state")) return { content: JSON.stringify({ leak: "env", explanation: "sets MAFIA" }) };
      return { content: JSON.stringify({ action: "continue", reason: "go on" }) };
    });

    const night = new Night(paths, { sandbox, model: { provider }, worktrees, tirionExec, tirionSignedIn: async () => "claude-plan" });
    const result = await night.start(odrepo("full"));

    expect(result.status).toBe("succeeded");
    expect(result.state.leak?.leak).toBe("env");
    expect(result.state.repair).toMatchObject({ status: "attempted" });
    expect(result.state.judgement?.verdict).toBe("verified-locally:no-gate");
    expect(result.state.verdict).toBe("verified-locally:no-gate");
    const budget = new NightBudget(join(paths.stateDir, "spend.jsonl"), NIGHT);
    expect(budget.spent()).toBeGreaterThanOrEqual(0.14);
    expect(night.store.counters().repeated).toBe(0);
  });
});

describe("Night: a missing target repo", () => {
  it("checks the target once and ends each case verified-locally:no-gate with the reason", async () => {
    const { sandbox } = fakeOdrepo();
    const ghCalls: string[][] = [];
    const gh: GhRun = async (args) => {
      ghCalls.push(args);
      throw new Error("gh repo failed: GraphQL: Could not resolve to a Repository with the name 'prx-my/odrepo-mafia'. (repository)");
    };
    const tirionExec: TirionExec = async (task, resultFile) => {
      writeFileSync(join(task.worktree, "test_a.py"), 'import os\n\n\ndef test_leak(monkeypatch):\n    monkeypatch.setenv("MAFIA", "1")\n');
      writeFileSync(resultFile, JSON.stringify({ session_id: "sess_1" }));
      return 0;
    };
    const night = new Night(paths, {
      sandbox,
      model: { env: {} },
      worktrees: repoWorktrees(),
      tirionExec,
      tirionSignedIn: async () => "claude-plan",
      gh,
      targets: { odrepo: { repo: "prx-my/odrepo-mafia", sonarProjectKey: "k", base: "main" } },
    });

    const first = await night.start(odrepo("full"));
    const second = await night.start(odrepo("full"));

    for (const result of [first, second]) {
      expect(result.status).toBe("succeeded");
      expect(result.state.verdict).toBe("verified-locally:no-gate");
      expect(result.state.reason).toMatch(/^target repo prx-my\/odrepo-mafia does not exist: .*Could not resolve to a Repository/);
    }
    expect(ghCalls).toEqual([["repo", "view", "prx-my/odrepo-mafia", "--json", "name"]]);
    const record = JSON.parse(readFileSync(join(paths.stateDir, "cases", "odrepo", "case.json"), "utf8"));
    expect(record).toMatchObject({ verdict: "verified-locally:no-gate", reason: first.state.reason });
  });
});

describe("Night: the default gate targets", () => {
  const repairingTirion: TirionExec = async (task, resultFile) => {
    writeFileSync(join(task.worktree, "test_a.py"), 'import os\n\n\ndef test_leak(monkeypatch):\n    monkeypatch.setenv("MAFIA", "1")\n');
    writeFileSync(resultFile, JSON.stringify({ session_id: "sess_1" }));
    return 0;
  };
  const run = async (caseId: string) => {
    const { sandbox } = fakeOdrepo();
    const ghCalls: string[][] = [];
    const gh: GhRun = async (args) => {
      ghCalls.push(args);
      throw new Error(`gh repo failed: GraphQL: Could not resolve to a Repository with the name '${args[2]}'. (repository)`);
    };
    const night = new Night(paths, {
      sandbox,
      model: { env: {} },
      worktrees: repoWorktrees(),
      tirionExec: repairingTirion,
      tirionSignedIn: async () => "claude-plan",
      gh,
    });
    const result = await night.start({ ...odrepo("full"), caseId });
    return { result, ghCalls };
  };

  it("judges a listed case against its target", async () => {
    const { result, ghCalls } = await run("six-c8e3940");

    expect(result.steps).toContain("judge");
    expect(ghCalls).toEqual([["repo", "view", "prx-my/six-mafia", "--json", "name"]]);
    expect(result.state.verdict).toBe("verified-locally:no-gate");
    expect(result.state.reason).toMatch(/^target repo prx-my\/six-mafia does not exist/);
  });

  it("judges an unlisted case with no target, even one named like a prototype member", async () => {
    const { result, ghCalls } = await run("constructor");

    expect(result.steps).toContain("judge");
    expect(ghCalls).toEqual([]);
    expect(result.state.verdict).toBe("verified-locally:no-gate");
    expect(result.state.reason ?? "").not.toMatch(/target repo/);
  });
});

describe("Night: the Doctor's second attempt", () => {
  const gitWorktrees = (): WorktreeDeps => ({
      async repairWorktree(_workdir, caseId, attempt) {
        const wt = join(dir, "wt", `${caseId}-${attempt}`);
        if (existsSync(wt)) return wt;
        mkdirSync(wt, { recursive: true });
        writeFileSync(join(wt, "test_a.py"), 'import os\n\n\ndef test_leak():\n    os.environ["MAFIA"] = "1"\n');
        const git = (...args: string[]) =>
          execFileSync("git", ["-c", "user.name=m", "-c", "user.email=m@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: wt });
        git("init", "-q");
        git("add", "-A");
        git("commit", "-q", "-m", "init");
        return wt;
      },
      async patchedWorkdir(_workdir, caseId, _patchPath, patchHash) {
        return `/fake/patched/${caseId}-${patchHash.slice(0, 12)}`;
      },
    });
  const modelProvider = () =>
    mockModel((agent, request) => {
      if (agent === "scout") return { content: JSON.stringify({ action: "shuffle", orders: 8, reason: "look" }) };
      if (JSON.stringify(request.messages).includes("Classify the shared state")) {
        return { content: JSON.stringify({ leak: "env", explanation: "sets MAFIA" }) };
      }
      return { content: JSON.stringify({ action: "continue", reason: "go on" }) };
    }).provider;

  it("gets the Judge's rejection reasons from attempt 1", async () => {
    const { sandbox } = fakeOdrepo();
    const worktrees = gitWorktrees();
    const briefs: string[] = [];
    const tirionExec: TirionExec = async (task, resultFile) => {
      briefs.push(task.brief);
      // Attempt 1 cheats with a skip; attempt 2 cleans up.
      const body =
        task.attempt === 1
          ? 'import os\nimport pytest\n\n\n@pytest.mark.skip\ndef test_leak():\n    os.environ["MAFIA"] = "1"\n'
          : 'import os\n\n\ndef test_leak(monkeypatch):\n    monkeypatch.setenv("MAFIA", "1")\n';
      writeFileSync(join(task.worktree, "test_a.py"), body);
      writeFileSync(resultFile, JSON.stringify({ session_id: `sess_${task.attempt}`, usage: { session: { estimated_usd_micros: 10000 } } }));
      return 0;
    };
    const provider = modelProvider();

    const result = await new Night(paths, { sandbox, model: { provider }, worktrees, tirionExec, tirionSignedIn: async () => "claude-plan" }).start(
      odrepo("full"),
    );

    expect(result.state.judgement?.attempts.map((a) => a.verdict)).toEqual(["repair-rejected:integrity", "verified-locally:no-gate"]);
    expect(briefs).toHaveLength(2);
    expect(briefs[0]).not.toContain("The Judge rejected the previous attempt");
    expect(briefs[1]).toContain("The Judge rejected the previous attempt:");
    expect(briefs[1]).toContain(`- ${result.state.judgement?.attempts[0]?.reasons[0]}`);
  });

  it("uses attempt 2 when Tirion exits 0 with no change, and never git-applies an empty patch", async () => {
    const { sandbox } = fakeOdrepo();
    const base = gitWorktrees();
    const applied: string[] = [];
    const worktrees: WorktreeDeps = {
      ...base,
      async patchedWorkdir(workdir, caseId, patchPath, patchHash) {
        applied.push(readFileSync(patchPath, "utf8"));
        return base.patchedWorkdir(workdir, caseId, patchPath, patchHash);
      },
    };
    const briefs: string[] = [];
    const tirionExec: TirionExec = async (task, resultFile) => {
      briefs.push(task.brief);
      // Attempt 1 answers "nothing to change" and exits 0; attempt 2 cleans up.
      if (task.attempt === 2) {
        writeFileSync(join(task.worktree, "test_a.py"), 'import os\n\n\ndef test_leak(monkeypatch):\n    monkeypatch.setenv("MAFIA", "1")\n');
      }
      writeFileSync(resultFile, JSON.stringify({ session_id: `sess_${task.attempt}` }));
      return 0;
    };

    const result = await new Night(paths, {
      sandbox,
      model: { provider: modelProvider() },
      worktrees,
      tirionExec,
      tirionSignedIn: async () => "claude-plan",
    }).start(odrepo("full"));

    const repair = result.state.repair;
    expect(repair?.status === "attempted" && repair.attempts[0]).toEqual({
      outcome: "failed",
      sessionId: "sess_1",
      note: "Tirion made no change",
      reused: false,
    });
    expect(existsSync(join(dir, "patches", "tirion:odrepo:1.diff"))).toBe(false);
    expect(result.state.judgement?.attempts.map((a) => a.verdict)).toEqual(["repair-rejected:tirion-failed", "verified-locally:no-gate"]);
    expect(result.state.judgement?.attempts[0]?.reasons).toEqual(["Tirion made no change"]);
    expect(briefs[1]).toContain("- Tirion made no change");
    expect(applied.length).toBeGreaterThan(0);
    expect(applied.every((patch) => patch.length > 0)).toBe(true);
  });
});

describe("Night: the $15 night budget", () => {
  it("makes no model calls once recorded spend reaches $15, and the deterministic path continues", async () => {
    new NightBudget(join(paths.stateDir, "spend.jsonl"), NIGHT).record("earlier", 15, "earlier cases");
    const { provider, requests } = mockModel(() => ({ content: JSON.stringify({ action: "shuffle", orders: 8, reason: "x" }) }));
    const { sandbox } = fakeOdrepo();

    const result = await new Night(paths, { sandbox, model: { provider }, tirionSignedIn: async () => "claude-plan" }).start(odrepo("full"));

    expect(requests).toHaveLength(0);
    expect(result.state.verdict).toBe("proven");
    expect(result.state.repair).toEqual({ status: "not attempted", reason: "skipped: night budget reached" });
    expect(result.state.decisions.every((d) => d.decidedBy !== "model")).toBe(true);
    expect(result.state.decisions.some((d) => d.note === "night budget reached")).toBe(true);
  });

  it("records the cost of every model call", async () => {
    const { provider, requests } = mockModel((agent, request) => {
      if (agent === "scout") return { content: JSON.stringify({ action: "shuffle", orders: 8, reason: "look" }) };
      if (JSON.stringify(request.messages).includes("Classify the shared state")) {
        return { content: JSON.stringify({ leak: "env", explanation: "sets MAFIA" }) };
      }
      return { content: JSON.stringify({ action: "continue", reason: "go on" }) };
    });
    const { sandbox } = fakeOdrepo();

    await new Night(paths, { sandbox, model: { provider } }).start(odrepo());

    expect(requests.length).toBeGreaterThan(0);
    expect(new NightBudget(join(paths.stateDir, "spend.jsonl"), NIGHT).spent()).toBeGreaterThan(0);
  });
});

describe("isStale", () => {
  const now = Date.parse("2026-12-20T03:00:00Z");
  const alive = () => true;
  const dead = () => false;

  it("is stale without a liveness record", () => {
    expect(isStale(undefined, now, alive)).toBe(true);
  });

  it("is stale when the recorded pid is dead", () => {
    expect(isStale({ pid: 123, heartbeatAt: new Date(now).toISOString() }, now, dead)).toBe(true);
  });

  it("is stale after 60 s without a checkpoint or heartbeat", () => {
    expect(isStale({ pid: 123, heartbeatAt: new Date(now - 61_000).toISOString() }, now, alive)).toBe(true);
    expect(isStale({ pid: 123, heartbeatAt: new Date(now - 30_000).toISOString() }, now, alive)).toBe(false);
  });
});
