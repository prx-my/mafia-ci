import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderCasePage } from "../../src/report/case-page.js";
import { buildGazette, loadNight, type GazetteCase } from "../../src/report/gazette.js";
import { clockTime, nightLog, repeatKey, type RunTimes } from "../../src/report/night-log.js";
import { Night } from "../../src/workflow/night.js";
import { fakeOdrepo } from "../workflow/fake-sandbox.js";
import { ccCase } from "./cookiecutter-night.js";

const ROOT = mkdtempSync(join(tmpdir(), "gazette-log-"));
const savedTz = process.env.TZ;
beforeAll(() => {
  // The log prints the machine's clock; pin it for the expectations.
  process.env.TZ = "UTC";
});
afterAll(() => {
  if (savedTz === undefined) delete process.env.TZ;
  else process.env.TZ = savedTz;
  rmSync(ROOT, { recursive: true, force: true });
});

const T = (hhmm: string) => `2026-12-20T${hhmm}:00.000Z`;
const step = (nodeId: string, start: string, end: string) => ({ nodeId, status: "succeeded", startedAt: T(start), endedAt: T(end) });
const cc = (): GazetteCase => ccCase(join(ROOT, "cc"));
const lines = (c: GazetteCase, log: Record<string, unknown>[], runs: RunTimes[], repeats?: Record<string, number>) =>
  nightLog(c, log, runs, repeats).map((l) => `${clockTime(l.at) as string} · ${l.text}`);

const FULL: RunTimes = {
  id: "run-1",
  status: "succeeded",
  startedAt: T("22:01"),
  endedAt: T("22:53"),
  steps: [step("prepare", "22:01", "22:05"), step("discover", "22:05", "22:14"), step("investigate", "22:14", "22:31"), step("doctor", "22:31", "22:40"), step("judge", "22:40", "22:52"), step("record", "22:52", "22:53")],
  checkpoints: [],
};
const START = { at: T("22:01"), event: "started", runId: "run-1", caseId: "cookiecutter", mode: "full" };

describe("the night's log (A2)", () => {
  it("gives one timed line per step that ran, from the stored run", () => {
    expect(lines(cc(), [START], [FULL])).toEqual([
      "22:14 · The Scout found the failing test",
      "22:31 · The Detective proved which test broke it",
      "22:40 · The Doctor wrote the fix",
      "22:52 · The Judge ruled: 8 of 8 passed",
    ]);
  });

  it("reads a step's time from its checkpoint when the step has no end time", () => {
    const run: RunTimes = {
      ...FULL,
      steps: FULL.steps.map((s) => (s.nodeId === "investigate" ? { nodeId: s.nodeId, status: s.status } : s)),
      checkpoints: [{ createdAt: T("22:32"), completedNodeIds: ["investigate"] }],
    };
    expect(lines(cc(), [START], [run])[1]).toBe("22:32 · The Detective proved which test broke it");
  });

  it("leaves out a line whose time can't be read, and every line without the case's run", () => {
    const run: RunTimes = { ...FULL, steps: FULL.steps.map((s) => (s.nodeId === "doctor" ? { ...s, endedAt: "not a time" } : s)) };
    expect(lines(cc(), [START], [run])).toEqual([
      "22:14 · The Scout found the failing test",
      "22:31 · The Detective proved which test broke it",
      "22:52 · The Judge ruled: 8 of 8 passed",
    ]);
    expect(nightLog(cc(), [START], [])).toEqual([]);
    expect(nightLog(cc(), [], [FULL])).toEqual([]);
    expect(nightLog({ ...cc(), caseId: "other" }, [START], [FULL])).toEqual([]);
  });

  it("says why the Doctor's fix was rejected", () => {
    const rejected = { ...cc(), verdict: "repair-rejected:repro-after", reasons: ["repro-after: 2/5 failed after the patch"] };
    expect(lines(rejected, [START], [FULL])[2]).toMatch(/^22:40 · The Doctor’s fix was rejected: [a-z]/);
  });

  describe("an interrupted run", () => {
    const killed: RunTimes = {
      id: "run-1",
      status: "waiting",
      startedAt: T("02:40"),
      endedAt: T("03:06"),
      steps: [step("prepare", "02:40", "02:44"), step("discover", "02:44", "02:49"), step("investigate", "02:49", "03:06")],
      checkpoints: [
        { createdAt: T("02:44"), completedNodeIds: ["prepare"] },
        { createdAt: T("02:49"), completedNodeIds: ["discover"] },
        { createdAt: T("03:06"), completedNodeIds: ["investigate"] },
      ],
      heartbeatAt: T("03:12"),
    };
    const resumed: RunTimes = {
      id: "run-2",
      status: "succeeded",
      startedAt: T("03:13"),
      endedAt: T("03:35"),
      steps: [...killed.steps, step("doctor", "03:13", "03:22"), step("judge", "03:22", "03:34"), step("record", "03:34", "03:35")],
      checkpoints: [],
    };
    const log = [
      { at: T("02:40"), event: "started", runId: "run-1", caseId: "cookiecutter", mode: "full" },
      { at: T("03:13"), event: "resumed", runId: "run-2", resumed_from: "run-1", caseId: "cookiecutter", mode: "full" },
    ];
    const c = cc();

    it("adds the knock-out at the last heartbeat and the return at the resumed run's first step", () => {
      expect(lines(c, log, [killed, resumed], { [repeatKey(c.repo, c.commit)]: 0 })).toEqual([
        "02:49 · The Scout found the failing test",
        "03:06 · The Detective proved which test broke it",
        "03:12 · The night shift was knocked out",
        "03:13 · Back on the case at step 4 of 6; no test was repeated",
        "03:22 · The Doctor wrote the fix",
        "03:34 · The Judge ruled: 8 of 8 passed",
      ]);
    });

    it("says no test was repeated only when the experiment store shows 0 repeats for the case", () => {
      expect(lines(c, log, [killed, resumed], { [repeatKey(c.repo, c.commit)]: 2 })).toContain("03:13 · Back on the case at step 4 of 6");
      expect(lines(c, log, [killed, resumed])).toContain("03:13 · Back on the case at step 4 of 6");
      expect(lines(c, log, [killed, resumed], { "other@repo": 0 })).toContain("03:13 · Back on the case at step 4 of 6");
    });

    it("uses the last checkpoint without a heartbeat, and leaves the knock-out out without either", () => {
      const noBeat: RunTimes = { ...killed, heartbeatAt: undefined } as RunTimes;
      delete noBeat.heartbeatAt;
      expect(lines(c, log, [noBeat, resumed])).toContain("03:06 · The night shift was knocked out");
      const nothing = lines(c, log, [resumed]);
      expect(nothing.some((l) => l.includes("knocked out"))).toBe(false);
      expect(nothing).toContain("03:13 · Back on the case at step 4 of 6");
    });
  });
});

