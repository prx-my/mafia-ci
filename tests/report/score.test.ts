import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli.js";
import {
  UNLABELLED_HEADING,
  evaluateNight,
  readGroundTruth,
  scoreNight,
  scoreRecords,
  renderScore,
  scoreTable,
  type GroundTruth,
} from "../../src/report/score.js";
import { appendRecord } from "../../src/store/records.js";
import type { CaseRecord } from "../../src/workflow/night.js";
import { caseRecordPath } from "../../src/workflow/steps.js";
import { NIGHT } from "./fixtures.js";

/** `text` without the first newline-terminated line that contains `marker` (string operations, no regex). */
function withoutFirstLineContaining(text: string, marker: string): string {
  const at = text.indexOf(marker);
  if (at < 0) return text;
  const end = text.indexOf("\n", at);
  if (end < 0) return text;
  const start = text.lastIndexOf("\n", at) + 1;
  return text.slice(0, start) + text.slice(end + 1);
}

const V1 = "tests/t.py::test_v1";
const V2 = "tests/t.py::test_v2";
const V3 = "tests/t.py::test_v3";
const C1 = "tests/c.py::test_c1";
const C2 = "tests/c.py::test_c2";

const truth = (id: string, over: Partial<GroundTruth> = {}): GroundTruth => ({
  id,
  repo: `https://github.com/o/${id}`,
  commit: "aaaaaaa1111111",
  victims: [],
  ...over,
});

const GROUND_TRUTH: GroundTruth[] = [
  truth("md", {
    victims: [
      { victim: V1, culprits: [C1, C2], kind: "victim" },
      { victim: V2, culprits: [C1], kind: "victim" },
      { victim: V3, culprits: [C1], kind: "victim" },
      { victim: "tests/t.py::test_self", culprits: [C1], kind: "self-polluting" },
    ],
  }),
  truth("pyro", { victims: [{ victim: V1, culprits: [V1], kind: "self-polluting" }] }),
  truth("regex", { victims: [{ victim: V1, culprits: [], kind: "not-order-dependent" }] }),
  truth("clash", { commit: "6ea9eef0000", prefix_commit: "a72123e", victims: [{ victim: V1, culprits: [C1], kind: "victim" }] }),
  truth("md-clean", { control: true }),
  truth("notrun", { victims: [{ victim: V1, culprits: [C1], kind: "victim" }] }),
];

const pair = (victim: string, culprits: string[], accomplices: string[] = []) => ({
  victim,
  verdict: "proven" as const,
  culprits,
  accomplices,
  evidence: [],
  experiments: 10,
});

const record = (caseId: string, verdict: string, investigations: CaseRecord["investigations"] = [], commit = "aaaaaaa1111111"): CaseRecord => ({
  caseId,
  repo: `https://github.com/o/${caseId}`,
  commit,
  verdict,
  culprits: [],
  accomplices: [],
  evidence: [],
  investigations,
  updatedAt: `${NIGHT}T03:00:00.000Z`,
});

const RECORDS: CaseRecord[] = [
  record("md", "repaired", [
    pair(V1, ["tests/c.py::test_other"], [C2]),
    pair(V2, ["tests/c.py::test_other"]),
    pair("tests/t.py::test_unlabelled", [C1]),
  ]),
  record("pyro", "brittle", [{ ...pair(V1, []), verdict: "brittle" }]),
  record("regex", "proven", [pair(V1, [C1])]),
  record("clash", "proven", [pair(V1, [C1])], "6ea9eef0000"),
  record("md-clean", "no victims"),
];

