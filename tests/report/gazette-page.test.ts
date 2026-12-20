import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  REPORT_FONTS,
  caseFileNames,
  copyNightFonts,
  defaultAssetsDir,
  fontFaces,
  renderGazettePage,
  safeExternalUrl,
  type LooseFacts,
} from "../../src/report/gazette-page.js";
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
    expect(html).toContain('<time datetime="2026-12-20">Morning edition, 20 December 2026</time>');
    // The explanation is a normal paragraph directly under the headline.
    expect(html).toContain('<h1 class="headline" id="headline">By dawn, 3 failing tests had a proven cause.</h1>\n<p class="explainer">Some tests only fail when another test runs before them');
    expect(html).toContain(
      '<p class="intro">Mafia CI ran tests 813 times across 13 projects. 1 fix was checked on this machine and awaits SonarQube review. 2 fixes were rejected. 3 runs stopped before reaching a result.</p>',
    );
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html.match(/<style>/g)).toHaveLength(1);
  });

  it("says on the lead case how many tests failed in every order and what running them alone showed", () => {
    expect(html).not.toContain("failed in every order");
    const facts = smokeFacts();
    facts.cases = facts.cases.map((c) =>
      c.caseId === "mdutils" ? { ...c, aloneChecks: { alwaysFailing: 4, checked: 4, promoted: ["a", "b", "c", "d"], failedAlone: [], unchecked: 0 } } : c,
    );
    expect(renderGazettePage(facts, undefined, { casePages: SMOKE_PAGES, artifacts: true })).toContain(
      '<p class="muted">4 tests failed in every order; 4 passed alone, so they were investigated.</p>',
    );
    // A malformed saved record says nothing rather than something wrong.
    const loose = { ...smokeFacts(), cases: smokeFacts().cases.map((c) => (c.caseId === "mdutils" ? { ...c, aloneChecks: { alwaysFailing: "4" } } : c)) };
    expect(renderGazettePage(loose as never, undefined, { casePages: SMOKE_PAGES, artifacts: true })).not.toContain("failed in every order");
  });

  it("uses no script, no remote resource and only relative asset URLs", () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/@import/);
    // The only CSS URLs are the bundled fonts, relative to the page.
    for (const url of html.matchAll(/url\("?([^")]*)"?\)/g)) expect(url[1]).toMatch(/^assets\/fonts\/[\w-]+\.woff2$/);
    const sources = [...html.matchAll(/\ssrc="([^"]*)"/g)].map((m) => m[1] as string);
    expect(sources.length).toBeGreaterThan(0);
    for (const src of sources) {
      expect(src).not.toContain("http");
      expect(src.startsWith("assets/")).toBe(true);
    }
    expect(html).not.toContain("cat-avatar");
  });

  it("lists all 13 cases in input order with friendly verdicts", () => {
    expect(registerIds(html)).toEqual(smokeFacts().cases.map((c) => c.caseId));
    expect(html).toContain('<span class="record">mdutils<small>didix21/mdutils · 2ef859e</small></span><strong class="ok">Fixed, awaiting review</strong>');
    expect(html).toContain("Cause proven · 8 of 8 checks passed");
  });

  it("puts 5 attention items on the desk, repair rejections first", () => {
    expect(attentionIds(html)).toEqual(["pyro5", "breathe", "beam", "proxy.py-fec682b", "typeguard-0322f44"]);
    expect(html).toContain('<h2 id="needs">Needs a human: 5 cases</h2>');
    expect(html).toContain('<b>pyro5</b><span><strong class="fail">Fix rejected:</strong> the fix made testGetInterface fail');
    expect(html).toContain('<h2 id="register">Every case: 13 cases</h2>');
    expect(html).not.toContain('class="label"');
    expect(html).toContain("The tests couldn&#39;t start: the Python package &quot;google&quot; isn&#39;t installed.");
  });

  it("links written evidence pages and keeps log-only cases on the page, with the full reason in a disclosure", () => {
    expect(html).toContain('href="cases/mdutils.html"');
    expect(html).not.toContain("cases/beam.html");
    expect(html).toContain('<a class="entry" href="#report-beam">');
    const beam = html.slice(html.indexOf('<details id="report-beam">'));
    expect(beam).toMatch(/^<details id="report-beam">\n<summary>beam · Run failed · The tests couldn&#39;t start: the Python package &quot;google&quot; isn&#39;t installed\.<\/summary>/);
    expect(beam.slice(0, beam.indexOf("</details>"))).toContain("<details><summary>Technical details</summary>");
    expect(beam.slice(0, beam.indexOf("</details>"))).toContain("conftest.py:26: in &lt;module&gt;");
    for (const anchor of html.matchAll(/href="#([^"]+)"/g)) expect(html).toContain(`id="${anchor[1]}"`);
  });

  it("features the first complete proof with its recorded rows and the evidence wall", () => {
    const lead = html.slice(html.indexOf('<article id="lead"'), html.indexOf("</article>"));
    expect(lead).toContain('<h2 id="lead-title">mdutils: one test breaks another.</h2>');
    expect(lead).toContain(
      '<p class="repo"><a href="https://github.com/didix21/mdutils" rel="external noopener noreferrer">didix21/mdutils <span class="ext">↗ opens online</span></a> at commit <code>2ef859e</code></p>',
    );
    expect(lead).toContain("<p><code>test_create_md_file</code> fails only when <code>test_create_file</code> runs before <code>test_create_md_file</code>. Here is what we ran:</p>");
    expect(lead).toContain("test_create_md_file passed 5 out of 5 times on its own.");
    expect(lead).toContain("test_create_md_file failed 5 out of 5 times in the original run of 98 tests.");
    expect(lead).toContain("test_create_md_file failed 1 out of 1 time right after test_create_file.");
    expect(lead).toContain("test_create_md_file passed 1 out of 1 time when it ran before test_create_file.");
    expect(lead).toContain("8 of 8 checks passed · Not yet reviewed by SonarQube");
    expect(lead).not.toContain("Leak");
    expect(html).toContain("The failing test is <code>test_create_md_file</code>. The test that breaks it is <code>test_create_file</code>.");
    expect(lead).toContain('href="https://github.com/didix21/mdutils" rel="external noopener noreferrer">didix21/mdutils <span class="ext">↗ opens online</span>');
    expect(html).toContain('src="assets/wall.webp"');
    // The wall's notes carry the test names with their marks and the evidence, no Culprit / Victim captions.
    const board = html.slice(html.indexOf('<details id="board">'), html.indexOf("<figcaption"));
    expect(board).toContain('<span>test_<wbr>create_<wbr>file</span><i aria-hidden="true">✓</i></b>');
    expect(board).toContain('<span>test_<wbr>create_<wbr>md_<wbr>file</span><i class="x" aria-hidden="true">×</i></b>');
    expect(board).toContain("<span>2 tests</span></b>");
    expect(board).toContain("<span>failed every time</span></b>");
    expect(board).not.toMatch(/Culprit|Victim|Failed 1 of 1/);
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
    expect(page).toContain(">Three culprits walk into a bar</h1>");
    expect(page).toContain("Coffee is on the Judge.");
    const refused = renderGazettePage(smokeFacts(), { ...prose, intro: "We ran 9000 experiments." });
    expect(refused).toContain("By dawn, 3 failing tests had");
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
    expect(page).toContain('<h1 class="headline" id="headline">A quiet desk at dawn.</h1>');
    expect(page).toContain("Mafia CI checked no projects overnight.");
    expect(page).toContain("No cases recorded.");
    expect(page).toContain("No case needs a human this morning.");
    expect(page).not.toContain('href="#lead"');
    expect(page).not.toContain('id="report');
    expect(page).toContain("<b>0</b><span>Causes proven</span>");
    expect(page).toContain("<b>$0.00</b><span>Spent on AI</span>");
  });

  it("omits the benchmark without a score and shows it with one", () => {
    expect(renderGazettePage(smokeFacts())).not.toContain("Score against known answers");
    const score = { cases: 9, notRun: 0, victims: 11, found: 5, wrongCulprit: 0, missed: 6, falsePositive: 0, outOfScope: 11, unlabelled: 2 };
    const page = renderGazettePage({ ...smokeFacts(), score });
    expect(page).toContain("<summary>Score against known answers: found 5 of 11 known failing tests</summary>");
    expect(page).toContain("2 new pairs not in the answer key");
    expect(renderGazettePage({ ...smokeFacts(), score: { ...score, victims: 0, found: 0 } })).toContain("no known failing tests to score");
  });

  it("says when the case records are missing, keeps supplied counts and omits missing metrics", () => {
    const loose: LooseFacts = { night: "not-a-date", counts: { cases: 13, proven: 3 } };
    const page = renderGazettePage(loose);
    expect(page).toContain("The case list is missing from this report.");
    expect(page).toContain('<span class="edition">Morning edition</span>');
    expect(page).toContain("<b>3</b><span>Causes proven</span>");
    expect(page).not.toContain("Spent");
    expect(page).not.toContain("Fixed and approved by SonarQube</span>");
    expect(page).toContain("No case needs a human this morning.");
  });

  it("derives missing counts from a complete case list and flags disagreements", () => {
    const facts = smokeFacts();
    const page = renderGazettePage({ ...facts, counts: { cases: 12, experiments: 813 } });
    expect(page).toContain("<b>3</b><span>Causes proven</span>");
    expect(page).toContain("The totals and the case list disagree on: Projects checked. Read this report with care.");
    expect(page).not.toContain("Spent");
  });

  it("names a case without an id by its position and derives the desk when its list is missing", () => {
    const facts = smokeFacts();
    const page = renderGazettePage({ ...facts, needsAttention: undefined, cases: facts.cases.map((c, i) => (i === 1 ? { ...c, caseId: "" } : c)) });
    expect(page).toContain('<span class="record">Case 2<small>');
    expect(attentionIds(page)).toEqual(["pyro5", "breathe", "beam", "proxy.py-fec682b", "typeguard-0322f44"]);
  });
});

