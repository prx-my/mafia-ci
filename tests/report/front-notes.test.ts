import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkSentence, diffClass } from "../../src/report/case-page.js";
import { STALE_ASSETS, copyNightAssets, renderGazettePage, type LooseFacts } from "../../src/report/gazette-page.js";
import type { GazetteCase } from "../../src/report/gazette.js";
import { caseWords } from "../../src/report/newspaper.js";
import { CC_CHECKS, CC_CULPRIT, CC_VICTIM, ccCase, ccFacts, writeCcNight } from "./cookiecutter-night.js";

const ROOT = mkdtempSync(join(tmpdir(), "gazette-fixes-"));
const savedTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "UTC";
});
afterAll(() => {
  if (savedTz === undefined) delete process.env.TZ;
  else process.env.TZ = savedTz;
  rmSync(ROOT, { recursive: true, force: true });
});

/** The "What went wrong" box's paragraphs. */
const wrong = (html: string) => {
  const from = html.indexOf('<section class="corrections"');
  if (from < 0) return undefined;
  const box = html.slice(from, html.indexOf("</section>", from));
  return [...box.matchAll(/<p>(.*?)<\/p>/g)].map((m) => m[1]);
};
const base = (overrides: Partial<GazetteCase>): Partial<GazetteCase> => ({
  repo: `https://github.com/acme/${overrides.caseId as string}`,
  commit: "abc1234",
  culprits: [],
  accomplices: [],
  evidence: [],
  attempts: 0,
  reasons: [],
  ...overrides,
});

describe("A1: what needs a human", () => {
  const html = readFileSync(join(writeCcNight(join(ROOT, "cc")), "index.html"), "utf8");

  it("opens with the local patch to review, linked to the case's fix", () => {
    expect(html).toContain(
      '<div class="edition"><b>Mafia CI Edition</b> <i>·</i> <time datetime="2026-12-20">Sunday, 20 December 2026</time> <i>·</i> <span>Late City Final</span> <i>·</i> <span>$0.33</span></div>\n<p class="editor"><strong><a href="cases/cookiecutter.html#fix">Review one local patch.</a></strong> Eight local checks passed. <span class="scope">No SonarQube gate. No upstream PR.</span></p>\n</header>',
    );
  });

  it("says nothing needs you when nothing does", () => {
    const quiet: LooseFacts = { night: "2026-12-20", counts: { crashRecoveries: 0 }, cases: [base({ caseId: "calm", verdict: "no victims" })] };
    expect(renderGazettePage(quiet)).toContain('<p class="editor"><strong>Nothing needs you this morning.</strong></p>');
  });

  it("lists pull requests, rejected fixes and stopped runs, and links the first case that needs a human", () => {
    const facts: LooseFacts = {
      night: "2026-12-20",
      cases: [
        base({ caseId: "mdutils", verdict: "repair-rejected:repro-after", culprits: ["a.py::t"], victim: "b.py::t", reasons: ["repro-after: 2/5 failed after the patch"] }),
        base({ caseId: "pyro", verdict: "repaired", culprits: ["a.py::t"], victim: "b.py::t", pr: { number: 7, url: "https://github.com/acme/pyro/pull/7" } }),
      ],
      needsAttention: [
        { caseId: "mdutils", reason: "repro-after: 2/5 failed after the patch" },
        { caseId: "pyro", reason: "approve or reject the fix", pr: { number: 7, url: "https://github.com/acme/pyro/pull/7" } },
      ],
    };
    const page = renderGazettePage(facts, undefined, { casePages: new Set(["mdutils.html", "pyro.html"]) });
    expect(page).toContain(
      '<p class="editor"><strong><a href="cases/pyro.html#fix">Approve or reject one pull request and read why one fix was rejected.</a></strong> Pull request #7 is waiting for review.</p>',
    );
  });
});