describe("scoreRecords", () => {
  it("scores found, wrong culprit, missed, false positive and out of scope per case and in total", () => {
    const score = scoreRecords(NIGHT, RECORDS, GROUND_TRUTH);
    const by = Object.fromEntries(score.cases.map((c) => [c.caseId, c]));
    expect(by.md).toMatchObject({ expected: "victims", found: 1, wrongCulprit: 1, missed: 1, falsePositive: 0, outOfScope: 1 });
    expect(by.md?.unlabelled).toEqual([{ victim: "tests/t.py::test_unlabelled", culprits: [C1] }]);
    expect(by.md?.victims.map((v) => [v.victim, v.result])).toEqual([
      [V1, "found"],
      [V2, "wrong culprit"],
      [V3, "missed"],
      ["tests/t.py::test_self", "out of scope"],
    ]);
    expect(by.pyro).toMatchObject({ expected: "no proven pair", outOfScope: 1, falsePositive: 0 });
    expect(by.regex).toMatchObject({ expected: "no proven pair", falsePositive: 1 });
    expect(by.clash).toMatchObject({ expected: "no proven pair", falsePositive: 1, found: 0 });
    expect(by["md-clean"]).toMatchObject({ expected: "no proven pair (clean control)", falsePositive: 0, verdict: "no victims" });
    expect(by.notrun).toMatchObject({ verdict: "not run", found: 0, missed: 0 });
    expect(score.totals).toEqual({
      cases: 5,
      notRun: 1,
      victims: 3,
      found: 1,
      wrongCulprit: 1,
      missed: 1,
      falsePositive: 2,
      outOfScope: 2,
      unlabelled: 1,
    });
    expect(score[UNLABELLED_HEADING]).toEqual([{ caseId: "md", victim: "tests/t.py::test_unlabelled", culprits: [C1] }]);
  });

  const U = "tests/t.py::test_unnamed";

  it("lists a proven pair on an unnamed test of an out-of-scope-only case as unlabelled, not a false positive", () => {
    const gt = truth("pyro", { victims: [{ victim: V1, culprits: [V1], kind: "self-polluting" }] });
    const score = scoreRecords(NIGHT, [record("pyro", "proven", [pair(U, [C1])])], [gt]);
    expect(score.cases[0]).toMatchObject({ falsePositive: 0, outOfScope: 1, unlabelled: [{ victim: U, culprits: [C1] }] });
    expect(score.totals).toMatchObject({ falsePositive: 0, unlabelled: 1 });
  });

  it("scores a proven pair on an out-of-scope label as neither a false positive nor unlabelled", () => {
    const gt = truth("pyro", { victims: [{ victim: V1, culprits: [V1], kind: "self-polluting" }] });
    const score = scoreRecords(NIGHT, [record("pyro", "proven", [pair(V1, [C1])])], [gt]);
    expect(score.cases[0]).toMatchObject({ falsePositive: 0, outOfScope: 1, unlabelled: [] });
  });

  it("counts a proven pair on a not-order-dependent or thread-timing victim as a false positive, also in a case with victims", () => {
    const gt = truth("mixed", {
      victims: [
        { victim: V1, culprits: [C1], kind: "victim" },
        { victim: V2, culprits: [], kind: "not-order-dependent" },
        { victim: V3, culprits: [], kind: "async/thread-timing" },
      ],
    });
    const score = scoreRecords(NIGHT, [record("mixed", "proven", [pair(V1, [C1]), pair(V2, [C1]), pair(V3, [C2]), pair(U, [C2])])], [gt]);
    expect(score.cases[0]).toMatchObject({
      expected: "victims",
      found: 1,
      falsePositives: [
        { victim: V2, culprits: [C1] },
        { victim: V3, culprits: [C2] },
      ],
      unlabelled: [{ victim: U, culprits: [C2] }],
    });
  });

  it("counts a proven pair on a victim labelled with no culprits as a false positive, and does not count it as a victim", () => {
    const gt = truth("fixed", { victims: [{ victim: V1, culprits: [], kind: "victim" }] });
    const score = scoreRecords(NIGHT, [record("fixed", "proven", [pair(V1, [C1])])], [gt]);
    expect(score.cases[0]).toMatchObject({ expected: "no proven pair", falsePositive: 1, missed: 0, victims: [] });
    expect(score.totals).toMatchObject({ victims: 0, falsePositive: 1, unlabelled: 0 });
  });

  it("counts any proven pair as a false positive when every label of the case is negative", () => {
    const gt = truth("beam", { victims: [{ victim: V1, culprits: [], kind: "async/thread-timing" }] });
    const score = scoreRecords(NIGHT, [record("beam", "proven", [pair(U, [C1])])], [gt]);
    expect(score.cases[0]).toMatchObject({ falsePositive: 1, unlabelled: [] });
  });

  it("counts a proven pair on an unnamed test of a control as a false positive", () => {
    const gt = truth("ctl", { control: true, victims: [{ victim: V1, culprits: [C1], kind: "victim" }] });
    const score = scoreRecords(NIGHT, [record("ctl", "proven", [pair(U, [C1])])], [gt]);
    expect(score.cases[0]).toMatchObject({ falsePositive: 1, unlabelled: [] });
  });

  it("counts a proven pair on the clean control as a false positive", () => {
    const score = scoreRecords(NIGHT, [record("md-clean", "proven", [pair(V1, [C1])])], [truth("md-clean", { control: true })]);
    expect(score.cases[0]).toMatchObject({ falsePositive: 1, falsePositives: [{ victim: V1, culprits: [C1] }] });
    expect(score.totals.falsePositive).toBe(1);
  });

  it("scores the pre-fix commit of a case with the labels", () => {
    const gt = truth("clash", { commit: "6ea9eef0000", prefix_commit: "a72123e", victims: [{ victim: V1, culprits: [C1], kind: "victim" }] });
    const score = scoreRecords(NIGHT, [record("clash", "proven", [pair(V1, [C1])], "a72123e0123456")], [gt]);
    expect(score.cases[0]).toMatchObject({ expected: "victims", found: 1, falsePositive: 0 });
  });

  it("does not score a case run at a commit the labels do not cover", () => {
    const score = scoreRecords(NIGHT, [record("md", "proven", [pair(V1, [C1])], "bbbbbbb")], [GROUND_TRUTH[0] as GroundTruth]);
    expect(score.cases[0]).toMatchObject({ verdict: "commit not labelled (bbbbbbb)", found: 0, falsePositive: 0 });
    expect(score.totals.cases).toBe(0);
  });

  it("counts every labelled victim of a case that ran without a verdict as missed", () => {
    const score = scoreRecords(NIGHT, [], [GROUND_TRUTH[0] as GroundTruth], new Set(["md"]));
    expect(score.cases[0]).toMatchObject({ verdict: "unfinished", missed: 3, outOfScope: 1 });
  });

  it("renders a table whose numbers are the score's", () => {
    const text = renderScore(scoreRecords(NIGHT, RECORDS, GROUND_TRUTH));
    expect(text).toContain(`# Benchmark score: ${NIGHT}`);
    expect(text).toMatch(/\| md \| victims \| repaired \| 1 \| 1 \| 1 \| 0 \| 1 \| 1 \|/);
    expect(text).toMatch(/\| \*\*total\*\* \|.*\| 1 \| 1 \| 1 \| 2 \| 2 \| 1 \|/);
    expect(text).toContain(`## ${UNLABELLED_HEADING}\n\n- md: \`tests/t.py::test_unlabelled\` after \`${C1}\``);
  });

  it("has an unlabelled column in the terminal table", () => {
    const [head, md] = scoreTable(scoreRecords(NIGHT, RECORDS, GROUND_TRUTH)).split("\n");
    expect(head).toMatch(/unlabelled$/);
    expect(md).toMatch(/^md .* 1$/);
  });
});

