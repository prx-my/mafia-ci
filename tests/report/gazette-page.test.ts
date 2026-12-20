import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { caseFileNames, renderGazettePage, safeExternalUrl, type LooseFacts } from "../../src/report/gazette-page.js";
import { renderGazette, saveGazette, type GazetteFacts } from "../../src/report/gazette.js";
import { smokeFacts } from "./smoke-fixture.js";

/** The evidence pages the save path writes for the smoke night: every case with a record (not the log-only failures). */
const SMOKE_PAGES = new Set(
  ["mdutils", "pyro5", "regex4ocr", "clashogram", "breathe", "pingouin", "pygraph", "mdutils-clean", "ecs-crd-cli-d90757d", "bottle-neck-ebc670a"].map(
    (id) => `${id}.html`,
  ),
);

const registerIds = (html: string) => [...html.matchAll(/<a class="entry" href="[^"]*"><small>\d+<\/small><span class="record">([^<]*)/g)].map((m) => m[1]);
const attentionIds = (html: string) => {
  const desk = html.slice(html.indexOf('<section class="queue"'), html.indexOf("</section>", html.indexOf('<section class="queue"')));
  return [...desk.matchAll(/<(?:a href="[^"]*"|div class="item")><b>([^<]*)<\/b>/g)].map((m) => m[1]);
};

describe("renderGazettePage", () => {
  const html = renderGazettePage(smokeFacts(), undefined, { casePages: SMOKE_PAGES, artifacts: true });

  it("is a complete static document with the night's title and the offline lead", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>The Night Shift Gazette · 20 December 2026 · Mafia CI</title>");
    expect(html).toContain('<time datetime="2026-12-20">20 Dec 2026</time>');
    expect(html).toContain('<h1 id="headline">By dawn, 3 cases had <em>a culprit.</em></h1>');
    expect(html).toContain(
      "<p>The night shift ran 813 experiments across 13 cases. One repair passed locally without a quality gate. Two were rejected. Three runs ended without a verdict.</p>",
    );
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html.match(/<style>/g)).toHaveLength(1);
  });

  it("uses no script, no remote resource and only relative asset URLs", () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/@import|url\(|@font-face/);
    const sources = [...html.matchAll(/\ssrc="([^"]*)"/g)].map((m) => m[1] as string);
    expect(sources.length).toBeGreaterThan(0);
    for (const src of sources) {
      expect(src).not.toContain("http");
      expect(src.startsWith("assets/")).toBe(true);
    }
    expect(html).toContain('src="assets/night-office.webp"');
    expect(html).toContain('src="assets/cat.webp"');
    expect(html).not.toContain("cat-avatar");
  });

  it("lists all 13 cases in input order with friendly verdicts", () => {
    expect(registerIds(html)).toEqual(smokeFacts().cases.map((c) => c.caseId));
    expect(html).toContain('<span class="record">mdutils<small>didix21/mdutils · 2ef859e</small></span><strong class="ok">Verified locally · No gate</strong>');
    expect(html).toContain("Culprit proven · 8/8 checks passed");
  });

  it("puts 5 attention items on the desk, repair rejections first", () => {
    expect(attentionIds(html)).toEqual(["pyro5", "breathe", "beam", "proxy.py-fec682b", "typeguard-0322f44"]);
    expect(html).toContain("<span>5 files</span>");
    expect(html).toContain("Collection stopped. Python couldn&#39;t find google.");
  });

  it("links written evidence pages and keeps log-only cases on the page, with the full reason in a disclosure", () => {
    expect(html).toContain('href="cases/mdutils.html"');
    expect(html).not.toContain("cases/beam.html");
    expect(html).toContain('<a class="entry" href="#report-beam">');
    const beam = html.slice(html.indexOf('<details id="report-beam">'));
    expect(beam).toMatch(/^<details id="report-beam">\n<summary>beam · Run failed · Collection stopped\. Python couldn&#39;t find google\.<\/summary>/);
    expect(beam.slice(0, beam.indexOf("</details>"))).toContain("conftest.py:26: in &lt;module&gt;");
    for (const anchor of html.matchAll(/href="#([^"]+)"/g)) expect(html).toContain(`id="${anchor[1]}"`);
  });

  it("features the first complete proof with its recorded rows and the evidence wall", () => {
    const lead = html.slice(html.indexOf('<article id="lead"'), html.indexOf("</article>"));
    expect(lead).toContain("Lead case &nbsp;/&nbsp; mdutils <span>2ef859e</span>");
    expect(lead).toContain("The order gave it away.");
    expect(lead).toContain(
      "<p><code>test_create_md_file</code> didn't fail when it ran alone. It failed when <code>test_create_file</code> ran first. Put the victim first and it didn't fail.</p>",
    );
    expect(lead).toContain("Original order · 98 tests");
    expect(lead).toContain("Culprit then victim · 2 tests");
    expect(lead).toContain("8/8 checks passed · No gate");
    expect(lead).toContain("Leak not classified");
    expect(lead).toContain('href="https://github.com/didix21/mdutils" rel="external noopener noreferrer">didix21/mdutils <span class="ext">↗ opens online</span>');
    expect(html).toContain('src="assets/wall.webp"');
    expect(html).not.toContain("test_case_17");
  });

  it("links the local Markdown and JSON from the colophon", () => {
    expect(html).toContain("Filed by the night shift · Mafia CI");
    expect(html).toContain('<a href="gazette.md">Markdown</a><a href="gazette.json">JSON</a>');
  });

  it("escapes hostile ids, reasons and URLs", () => {
    const evil = `<img src=x onerror="alert(1)">'"`;
    const facts = smokeFacts();
    const first = facts.cases[0] as GazetteFacts["cases"][number];
    facts.cases[0] = { ...first, caseId: evil, repo: "javascript:alert(1)", reasons: [`boom ${evil}`] };
    facts.needsAttention[0] = { caseId: evil, reason: `boom ${evil}` };
    const page = renderGazettePage(facts, { headline: `<script>x</script>`, intro: evil, signoff: evil });
    expect(page).not.toContain("<img src=x");
    expect(page).not.toMatch(/<script/i);
    expect(page).not.toMatch(/href="javascript/i);
    expect(page).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&quot;");
    expect(page).toContain('href="#report-case-01"');
    expect(page).toContain('<details id="report-case-01">');
    // Every attribute value stays inside its quotes.
    for (const tag of page.match(/<[a-z][^>]*>/g) ?? []) expect(tag).not.toMatch(/\sonerror=/);
  });

  it("uses accepted prose and drops prose with an invented number", () => {
    const prose = { headline: "Three culprits walk into a bar", intro: "813 experiments later.", signoff: "Coffee is on the Judge." };
    const page = renderGazettePage(smokeFacts(), prose);
    expect(page).toContain("Three culprits walk into <em>a bar</em>");
    expect(page).toContain("Coffee is on the Judge.");
    const refused = renderGazettePage(smokeFacts(), { ...prose, intro: "We ran 9000 experiments." });
    expect(refused).toContain("By dawn, 3 cases had");
    expect(refused).not.toContain("9000");
  });
});

describe("empty and partial states", () => {
  const counts = {
    experiments: 0,
    cases: 0,
    proven: 0,
    repaired: 0,
    verifiedLocally: 0,
    rejected: 0,
    inconclusive: 0,
    brittle: 0,
    skippedInstalls: 0,
    unfinished: 0,
    crashRecoveries: 0,
    repeated: 0,
    costUsd: 0,
  };

  it("renders an empty night", () => {
    const page = renderGazettePage({ night: "2026-12-21", counts, cases: [], needsAttention: [] });
    expect(page).toContain('<h1 id="headline">A quiet desk <em>at dawn.</em></h1>');
    expect(page).toContain("No cases were recorded overnight.");
    expect(page).toContain("No cases recorded.");
    expect(page).toContain("No cases flagged for review.");
    expect(page).not.toContain('href="#lead"');
    expect(page).not.toContain('id="report');
    expect(page).toContain("<b>0</b><span>Cases proven</span>");
    expect(page).toContain("<b>$0.00</b><span>Spent</span>");
  });

  it("omits the benchmark without a score and shows it with one", () => {
    expect(renderGazettePage(smokeFacts())).not.toContain("Benchmark");
    const score = { cases: 9, notRun: 0, victims: 11, found: 5, wrongCulprit: 0, missed: 6, falsePositive: 0, outOfScope: 11, unlabelled: 2 };
    const page = renderGazettePage({ ...smokeFacts(), score });
    expect(page).toContain("<summary>Benchmark · 5 of 11 labelled victims found</summary>");
    expect(page).toContain("2 unlabelled pairs to review");
    expect(renderGazettePage({ ...smokeFacts(), score: { ...score, victims: 0, found: 0 } })).toContain("No labelled victims to score");
  });

  it("says when the case records are missing, keeps supplied counts and omits missing metrics", () => {
    const loose: LooseFacts = { night: "not-a-date", counts: { cases: 13, proven: 3 } };
    const page = renderGazettePage(loose);
    expect(page).toContain("Case records unavailable.");
    expect(page).toContain('<span class="edition">Morning edition</span>');
    expect(page).toContain("<b>3</b><span>Cases proven</span>");
    expect(page).not.toContain("Spent");
    expect(page).not.toContain("Gate passed</span>");
    expect(page).toContain("No cases flagged for review.");
  });

  it("derives missing counts from a complete case list and flags disagreements", () => {
    const facts = smokeFacts();
    const page = renderGazettePage({ ...facts, counts: { cases: 12, experiments: 813 } });
    expect(page).toContain("<b>3</b><span>Cases proven</span>");
    expect(page).toContain("Record needs review: the counts and the case records disagree (cases).");
    expect(page).not.toContain("Spent");
  });

  it("names a case without an id by its position and derives the desk when its list is missing", () => {
    const facts = smokeFacts();
    const page = renderGazettePage({ ...facts, needsAttention: undefined, cases: facts.cases.map((c, i) => (i === 1 ? { ...c, caseId: "" } : c)) });
    expect(page).toContain('<span class="record">Case 2<small>');
    expect(attentionIds(page)).toEqual(["pyro5", "breathe", "beam", "proxy.py-fec682b", "typeguard-0322f44"]);
  });
});

describe("caseFileNames and safeExternalUrl", () => {
  it("keeps safe unique ids and generates names for missing, duplicate or unsafe ones", () => {
    expect(caseFileNames(["mdutils", "proxy.py-fec682b", "../x", "", "mdutils", "MDUTILS", undefined, "case-03", "a/b", ".."])).toEqual([
      "mdutils.html",
      "proxy.py-fec682b.html",
      "case-03-2.html",
      "case-04.html",
      "case-05.html",
      "case-06.html",
      "case-07.html",
      "case-03.html",
      "case-09.html",
      "case-10.html",
    ]);
  });

  it("accepts only credential-free http(s) URLs", () => {
    expect(safeExternalUrl("https://github.com/irmen/Pyro5")).toBe("https://github.com/irmen/Pyro5");
    expect(safeExternalUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeExternalUrl("file:///etc/passwd")).toBeUndefined();
    expect(safeExternalUrl("https://user:pw@example.com/")).toBeUndefined();
    expect(safeExternalUrl("not a url")).toBeUndefined();
  });
});

describe("the Markdown Gazette's leak line", () => {
  it("translates a skipped classification", () => {
    const text = renderGazette(smokeFacts());
    expect(text).toContain("- Leak not classified");
    expect(text).not.toContain("ANTHROPIC_API_KEY");
  });
});

describe("saveGazette", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "gazette-page-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("writes index.html next to gazette.md and ships the four plates in assets/", () => {
    const facts = smokeFacts();
    saveGazette(dir, { facts });
    const night = join(dir, facts.night);
    expect(readdirSync(night).sort((a, b) => a.localeCompare(b))).toEqual(["assets", "gazette.json", "gazette.md", "index.html"]);
    expect(readdirSync(join(night, "assets")).sort((a, b) => a.localeCompare(b))).toEqual([
      "case.css",
      "case.js",
      "cat.webp",
      "file.webp",
      "night-office.webp",
      "title.webp",
      "wall.webp",
    ]);
    const html = readFileSync(join(night, "index.html"), "utf8");
    expect(html).toContain("By dawn, 3 cases had");
    expect(html).not.toContain('href="cases/');
    expect(JSON.parse(readFileSync(join(night, "gazette.json"), "utf8"))).toEqual({ facts });
  });

  it("links only the evidence pages that exist", async () => {
    const facts = smokeFacts();
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(join(dir, facts.night, "cases"), { recursive: true });
    writeFileSync(join(dir, facts.night, "cases", "pyro5.html"), "x");
    saveGazette(dir, { facts });
    const html = readFileSync(join(dir, facts.night, "index.html"), "utf8");
    expect(html).toContain('href="cases/pyro5.html"');
    expect(html).not.toContain('href="cases/mdutils.html"');
    expect(existsSync(join(dir, facts.night, "assets", "cat-avatar.png"))).toBe(false);
  });
});
