import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultTelemetryOff, formatEvidence, loadCaseFile, main, parseArgs, recoveryTable } from "../../src/cli.js";
import type { CaseRecord, CaseRunResult } from "../../src/workflow/night.js";
import { LEAK, VICTIM } from "./fake-sandbox.js";

describe("Omega telemetry", () => {
  const saved = process.env.OMEGA_TELEMETRY;
  afterEach(() => {
    if (saved === undefined) delete process.env.OMEGA_TELEMETRY;
    else process.env.OMEGA_TELEMETRY = saved;
  });

  it("is off by default at CLI startup", async () => {
    delete process.env.OMEGA_TELEMETRY;
    await main(["help"], () => undefined, {});
    expect(process.env.OMEGA_TELEMETRY).toBe("0");
  });

  it("leaves an explicit value alone", async () => {
    process.env.OMEGA_TELEMETRY = "1";
    await main(["help"], () => undefined, {});
    expect(process.env.OMEGA_TELEMETRY).toBe("1");

    const env: Record<string, string | undefined> = { OMEGA_TELEMETRY: "0" };
    defaultTelemetryOff(env);
    expect(env.OMEGA_TELEMETRY).toBe("0");
    const optedIn: Record<string, string | undefined> = { OMEGA_TELEMETRY: "true" };
    defaultTelemetryOff(optedIn);
    expect(optedIn.OMEGA_TELEMETRY).toBe("true");
  });
});

describe("parseArgs", () => {
  it("reads the command and its --flags", () => {
    expect(parseArgs(["investigate", "--case", "mdutils"])).toEqual({ command: "investigate", flags: { case: "mdutils" } });
    expect(parseArgs(["plug-test", "--after", "20", "--keep"])).toEqual({
      command: "plug-test",
      flags: { after: "20", keep: true },
    });
    expect(parseArgs([])).toEqual({ command: "help", flags: {} });
  });

  it("refuses a bare argument", () => {
    expect(() => parseArgs(["evidence", "mdutils"])).toThrow(/unexpected argument: mdutils/);
  });
});

describe("main", () => {
  let dir: string;
  const savedHome = process.env.OMEGA_HOME;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "mafia-cli-"));
    process.env.OMEGA_HOME = join(dir, "omega-home");
  });
  afterEach(() => {
    if (savedHome === undefined) delete process.env.OMEGA_HOME;
    else process.env.OMEGA_HOME = savedHome;
    rmSync(dir, { recursive: true, force: true });
  });
  const run = async (...argv: string[]) => {
    const lines: string[] = [];
    const code = await main(argv, (line) => lines.push(line));
    return { code, text: lines.join("\n") };
  };

  it("prints help, and fails on an unknown command", async () => {
    expect(await run("help")).toMatchObject({ code: 0, text: expect.stringContaining("npm run plug-test") });
    expect((await run("nonsense")).code).toBe(1);
  });

  it("prints the evidence of a recorded case", async () => {
    const record: CaseRecord = {
      caseId: "odrepo",
      repo: "r",
      commit: "c",
      verdict: "proven",
      victim: VICTIM,
      culprits: [LEAK],
      accomplices: [],
      evidence: [{ label: "alone", order: [VICTIM], result: "0/5 failed" }],
      investigations: [],
      leak: { leak: "skipped: no key", explanation: "no key", costUsd: 0 },
      repair: { status: "not attempted", reason: "skipped: no key" },
      updatedAt: "2026-12-20T00:00:00.000Z",
    };
    mkdirSync(join(dir, "state", "cases", "odrepo"), { recursive: true });
    writeFileSync(join(dir, "state", "cases", "odrepo", "case.json"), JSON.stringify(record));

    const { code, text } = await run("evidence", "--case", "odrepo", "--state", join(dir, "state"));

    expect(code).toBe(0);
    expect(text).toContain("Case odrepo: proven");
    expect(text).toContain("Repair       not attempted (skipped: no key)");
  });

  it("prints why a case was skipped", async () => {
    const record: CaseRecord = {
      caseId: "clashogram",
      repo: "r",
      commit: "c",
      verdict: "skipped: won't install",
      reason: "install failed (exit 1): × No solution found\nline two",
      culprits: [],
      accomplices: [],
      evidence: [],
      investigations: [],
      updatedAt: "2026-12-20T00:00:00.000Z",
    };
    mkdirSync(join(dir, "state", "cases", "clashogram"), { recursive: true });
    writeFileSync(join(dir, "state", "cases", "clashogram", "case.json"), JSON.stringify(record));

    const { text } = await run("evidence", "--case", "clashogram", "--state", join(dir, "state"));

    expect(text).toContain("Reason       install failed (exit 1): × No solution found\n             line two");
  });

  it("prints the case's notes", () => {
    const record: CaseRecord = {
      caseId: "pingouin",
      repo: "r",
      commit: "c",
      verdict: "no victims",
      notes: ["pytest plugin autoload disabled"],
      culprits: [],
      accomplices: [],
      evidence: [],
      investigations: [],
      updatedAt: "2026-12-20T00:00:00.000Z",
    };
    expect(formatEvidence(record)).toContain("Note         pytest plugin autoload disabled");
  });

  it("explains a missing case record, a missing --case and a bad --after", async () => {
    await expect(run("evidence", "--case", "odrepo", "--state", join(dir, "state"))).rejects.toThrow(/no case record for odrepo/);
    await expect(run("evidence")).rejects.toThrow(/--case <id> is required/);
    await expect(run("evidence", "--case")).rejects.toThrow(/--case needs a value/);
    await expect(run("plug-test", "--after", "0", "--state", join(dir, "state"))).rejects.toThrow(/--after/);
  });

  it("runs the night loop over the benchmark queue until it is empty", async () => {
    const benchmark = join(dir, "benchmark");
    mkdirSync(benchmark, { recursive: true });
    writeFileSync(join(benchmark, "cases.json"), "[]");
    const args = ["--hours", "6.5", "--benchmark", benchmark, "--state", join(dir, "state"), "--runs", join(dir, "runs")];

    const { code, text } = await run("night", ...args);

    expect(code).toBe(0);
    expect(text).toMatch(/Night \d{4}-\d{2}-\d{2}: window until .*\(6\.5 h\)/);
    expect(text).toContain("Stopped: queue empty. Started 0, resumed 0, finished 0.");
    expect(text).toContain(`Gazette: ${join(dir, "runs")}`);
    await expect(run("night", "--hours", "-1", "--state", join(dir, "other"))).rejects.toThrow(/--hours/);
  });

  it("has nothing to resume in an empty state directory", async () => {
    await expect(run("resume", "--state", join(dir, "state"), "--runs", join(dir, "runs"))).rejects.toThrow(/nothing to resume/);
  });

  it("reads a case file's optional subdir", () => {
    mkdirSync(join(dir, "cases"));
    writeFileSync(join(dir, "cases", "beam.json"), JSON.stringify({ repo: "r", commit: "c", python: "3.12", subdir: "sdks/python" }));
    writeFileSync(join(dir, "cases", "bad.json"), JSON.stringify({ repo: "r", commit: "c", python: "3.12", subdir: "/etc" }));
    expect(loadCaseFile("beam", join(dir, "cases"))).toEqual({ repo: "r", commit: "c", python: "3.12", subdir: "sdks/python" });
    expect(() => loadCaseFile("bad", join(dir, "cases"))).toThrow(/subdir/);
  });

  it("refuses a case file without its fields", () => {
    mkdirSync(join(dir, "cases"));
    writeFileSync(join(dir, "cases", "bad.json"), JSON.stringify({ repo: "r" }));
    expect(() => loadCaseFile("bad", join(dir, "cases"))).toThrow(/"commit" must be a string/);
  });
});