describe("a repaired case waiting on its open pull request", () => {
  const pr = { number: 42, url: "https://github.com/prx-my/mdutils-mafia/pull/42" };
  const repaired = { caseId: "mdutils", repo: "r", commit: "c", verdict: "repaired", culprits: [], accomplices: [], evidence: [], attempts: 1, reasons: [], pr };
  const desk = (html: string) => html.slice(html.indexOf('<section class="queue"'), html.indexOf("</section>", html.indexOf('<section class="queue"')));

  it("is listed under Needs a human with its PR link and case file, never as nested links", () => {
    const html = renderGazettePage({ night: "2026-12-20", cases: [repaired], needsAttention: [{ caseId: "mdutils", reason: "approve or reject the fix", pr }] }, undefined, {
      casePages: new Set(["mdutils.html"]),
    });
    expect(html).not.toContain("No case needs a human this morning.");
    expect(attentionIds(html)).toEqual(["mdutils"]);
    expect(desk(html)).toContain(
      '<div class="item"><b>mdutils</b><span><strong class="ok">Fixed and approved by SonarQube:</strong> approve or reject the fix. <a href="https://github.com/prx-my/mdutils-mafia/pull/42">Pull request #42</a> · <a href="cases/mdutils.html">Case file</a></span></div>',
    );
  });

  it("is derived from the case list when the saved list is missing, and an unsafe PR link is dropped", () => {
    const derived = renderGazettePage({ night: "2026-12-20", cases: [repaired] });
    expect(attentionIds(derived)).toEqual(["mdutils"]);
    expect(desk(derived)).toContain("approve or reject the fix");
    const unsafe = renderGazettePage({ night: "2026-12-20", cases: [repaired], needsAttention: [{ caseId: "mdutils", reason: "x", pr: { number: 1, url: "javascript:alert(1)" } }] });
    expect(desk(unsafe)).not.toContain("javascript:");
    expect(desk(unsafe)).not.toContain("Pull request #1");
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
    expect(text).not.toContain("Leak");
    expect(text).not.toContain("Likely cause");
    expect(text).not.toContain("ANTHROPIC_API_KEY");
  });
});