describe("scoreNight", () => {
  let dir: string;
  let paths: { stateDir: string; runsDir: string };
  let gtDir: string;
  const savedHome = process.env.OMEGA_HOME;
  const log = join("runs", `${NIGHT}.jsonl`);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "score-"));
    process.env.OMEGA_HOME = join(dir, "omega-home");
    paths = { stateDir: join(dir, "state"), runsDir: join(dir, "runs") };
    gtDir = join(dir, "benchmark", "ground-truth");
    mkdirSync(gtDir, { recursive: true });
    for (const gt of GROUND_TRUTH) writeFileSync(join(gtDir, `${gt.id}.json`), JSON.stringify(gt));
    writeFileSync(join(gtDir, "README.md"), "not json");
    appendRecord(join(dir, log), { at: `${NIGHT}T00:00:00.000Z`, event: "night-started" });
    for (const rec of RECORDS) {
      appendRecord(join(dir, log), { at: `${NIGHT}T01:00:00.000Z`, event: "case-started", caseId: rec.caseId, source: "benchmark" });
      appendRecord(join(dir, log), { at: `${NIGHT}T02:00:00.000Z`, event: "case", caseId: rec.caseId, verdict: rec.verdict });
      const file = caseRecordPath(paths.stateDir, rec.caseId);
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, JSON.stringify(rec));
    }
  });
  afterEach(() => {
    if (savedHome === undefined) delete process.env.OMEGA_HOME;
    else process.env.OMEGA_HOME = savedHome;
    rmSync(dir, { recursive: true, force: true });
  });
  const endNight = () => appendRecord(join(dir, log), { at: `${NIGHT}T06:00:00.000Z`, event: "night-finished", stopReason: "queue empty" });

  it("refuses while the night is open and never reads the ground truth", async () => {
    let read = 0;
    await expect(
      scoreNight(paths, NIGHT, gtDir, {
        readGroundTruth: (d) => (read++, readGroundTruth(d)),
      }),
    ).rejects.toThrow(/still open/);
    expect(read).toBe(0);
    expect(existsSync(join(paths.runsDir, NIGHT, "score.json"))).toBe(false);
  });

  it("scores the ended night from its recorded verdicts and writes score.json and score.md", async () => {
    endNight();
    const { score, json, markdown } = await scoreNight(paths, NIGHT, gtDir);
    expect(score.totals).toMatchObject({ found: 1, wrongCulprit: 1, missed: 1, falsePositive: 2, notRun: 1 });
    expect(JSON.parse(readFileSync(json, "utf8")).totals).toEqual(score.totals);
    expect(JSON.parse(readFileSync(json, "utf8"))[UNLABELLED_HEADING]).toEqual([
      { caseId: "md", victim: "tests/t.py::test_unlabelled", culprits: [C1] },
    ]);
    expect(readFileSync(markdown, "utf8")).toContain(`## ${UNLABELLED_HEADING}`);
    expect(readFileSync(markdown, "utf8")).toContain("| md-clean |");
  });

  it("drops only the first newline-terminated line that contains the marker", () => {
    expect(withoutFirstLineContaining("a\nxMx\nb\nM\n", "M")).toBe("a\nb\nM\n");
    expect(withoutFirstLineContaining("a\nM", "M")).toBe("a\nM");
    expect(withoutFirstLineContaining("a\nb\n", "M")).toBe("a\nb\n");
  });

  it("ignores a case record whose case did not finish this night", async () => {
    const before = readFileSync(join(dir, log), "utf8");
    const after = withoutFirstLineContaining(before, '"event":"case","caseId":"regex"');
    expect(after.split("\n")).toHaveLength(before.split("\n").length - 1);
    expect(after).not.toContain('"event":"case","caseId":"regex"');
    writeFileSync(join(dir, log), after);
    endNight();
    const { score } = await scoreNight(paths, NIGHT, gtDir);
    expect(score.cases.find((c) => c.caseId === "regex")).toMatchObject({ verdict: "unfinished", falsePositive: 0 });
  });

  it("writes eval.json beside score.json and score.md, which stay what scoreRecords and renderScore give", async () => {
    endNight();
    const { json, markdown, evaluation, evalFile } = await scoreNight(paths, NIGHT, gtDir);
    const expected = scoreRecords(NIGHT, RECORDS, readGroundTruth(gtDir));
    expect(readFileSync(json, "utf8")).toBe(`${JSON.stringify(expected, null, 2)}\n`);
    expect(readFileSync(markdown, "utf8")).toBe(renderScore(expected));
    expect(evalFile).toBe(join(paths.runsDir, NIGHT, "eval.json"));
    const written = JSON.parse(readFileSync(evalFile, "utf8"));
    expect(written.summary).toEqual(evaluation.summary);
    expect(written.summary.scores.culpritFound).toMatchObject({ count: 3, mean: 1 / 3 });
  });

  it("is the score command, which also adds the score to a written Gazette", async () => {
    const lines: string[] = [];
    const run = (...argv: string[]) => main([...argv, "--state", paths.stateDir, "--runs", paths.runsDir, "--benchmark", join(dir, "benchmark")], (l) => lines.push(l), {});
    await expect(run("score", "--night", NIGHT)).rejects.toThrow(/still open/);
    endNight();
    expect(await run("gazette")).toBe(0);
    lines.length = 0;
    expect(await run("score", "--night", NIGHT)).toBe(0);
    const text = lines.join("\n");
    expect(text).toContain("md-clean");
    expect(text).toContain(join(paths.runsDir, NIGHT, "score.md"));
    const gazette = readFileSync(join(paths.runsDir, NIGHT, "gazette.md"), "utf8");
    expect(gazette).toContain(
      "Score against known answers: found 1 of 3 known failing tests; missed: 1; blamed the wrong test: 1; false alarms: 2; outside what Mafia CI checks: 2",
    );
  });
});

