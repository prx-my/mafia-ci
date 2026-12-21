import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AWAITING_REVIEW,
  awaitsReview,
  buildGazette,
  caseProseOf,
  reviewedCases,
  checkCaseProse,
  checkProse,
  latestNight,
  loadNight,
  numbersIn,
  renderGazette,
  unknownNumbers,
  writeProse,
  type CaseProse,
  type GazetteCase,
  type NightData,
} from "../../src/report/gazette.js";
import { appendRecord } from "../../src/store/records.js";
import { caseRecordPath } from "../../src/workflow/steps.js";
import { mockModel } from "../agents/mock-model.js";
import { NIGHT, nightLog, nightRecords } from "./fixtures.js";
import { smokeFacts } from "./smoke-fixture.js";

/**
 * Numbers in rendered text that the facts do not contain, other than the lengths of collapsed
 * orders ("Original order · 4 tests"), which are counted from the facts' evidence.
 */
const unknownRendered = (text: string, facts: ReturnType<typeof buildGazette>) => {
  const orderLengths = new Set(facts.cases.flatMap((c) => c.evidence.map((row) => String(row.order.length))));
  return unknownNumbers(text, facts).filter((n) => !orderLengths.has(n));
};

const night = (over: Partial<NightData> = {}): NightData => ({
  night: NIGHT,
  log: nightLog(),
  cases: nightRecords(),
  experiments: 412,
  repeated: 0,
  spendUsd: 3.25,
  ...over,
});

describe("buildGazette", () => {
  it("counts the night from the recorded facts", () => {
    const facts = buildGazette(night());
    expect(facts.night).toBe(NIGHT);
    expect(facts.counts).toEqual({
      experiments: 412,
      cases: 7,
      proven: 3,
      repaired: 1,
      verifiedLocally: 1,
      rejected: 1,
      inconclusive: 1,
      brittle: 1,
      skippedInstalls: 1,
      unfinished: 1,
      crashRecoveries: 1,
      repeated: 0,
      costUsd: 3.25,
    });
    expect(facts.cases.map((c) => c.caseId)).toEqual(["mdutils", "localonly", "odrepo", "flaky", "brit", "broken", "crashed"]);
    expect(facts.cases.find((c) => c.caseId === "crashed")).toMatchObject({ verdict: "failed", reasons: ["docker died"] });
    expect(facts.cases[0]).toMatchObject({ pr: { number: 42 }, gate: "OK", checks: { passed: 2, total: 2 }, attempts: 1 });
  });

  it("lists rejections, failures and repaired cases whose PR is still open as needing attention, and nothing else", () => {
    const facts = buildGazette(night());
    expect(facts.needsAttention.map((item) => item.caseId)).toEqual(["mdutils", "odrepo", "crashed"]);
    expect(facts.needsAttention[0]).toEqual({
      caseId: "mdutils",
      reason: AWAITING_REVIEW,
      pr: { number: 42, url: "https://github.com/prx-my/mdutils-mafia/pull/42" },
    });
    expect(facts.needsAttention[1]?.reason).toContain("quality gate ERROR");
  });

  it("stops listing a repaired case once a morning review merged or closed its PR", () => {
    const review = (action: string, ok: boolean) => ({ at: `${NIGHT}T08:00:00.000Z`, event: "review", action, caseId: "mdutils", ok });
    const listed = (extra: Record<string, unknown>[]) => buildGazette(night({ log: [...nightLog(), ...extra] })).needsAttention.map((i) => i.caseId);
    expect(listed([review("approve", true)])).toEqual(["odrepo", "crashed"]);
    expect(listed([review("reject", true)])).toEqual(["odrepo", "crashed"]);
    // A failed press or an evidence request leaves the PR open: still waiting.
    expect(listed([review("approve", false), review("evidence", true)])).toEqual(["mdutils", "odrepo", "crashed"]);
  });

  it("pins the rule: a repaired case with an open PR needs a human, without one it does not", () => {
    const pr = { number: 9, url: "https://example.test/pull/9" };
    expect(awaitsReview({ caseId: "a", verdict: "repaired", pr })).toBe(true);
    expect(awaitsReview({ caseId: "a", verdict: "repaired", pr }, new Set(["a"]))).toBe(false);
    expect(awaitsReview({ caseId: "a", verdict: "repaired" })).toBe(false);
    expect(awaitsReview({ caseId: "a", verdict: "verified-locally:no-gate", pr })).toBe(false);
    expect(reviewedCases([{ event: "review", action: "approve", ok: true }, { event: "case", caseId: "b" }])).toEqual(new Set());
  });

  it("lists the cases strongest first, keeping the night's order within a rank", () => {
    const records = nightRecords();
    const pick = (id: string, caseId: string) => ({ ...records.find((r) => r.caseId === id)!, caseId });
    const ids = ["skipped", "proven", "novictims", "repaired"];
    const cases = [
      pick("broken", "skipped"),
      pick("odrepo", "proven"),
      { ...pick("flaky", "novictims"), verdict: "no victims" },
      pick("mdutils", "repaired"),
    ];
    const log = ids.map((caseId, i) => ({ at: `${NIGHT}T01:0${i}:00.000Z`, event: "case", caseId, verdict: "x" }));
    expect(buildGazette(night({ cases, log })).cases.map((c) => c.caseId)).toEqual(["repaired", "proven", "skipped", "novictims"]);
  });

  it("ignores a case record whose case did not finish this night", () => {
    const log = nightLog().filter((line) => !(line.event === "case" && line.caseId === "flaky"));
    const facts = buildGazette(night({ log }));
    expect(facts.cases.find((c) => c.caseId === "flaky")?.verdict).toBe("open");
    expect(facts.counts.inconclusive).toBe(0);
    expect(facts.counts.unfinished).toBe(2);
  });
});