describe("A1: the story uses the strongest run", () => {
  const row = (order: string[], result: string) => ({ label: "culprit→victim" as const, order, result });
  const long = [...Array.from({ length: 347 }, (_, i) => `tests/t${i}.py::t`), CC_CULPRIT, CC_VICTIM];

  it("tells the row with the most runs, in plain words", () => {
    const c: GazetteCase = {
      ...ccCase(join(ROOT, "strong")),
      evidence: [
        { label: "alone", order: [CC_VICTIM], result: "0/5 failed" },
        row(long, "5/5 failed"),
        row([CC_CULPRIT, CC_VICTIM], "1/1 failed"),
        { label: "reverse", order: [CC_VICTIM, CC_CULPRIT], result: "0/1 failed" },
      ],
    };
    const story = caseWords(c, undefined, { kill: true }).story.join(" ");
    expect(story).toContain("In a run of 349 tests with the subdirectories test ahead of it, it failed all 5 times.");
    expect(story).not.toContain("1 of 1");
  });

  it("takes the shorter order on a tie, and never writes 1 of 1 times", () => {
    const c: GazetteCase = {
      ...ccCase(join(ROOT, "tie")),
      evidence: [
        { label: "alone", order: [CC_VICTIM], result: "0/1 failed" },
        row(long, "1/1 failed"),
        row([CC_CULPRIT, CC_VICTIM], "1/1 failed"),
        { label: "reverse", order: [CC_VICTIM, CC_CULPRIT], result: "0/1 failed" },
      ],
    };
    const story = caseWords(c, undefined, { kill: true }).story.join(" ");
    expect(story).toContain("Run alone, the test passed the one time it ran.");
    expect(story).toContain("Run right after the subdirectories test, it failed the one time it ran.");
    expect(story).not.toMatch(/1 of 1/);
  });
});

describe("A1: what went wrong", () => {
  it("reports a clean night as clean", () => {
    const html = readFileSync(join(writeCcNight(join(ROOT, "clean")), "index.html"), "utf8");
    expect(wrong(html)).toEqual(["No setbacks to report. Cookiecutter installed, the case was solved and the shift ran without interruption."]);
    expect(html.indexOf('<section class="blotter"')).toBeLessThan(html.indexOf('<section class="corrections"'));
  });

  it("names each setback the night's data records, and only those", () => {
    const facts: LooseFacts = {
      night: "2026-12-20",
      counts: { crashRecoveries: 1 },
      cases: [
        base({ caseId: "pingouin", verdict: "skipped: won't install", why: "No matching distribution found for scipy==0.9." }),
        base({ caseId: "pygraph", verdict: "inconclusive:no-repro" }),
        base({ caseId: "mdutils", verdict: "repair-rejected:integrity", culprits: ["a.py::t"], victim: "b.py::t", reasons: ["integrity: the patch skips tests/b.py::t"] }),
        {
          ...ccCase(join(ROOT, "busy")),
          log: [
            { at: "2026-12-20T03:12:00.000Z", kind: "knocked-out", text: "The night shift was knocked out" },
            { at: "2026-12-20T03:13:00.000Z", kind: "back", text: "Back on the case at step 4 of 6" },
          ],
        },
      ],
      score: { cases: 4, notRun: 0, victims: 11, found: 5, wrongCulprit: 0, missed: 6, falsePositive: 0, outOfScope: 0, unlabelled: 0 },
      missed: [
        { caseId: "pyro5", victim: "tests/test_daemon.py::test_x" },
        { caseId: "pyro5", victim: "tests/test_naming.py::test_y" },
        { caseId: "pygraph", victim: "tests/test_graph.py::test_z" },
        { caseId: "pygraph", victim: "tests/test_more.py::test_w" },
      ],
    };
    const lines = wrong(renderGazettePage(facts)) ?? [];
    expect(lines[0]).toBe("<strong>Pingouin</strong> wouldn’t install: no matching distribution found for scipy==0.9.");
    expect(lines[1]).toBe("<strong>Pygraph</strong> went cold. The failure came and went, so no single test could be blamed.");
    expect(lines[2]).toMatch(/^<strong>Mdutils<\/strong> had its fix rejected\. \S/);
    expect(lines[3]).toBe("Of 11 known failing tests, the night found 5 and missed 6. Missed: the daemon test in pyro5, the naming test in pyro5, the graph test in Pygraph and 3 more.");
    expect(lines[4]).toBe("<strong>The night shift</strong> was knocked out once, at 03:12, and picked up where it left off.");
    expect(lines).toHaveLength(5);
    expect(lines.join(" ")).not.toContain("No setbacks");
  });

  it("writes no line for data that isn't there", () => {
    const facts: LooseFacts = {
      night: "2026-12-20",
      counts: { crashRecoveries: 2 },
      cases: [base({ caseId: "pingouin", verdict: "skipped: won't install" }), base({ caseId: "lib", verdict: "skipped: won't collect" })],
    };
    const lines = wrong(renderGazettePage(facts)) ?? [];
    expect(lines).toEqual([
      "<strong>Pingouin</strong> wouldn’t install, so its tests never ran.",
      "<strong>Lib</strong>’s tests wouldn’t start.",
      "<strong>The night shift</strong> was knocked out twice and picked up where it left off.",
    ]);
    // Not scored: no word about known failing tests.
    expect(lines.join(" ")).not.toContain("known failing");
    // Scored with no miss: nothing to report either.
    const scored = renderGazettePage({ ...facts, counts: { crashRecoveries: 0 }, score: { cases: 1, notRun: 0, victims: 3, found: 3, wrongCulprit: 0, missed: 0, falsePositive: 0, outOfScope: 0, unlabelled: 0 } });
    expect((wrong(scored) ?? []).join(" ")).not.toContain("known failing");
    // Without a case list, the box says nothing at all.
    expect(wrong(renderGazettePage({ night: "2026-12-20" }))).toBeUndefined();
  });
});