describe("loadCaseFile", () => {
  it("reads cases/mdutils.json", () => {
    expect(loadCaseFile("mdutils")).toEqual({
      repo: "https://github.com/didix21/mdutils",
      commit: "2ef859ecc1e4f1a3e24f4150c96f61180bc57ceb",
      python: "3.12",
    });
  });

  it("refuses a case id that could leave the cases directory", () => {
    expect(() => loadCaseFile("../package")).toThrow(/case id/);
  });
});

describe("formatEvidence", () => {
  it("prints the verdict and every evidence row", () => {
    const record: CaseRecord = {
      caseId: "odrepo",
      repo: "r",
      commit: "c",
      verdict: "proven",
      victim: VICTIM,
      culprits: [LEAK],
      accomplices: [],
      evidence: [
        { label: "alone", order: [VICTIM], result: "0/5 failed" },
        { label: "culprit→victim", order: [LEAK, VICTIM], result: "5/5 failed" },
        { label: "reverse", order: [VICTIM, LEAK], result: "0/1 failed" },
      ],
      investigations: [],
      updatedAt: "2026-12-20T00:00:00.000Z",
    };
    const text = formatEvidence(record);
    expect(text).toContain("Case odrepo: proven");
    expect(text).toContain(`Culprit      ${LEAK}`);
    expect(text).toMatch(/alone\s+test_b\.py::test_victim\s+0\/5 failed/);
    expect(text).toMatch(/culprit→victim\s+test_a\.py::test_leak → test_b\.py::test_victim\s+5\/5 failed/);
  });
});

describe("recoveryTable", () => {
  it("prints the spec §7.5 recovery counters", () => {
    const result = {
      runId: "workflow_run_new",
      resumedFrom: "workflow_run_7f3",
      status: "succeeded",
      steps: ["investigate"],
      experiments: { completedAtStart: 43, completed: 60, repeated: 0, interrupted: 1 },
      effects: { tirionReused: 1, duplicatePatches: 0, duplicatePrs: 0 },
      state: {
        input: { caseId: "mdutils", repo: "r", commit: "c", python: "3.12", mode: "investigate", night: "2026-12-20" },
        verdict: "proven",
        primary: 0,
        investigations: [{ victim: VICTIM, verdict: "proven", culprits: [LEAK], accomplices: ["x"], evidence: [], experiments: 3 }],
        decisions: [],
      },
    } as CaseRunResult;
    const table = recoveryTable(result);
    expect(table).toContain("Investigation recovered (resumed_from workflow_run_7f3)");
    expect(table).toMatch(/Completed experiments\s+43\s+Repeated: 0/);
    expect(table).toMatch(/Interrupted\s+1\s+\(re-run: no result had been recorded\)/);
    expect(table).toMatch(/Pending\s+17/);
    expect(table).toMatch(/Tirion calls reused\s+1\s+Duplicate patches: 0\s+Duplicate PRs: 0/);
    expect(table).toMatch(/Verdict\s+proven/);
    expect(table).toContain(`culprit ${LEAK}`);
    expect(table).toContain("accomplices x");
  });
});
