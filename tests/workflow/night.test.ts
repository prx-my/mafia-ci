import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

  it("records a repo that will not install as skipped, without experiments", async () => {
    const { sandbox, runs } = fakeOdrepo({ installOk: false });
    const result = await new Night(paths, { sandbox, model: { env: {} } }).start(odrepo());

    expect(result.status).toBe("succeeded");
    expect(result.state.verdict).toBe("skipped: won't install");
    expect(runs).toHaveLength(0);
  });

  it("resumes a failed run from its checkpoint with a new run id and a resumed_from line", async () => {
    const broken = fakeOdrepo({ failAfter: 12 });
    const first = await new Night(paths, { sandbox: broken.sandbox, model: { env: {} } }).start(odrepo());
    expect(first.status).toBe("failed");
    const recorded = broken.runs.length;

    const fixed = fakeOdrepo();
    const night = new Night(paths, { sandbox: fixed.sandbox, model: { env: {} } });
    const open = await night.openRuns();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ id: first.runId, caseId: "odrepo", live: false });

    const resumed = await night.resume();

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

describe("Night: the full workflow", () => {
  it("proves the culprit and records the repair as not attempted without a key", async () => {
    const { sandbox } = fakeOdrepo();
    const result = await new Night(paths, { sandbox, model: { env: {} } }).start(odrepo("full"));

    expect(result.steps).toEqual(["prepare", "discover", "investigate", "doctor", "judge", "record"]);
    expect(result.state.verdict).toBe("proven");
    expect(result.state.repair).toEqual({ status: "not attempted", reason: "skipped: no key" });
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

    const night = new Night(paths, { sandbox, model: { provider }, worktrees, tirionExec });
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

describe("Night: the Doctor's second attempt", () => {
  it("gets the Judge's rejection reasons from attempt 1", async () => {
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
    const { provider } = mockModel((agent, request) => {
      if (agent === "scout") return { content: JSON.stringify({ action: "shuffle", orders: 8, reason: "look" }) };
      if (JSON.stringify(request.messages).includes("Classify the shared state")) {
        return { content: JSON.stringify({ leak: "env", explanation: "sets MAFIA" }) };
      }
      return { content: JSON.stringify({ action: "continue", reason: "go on" }) };
    });

    const result = await new Night(paths, { sandbox, model: { provider }, worktrees, tirionExec }).start(odrepo("full"));

    expect(result.state.judgement?.attempts.map((a) => a.verdict)).toEqual(["repair-rejected:integrity", "verified-locally:no-gate"]);
    expect(briefs).toHaveLength(2);
    expect(briefs[0]).not.toContain("The Judge rejected the previous attempt");
    expect(briefs[1]).toContain("The Judge rejected the previous attempt:");
    expect(briefs[1]).toContain(`- ${result.state.judgement?.attempts[0]?.reasons[0]}`);
  });
});

describe("Night: the $15 night budget", () => {
  it("makes no model calls once recorded spend reaches $15, and the deterministic path continues", async () => {
    new NightBudget(join(paths.stateDir, "spend.jsonl"), NIGHT).record("earlier", 15, "earlier cases");
    const { provider, requests } = mockModel(() => ({ content: JSON.stringify({ action: "shuffle", orders: 8, reason: "x" }) }));
    const { sandbox } = fakeOdrepo();

    const result = await new Night(paths, { sandbox, model: { provider } }).start(odrepo("full"));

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