describe("evaluateNight", () => {
  const savedHome = process.env.OMEGA_HOME;
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "eval-"));
    process.env.OMEGA_HOME = join(dir, "omega-home");
  });
  afterEach(() => {
    if (savedHome === undefined) delete process.env.OMEGA_HOME;
    else process.env.OMEGA_HOME = savedHome;
    rmSync(dir, { recursive: true, force: true });
  });

  /** The sum of one key's scores over the run (mean × count). */
  const total = (summary: { count: number; mean: number } | undefined) => Math.round((summary?.mean ?? 0) * (summary?.count ?? 0));

  it("agrees with scoreRecords' totals on culpritFound and noFalsePositive", async () => {
    const unfinished = new Set(["notrun"]);
    for (const [records, finished] of [
      [RECORDS, new Set<string>()],
      [RECORDS.filter((r) => r.caseId !== "regex"), new Set(["regex"])],
      [[], unfinished],
    ] as const) {
      const score = scoreRecords(NIGHT, records, GROUND_TRUTH, finished);
      const { summary, results } = await evaluateNight(NIGHT, records, GROUND_TRUTH, finished);
      expect(summary).toMatchObject({ total: GROUND_TRUTH.length, failed: 0, evaluatorErrors: {} });
      expect(results.map((row) => row.example.input)).toEqual(GROUND_TRUTH.map((gt) => gt.id));
      const found = summary.scores.culpritFound;
      expect(found?.count ?? 0).toBe(score.totals.victims);
      expect(total(found)).toBe(score.totals.found);
      const clean = summary.scores.noFalsePositive;
      expect(clean?.count ?? 0).toBe(score.totals.cases);
      expect(total(clean)).toBe(score.cases.filter((c) => c.expected !== "not scored" && c.falsePositive === 0).length);
    }
  });

  it("scores each labelled victim of the case, leaving out-of-scope victims out", async () => {
    const { results } = await evaluateNight(NIGHT, RECORDS, GROUND_TRUTH);
    const md = results.find((row) => row.example.input === "md");
    expect(md?.output).toMatchObject({ verdict: "repaired", commit: "aaaaaaa1111111" });
    expect(md?.scores).toEqual([
      { key: "culpritFound", score: 1, comment: `${V1}: found` },
      { key: "culpritFound", score: 0, comment: `${V2}: wrong culprit` },
      { key: "culpritFound", score: 0, comment: `${V3}: missed` },
      { key: "noFalsePositive", score: 1 },
    ]);
    expect(results.find((row) => row.example.input === "regex")?.scores).toEqual([{ key: "noFalsePositive", score: 0 }]);
    expect(results.find((row) => row.example.input === "notrun")).toMatchObject({ output: null, scores: [] });
  });
});