describe("the benchmark score in the Gazette", () => {
  const score = { cases: 9, notRun: 0, victims: 11, found: 8, wrongCulprit: 1, missed: 2, falsePositive: 0, outOfScope: 13, unlabelled: 0 };

  it("adds the score line from the facts when the night was scored", () => {
    const facts = buildGazette(night({ score }));
    expect(facts.score).toEqual(score);
    const text = renderGazette(facts);
    expect(text).toContain(
      "- Score against known answers: found 8 of 11 known failing tests; missed: 2; blamed the wrong test: 1; false alarms: 0; outside what Mafia CI checks: 13",
    );
    expect(unknownRendered(text, facts)).toEqual([]);
  });

  it("has no score line before the night is scored", () => {
    const facts = buildGazette(night());
    expect(facts).not.toHaveProperty("score");
    expect(renderGazette(facts)).not.toContain("Score against known answers");
  });
});

describe("renderGazette", () => {
  it("prints only numbers that appear in the facts", () => {
    const facts = buildGazette(night());
    const text = renderGazette(facts);
    expect(numbersIn(text).length).toBeGreaterThan(10);
    expect(unknownRendered(text, facts)).toEqual([]);
    expect(text).toContain("$3.25");
    expect(text).toContain("412");
  });

  it("has a Needs a human section when any repair is rejected", () => {
    const text = renderGazette(buildGazette(night()));
    expect(text).toContain("## Needs a human · 3 cases");
    expect(text).toMatch(/Needs a human[\s\S]*odrepo/);
    expect(text).toContain("- **mdutils**: Approve or reject the fix. [Pull request #42](https://github.com/prx-my/mdutils-mafia/pull/42)");
  });

  it("has no Needs a human section on a clean night", () => {
    const clean = nightRecords().filter((record) => !record.verdict.startsWith("repair-rejected"));
    const log = nightLog().filter((line) => line.caseId !== "odrepo" && line.caseId !== "crashed");
    // Until the repaired case's PR is merged, it still needs a human.
    expect(renderGazette(buildGazette(night({ cases: clean, log })))).toContain("## Needs a human · 1 case");
    const merged = [...log, { at: `${NIGHT}T08:00:00.000Z`, event: "review", action: "approve", caseId: "mdutils", ok: true }];
    const text = renderGazette(buildGazette(night({ cases: clean, log: merged })));
    expect(text).not.toContain("Needs a human");
  });

  it("puts accepted prose around the facts", () => {
    const facts = buildGazette(night());
    const text = renderGazette(facts, { headline: "One leak caught red-handed", intro: "The crew worked all night.", signoff: "Coffee is on the Judge." });
    expect(text).toContain("One leak caught red-handed");
    expect(text).toContain("Coffee is on the Judge.");
    expect(text).not.toContain("By dawn");
    expect(unknownRendered(text, facts)).toEqual([]);
  });

  it("leads with the offline headline and intro when there is no prose", () => {
    const text = renderGazette(smokeFacts());
    expect(text).toContain(
      "**By dawn, 3 failing tests had a proven cause.**\n\nMafia CI ran tests 813 times across 13 projects. 1 fix was checked on this machine and awaits SonarQube review. 2 fixes were rejected. 3 runs stopped before reaching a result.",
    );
    expect(text).toContain("_Some tests only fail when another test runs before them");
  });

  it("reads like a newspaper: friendly verdicts, short reasons, results in words", () => {
    const facts = smokeFacts();
    const before = JSON.stringify(facts);
    const text = renderGazette(facts);
    expect(JSON.stringify(facts)).toBe(before);
    expect(text).toContain("### mdutils: Fixed, awaiting review\n");
    expect(text).toContain('Raw verdict: <code>verified-locally:no-gate</code>');
    expect(text).toContain(`- **beam**: The tests couldn't start: the Python package "google" isn't installed.`);
    expect(text).toContain("- **pyro5**: The fix made testGetInterface fail when the tests ran in a new random order (seed 9).");
    expect(text).toContain("- **breathe**: The fix made 2 other tests fail: test_loading and test_reloading.");
    expect(text).toContain("- test_create_md_file failed 5 out of 5 times in the original run of 98 tests.");
    expect(text).toContain("- Failing test: `tests/test_mdutils.py::TestMdUtils::test_create_md_file`");
    expect(text).not.toContain("Leak");
    expect(text).not.toMatch(/(?<!\d)\d+\/\d+ failed/);
    expect(text).not.toContain("conftest.py:26");
    expect(text).not.toContain("test_case_17");
    for (const line of text.split("\n")) expect(line.length).toBeLessThanOrEqual(200);
    expect(text).toMatchSnapshot();
  });
});