describe("the night's log on page A2", () => {
  it("prints the log under the Detective's table, before the Doctor's save", () => {
    const c = { ...cc(), log: nightLog(cc(), [START], [FULL]) };
    const html = renderCasePage({ case: c, night: "2026-12-20" });
    expect(html).toContain(
      '<section class="nightlog" aria-labelledby="log">\n<h3 id="log">The night’s log</h3>\n<div class="plain"><ol>\n<li><time datetime="2026-12-20T22:14:00.000Z">22:14</time><i aria-hidden="true">·</i><span>The Scout found the failing test</span></li>',
    );
    const at = (mark: string) => html.indexOf(mark);
    expect(at("<table")).toBeLessThan(at('<section class="nightlog"'));
    expect(at('<section class="nightlog"')).toBeLessThan(at('<section class="repair"'));
  });

  it("has no log section when no time could be read", () => {
    expect(renderCasePage({ case: cc(), night: "2026-12-20" })).not.toContain("nightlog\"");
  });
});

describe("the night's log from a real run store", () => {
  it("reads the step times Omega stored for the case's run", async () => {
    const dir = mkdtempSync(join(ROOT, "night-"));
    const savedHome = process.env.OMEGA_HOME;
    process.env.OMEGA_HOME = join(dir, "omega-home");
    try {
      const paths = { stateDir: join(dir, "state"), runsDir: join(dir, "runs") };
      const night = new Night(paths, { sandbox: fakeOdrepo().sandbox, model: { env: {} } });
      const result = await night.start({ caseId: "odrepo", repo: "file:///fixtures/odrepo", commit: "abc123", python: "3.12", mode: "investigate", night: "2026-12-20" });
      expect(result.state.verdict).toBe("proven");
      // The investigate workflow has no record step: log the case as the full one does.
      appendFileSync(join(paths.runsDir, "2026-12-20.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), event: "case", caseId: "odrepo", verdict: "proven" })}\n`);

      const data = loadNight(paths, "2026-12-20");
      expect(data.runs?.map((run) => run.id)).toEqual([result.runId]);
      expect(data.repeats).toEqual({ [repeatKey("file:///fixtures/odrepo", "abc123")]: 0 });
      const stored = await night.runs.get(result.runId);
      const ended = (id: string) => stored?.run.steps.find((s) => s.nodeId === id)?.endedAt;
      const log = buildGazette(data).cases[0]?.log;
      expect(log).toEqual([
        { at: ended("discover"), kind: "scout", text: "The Scout found the failing test" },
        { at: ended("investigate"), kind: "detective", text: "The Detective proved which test broke it" },
      ]);
    } finally {
      if (savedHome === undefined) delete process.env.OMEGA_HOME;
      else process.env.OMEGA_HOME = savedHome;
    }
  }, 60_000);
});