describe("type and colour", () => {
  const BLUE_TEXT = ["#d1efff", "#8bc7ff", "#a7c3ef", "#cff2ff"];
  const caseCss = readFileSync(join(defaultAssetsDir(), "case.css"), "utf8");
  const frontCss = (() => {
    const html = renderGazettePage(smokeFacts());
    return html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
  })();

  it("opens on the title card as the full-width hero, then the masthead and the headline", () => {
    const html = renderGazettePage(smokeFacts());
    const cover = html.indexOf('<img class="cover" src="assets/title.webp" width="1672" height="941" alt="Mafia CI. A black cat');
    const masthead = html.indexOf('<div class="name">The Night Shift Gazette</div>');
    const headline = html.indexOf('<h1 class="headline"');
    expect(cover).toBeGreaterThan(0);
    expect(masthead).toBeGreaterThan(cover);
    expect(headline).toBeGreaterThan(masthead);
    expect(frontCss).toContain(".cover{display:block;width:100%;height:auto;aspect-ratio:1672/941}");
    expect(html).not.toContain("night-office.webp");
  });

  it("uses Luckiest Guy for display, Plex Sans for prose and Plex Mono for test names, never a serif", () => {
    for (const css of [frontCss, caseCss]) {
      expect(css).toContain('"Luckiest Guy",Impact,"Arial Narrow",sans-serif');
      expect(css).toContain('"IBM Plex Sans"');
      expect(css).toContain('"IBM Plex Mono"');
      expect(css).not.toMatch(/georgia|times new roman/i);
      expect(css.replace(/sans-serif/g, "")).not.toMatch(/serif/i);
      expect(css).toContain("font-display:swap");
    }
    for (const url of caseCss.matchAll(/url\("?([^")]*)"?\)/g)) expect(url[1]).toMatch(/^fonts\/[\w-]+\.woff2$/);
  });

  it("credits the fonts, their licences and the art in the README", () => {
    const readme = readFileSync(join(defaultAssetsDir(), "..", "..", "README.md"), "utf8");
    const credits = readme.slice(readme.indexOf("## Credits"), readme.indexOf("## License"));
    for (const name of ["Luckiest Guy", "IBM Plex Sans", "IBM Plex Mono", "SIL Open Font License", "Art and design: ChatGPT (Codex) image generation"]) {
      expect(credits).toContain(name);
    }
  });

  it("has no blue text colours in either page's CSS", () => {
    for (const css of [frontCss, caseCss]) for (const blue of BLUE_TEXT) expect(css.toLowerCase()).not.toContain(blue);
  });

  it("copies only the used latin woff2 files and each package's licence", () => {
    const dir = mkdtempSync(join(tmpdir(), "fonts-"));
    try {
      const fontsource = join(dir, "@fontsource");
      for (const pkg of ["luckiest-guy", "ibm-plex-sans", "ibm-plex-mono"]) {
        mkdirSync(join(fontsource, pkg, "files"), { recursive: true });
        writeFileSync(join(fontsource, pkg, "LICENSE"), `OFL ${pkg}`);
      }
      const all = [
        "luckiest-guy/files/luckiest-guy-latin-400-normal.woff2",
        "ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2",
        "ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2",
        "ibm-plex-sans/files/ibm-plex-sans-latin-700-normal.woff2",
        "ibm-plex-sans/files/ibm-plex-sans-cyrillic-400-normal.woff2",
        "ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2",
        "ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff",
      ];
      for (const file of all) writeFileSync(join(fontsource, file), file);
      const night = join(dir, "night");
      copyNightFonts(night, fontsource);
      expect(new Set(readdirSync(join(night, "assets", "fonts")))).toEqual(
        new Set([
          "ibm-plex-mono-LICENSE.txt",
          "ibm-plex-mono-latin-500-normal.woff2",
          "ibm-plex-sans-LICENSE.txt",
          "ibm-plex-sans-latin-400-normal.woff2",
          "ibm-plex-sans-latin-600-normal.woff2",
          "luckiest-guy-LICENSE.txt",
          "luckiest-guy-latin-400-normal.woff2",
        ]),
      );
      expect(readFileSync(join(night, "assets", "fonts", "luckiest-guy-LICENSE.txt"), "utf8")).toBe("OFL luckiest-guy");
      // Every font the CSS declares is one that was copied.
      for (const font of REPORT_FONTS) expect(fontFaces("assets/fonts/")).toContain(`url("assets/fonts/${font.file}")`);
      expect(copyNightFonts(join(dir, "other"), join(dir, "missing"))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
    // assets/fonts/ appears only where the Fontsource packages are installed (see the fonts tests).
    const shipped = readdirSync(join(night, "assets")).filter((name) => name !== "fonts");
    expect(shipped.sort((a, b) => a.localeCompare(b))).toEqual([
      "case.css",
      "case.js",
      "cat.webp",
      "file.webp",
      "night-office.webp",
      "title.webp",
      "wall.webp",
    ]);
    const html = readFileSync(join(night, "index.html"), "utf8");
    expect(html).toContain("By dawn, 3 failing tests had");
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