describe("numbers", () => {
  it("finds integers and decimals", () => {
    expect(numbersIn("5/5 failed, $3.25 and 2ef859e")).toEqual(["5", "5", "3.25", "2", "859"]);
  });

  it("flags a number the facts do not have", () => {
    const facts = buildGazette(night());
    expect(unknownNumbers("We ran 413 experiments for $3.250", facts)).toEqual(["413"]);
  });

  it("refuses prose that changes or adds a number", () => {
    const facts = buildGazette(night());
    expect(checkProse({ headline: "1 repaired", intro: "412 experiments", signoff: "bye" }, facts)).toBeUndefined();
    expect(checkProse({ headline: "13 repaired", intro: "x", signoff: "y" }, facts)).toMatch(/13/);
  });
});

describe("writeProse", () => {
  const prose = { headline: "The culprit confessed", intro: "412 experiments later, one repair waits for you.", signoff: "Good morning." };

  it("calls no model without a key", async () => {
    expect(await writeProse(buildGazette(night()), { env: {} })).toEqual({ costUsd: 0, note: "skipped: no key" });
  });

  it("keeps prose whose numbers all come from the facts", async () => {
    const { provider, requests } = mockModel(() => ({ content: JSON.stringify(prose) }));
    const result = await writeProse(buildGazette(night()), { provider });
    expect(result.prose).toEqual(prose);
    expect(result.costUsd).toBeGreaterThanOrEqual(0);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.text).toContain("412");
  });

  it("drops prose that invents a number", async () => {
    const { provider } = mockModel(() => ({ content: JSON.stringify({ ...prose, intro: "We ran 9000 experiments." }) }));
    const result = await writeProse(buildGazette(night()), { provider });
    expect(result.prose).toBeUndefined();
    expect(result.note).toMatch(/9000/);
  });

  const story = (caseId: string, extra: Partial<CaseProse> = {}): CaseProse => ({
    caseId,
    headline: "A changed folder trips up a test",
    deck: "One test moved the working folder. The next one could not find its file.",
    story: ["Run alone, the test passed 5 times.", "Run right after the file test, it failed."],
    fix: "Tirion made the first test move back.",
    ...extra,
  });

  it("asks for the case prose in the same call, and drops a case's prose with a wrong number or an insider word, for that case only", async () => {
    const cases = [story("mdutils"), story("odrepo", { deck: "It failed 77 times." }), story("localonly", { story: ["The culprit ran first.", "Then it failed."] }), story("ghost")];
    const { provider, requests } = mockModel(() => ({ content: JSON.stringify({ ...prose, cases }) }));
    const result = await writeProse(buildGazette(night()), { provider });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.text).toContain("newspaper words for each case");
    expect(result.prose?.headline).toBe(prose.headline);
    expect(result.prose?.cases).toEqual([story("mdutils")]);
  });

  it("checks one case's prose against that case's facts only", () => {
    const facts = buildGazette(night());
    const mdutils = facts.cases.find((c) => c.caseId === "mdutils") as GazetteCase;
    expect(checkCaseProse(story("mdutils"), mdutils)).toBeUndefined();
    // 412 is in the night's facts but not in the case.
    expect(checkCaseProse(story("mdutils", { deck: "After 412 runs, the answer." }), mdutils)).toMatch(/412/);
    expect(checkCaseProse(story("mdutils", { fix: "SonarQube liked it." }), mdutils)).toMatch(/insider/);
    expect(checkCaseProse(story("mdutils", { story: ["Only one paragraph."] }), mdutils)).toMatch(/paragraphs/);
    expect(caseProseOf({ ...prose, cases: [story("mdutils")] }, mdutils)).toEqual(story("mdutils"));
    expect(caseProseOf({ ...prose, cases: [story("mdutils", { headline: "The victim was 9" })] }, mdutils)).toBeUndefined();
    expect(caseProseOf(prose, mdutils)).toBeUndefined();
  });
});