describe("the committed benchmark", () => {
  const benchmark = join(import.meta.dirname, "..", "..", "benchmark");

  it("has valid ground truth for every benchmark case and control", () => {
    const gt = new Map(readGroundTruth(join(benchmark, "ground-truth")).map((g) => [g.id, g]));
    const cases = JSON.parse(readFileSync(join(benchmark, "cases.json"), "utf8")) as { id: string; commit: string }[];
    const controls = JSON.parse(readFileSync(join(benchmark, "controls.json"), "utf8")) as { id: string; commit: string }[];
    for (const c of [...cases, ...controls]) expect(gt.get(c.id)?.commit, c.id).toBe(c.commit);
    expect(cases.map((c) => c.id)).not.toContain("mdutils-clean");
  });

  it("has the mdutils fix commit as the clean control, expecting no proven pair", () => {
    const controls = JSON.parse(readFileSync(join(benchmark, "controls.json"), "utf8")) as { id: string; repo: string; commit: string }[];
    expect(controls).toContainEqual({ id: "mdutils-clean", repo: "https://github.com/didix21/mdutils", commit: "5a701281b906f794b0317c24f828bc79e20f2796" });
    const clean = readGroundTruth(join(benchmark, "ground-truth")).find((g) => g.id === "mdutils-clean");
    expect(clean).toMatchObject({ control: true, victims: [] });
    expect(clean?.notes).toBeTruthy();
  });
});

describe("readGroundTruth", () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "gt-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("rejects an unknown kind", () => {
    writeFileSync(join(dir, "x.json"), JSON.stringify(truth("x", { victims: [{ victim: V1, culprits: [], kind: "odd" as "victim" }] })));
    expect(() => readGroundTruth(dir)).toThrow(/x\.json.*unknown kind "odd"/);
  });
});