describe("A2: plain check sentences and the clipping's classes", () => {
  it("writes one plain sentence per check, from its data", () => {
    const c = ccFacts(join(ROOT, "checks")).cases[0] as GazetteCase;
    const sentences = (c.checkList ?? []).map((ch) => checkSentence(ch, c));
    expect(sentences).toEqual([
      "The patch didn’t skip or weaken any tests.",
      "The pair failed all 5 times before the fix.",
      "107 tests already failed in the usual order before the fix.",
      "The same pair passed all 5 times after the fix.",
      "The affected test passed on its own.",
      "Both tests passed in reverse order.",
      "The full suite had no new failures.",
      "10 of 10 fresh orders had no new failures.",
    ]);
    expect(CC_CHECKS).toHaveLength(sentences.length);
  });

  it("never prints node ids, seeds or semicolon lists, pass or fail", () => {
    const failed = [
      { name: "repro-after", pass: false, detail: "2/5 failed after the patch; tests/b.py::t failed with seed 31" },
      { name: "fresh-orders", pass: false, detail: "7/10 fresh orders passed; seed 12: tests/x.py::t; seed 19: tests/y.py::u" },
      { name: "full-suite", pass: false, detail: "new failures: tests/a.py::t; tests/b.py::u" },
      { name: "baseline", pass: true, detail: "1 failures before the patch" },
      { name: "repro-before", pass: true, detail: "1/1 failed before the patch" },
    ];
    const out = failed.map((ch) => checkSentence(ch));
    expect(out).toEqual([
      "The same pair still failed 2 of 5 times after the fix.",
      "Only 7 of 10 fresh orders had no new failures.",
      "The full suite had new failures after the fix.",
      "One test already failed in the usual order before the fix.",
      "The pair failed the one time it ran before the fix.",
    ]);
    for (const s of out) expect(s).not.toMatch(/::|;|seed/);
  });

  it("classes added and removed lines, never the file headers", () => {
    expect(["+x", "-y", " z", "+++ b/f.py", "--- a/f.py", "@@ -1 +1 @@", ""].map(diffClass)).toEqual(["add", "del", "", "", "", "", ""]);
  });
});

describe("re-rendering a night", () => {
  it("removes the old design's case.css and case.js", () => {
    const night = join(ROOT, "stale");
    mkdirSync(join(night, "assets"), { recursive: true });
    for (const name of STALE_ASSETS) writeFileSync(join(night, "assets", name), "old");
    copyNightAssets(night);
    for (const name of STALE_ASSETS) expect(existsSync(join(night, "assets", name))).toBe(false);
    expect(existsSync(join(night, "assets", "wall.webp"))).toBe(true);
  });
});