describe("loadNight", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "gazette-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("reads the runs log, the case records, this night's experiments and its spend", () => {
    const stateDir = join(dir, "state");
    const runsDir = join(dir, "runs");
    for (const line of nightLog()) appendRecord(join(runsDir, `${NIGHT}.jsonl`), line);
    for (const record of nightRecords()) {
      const file = caseRecordPath(stateDir, record.caseId);
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, JSON.stringify(record));
    }
    const spec = { repo: "r", commit: "c", patchHash: "none", order: ["t"], envHash: "e" };
    for (const [key, replicate] of [["k1", 0], ["k2", 1], ["k3", 2]] as const) {
      appendRecord(join(stateDir, "experiments.jsonl"), { key, spec: { ...spec, replicate }, result: { outcomes: {}, durationMs: 1, logPath: "l" } });
    }
    // k1 and k2 ran this night; k0 the night before; k4 was cut off by a crash (no result).
    appendRecord(join(stateDir, "inflight.jsonl"), { key: "k0", at: "2026-12-19T01:00:00.000Z" });
    appendRecord(join(stateDir, "inflight.jsonl"), { key: "k1", at: `${NIGHT}T00:05:00.000Z` });
    appendRecord(join(stateDir, "inflight.jsonl"), { key: "k2", at: `${NIGHT}T00:06:00.000Z` });
    appendRecord(join(stateDir, "inflight.jsonl"), { key: "k4", at: `${NIGHT}T00:07:00.000Z` });
    appendRecord(join(stateDir, "spend.jsonl"), { night: NIGHT, key: "a", usd: 1.5, what: "tirion", at: "x" });
    appendRecord(join(stateDir, "spend.jsonl"), { night: "2026-12-19", key: "b", usd: 9, what: "tirion", at: "x" });

    const data = loadNight({ stateDir, runsDir }, NIGHT);

    expect(data.experiments).toBe(2);
    expect(data.repeated).toBe(0);
    expect(data.spendUsd).toBe(1.5);
    expect(data.cases.map((c) => c.caseId).sort((a, b) => a.localeCompare(b))).toEqual(["brit", "broken", "flaky", "localonly", "mdutils", "odrepo"]);
    expect(data.log).toHaveLength(nightLog().length);
  });

  it("names the latest night in the runs directory", () => {
    const runsDir = join(dir, "runs");
    expect(latestNight(runsDir)).toBeUndefined();
    mkdirSync(runsDir);
    for (const name of ["2026-12-19.jsonl", "2026-12-20.jsonl", "notes.txt"]) writeFileSync(join(runsDir, name), "");
    expect(latestNight(runsDir)).toBe("2026-12-20");
  });
});
