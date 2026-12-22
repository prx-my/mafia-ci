import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  REPORT_FONTS,
  caseFileNames,
  copyNightFonts,
  defaultAssetsDir,
  fontFaces,
  normaliseCase,
  renderGazettePage,
  safeExternalUrl,
  type LooseFacts,
} from "../../src/report/gazette-page.js";
import { renderGazette, saveGazette, type GazetteCase, type GazetteFacts } from "../../src/report/gazette.js";
import { CC_PROSE, ccFacts, writeCcNight } from "./cookiecutter-night.js";
import { smokeFacts } from "./smoke-fixture.js";

const ROOT = mkdtempSync(join(tmpdir(), "gazette-a1-"));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

/** The blotter's entries: the bold status sentence of each, in order. */
const blotter = (html: string) => {
  const box = html.slice(html.indexOf('<section class="blotter"'), html.indexOf("</section>", html.indexOf('<section class="blotter"')));
  return [...box.matchAll(/<div class="entry"><p><strong>([^<]*)<\/strong>/g)].map((m) => m[1]);
};
/** Where each landmark starts, for the section order. */
const order = (html: string, marks: readonly string[]) => marks.map((mark) => html.indexOf(mark));
const ascending = (xs: number[]) => xs.every((x, i) => x >= 0 && (i === 0 || x > (xs[i - 1] as number)));

describe("page A1: the cookiecutter night", () => {
  const offline = readFileSync(join(writeCcNight(join(ROOT, "offline")), "index.html"), "utf8");
  const prose = readFileSync(join(writeCcNight(join(ROOT, "prose"), CC_PROSE), "index.html"), "utf8");

  it("follows the mockup's order: nameplate, edition line, lead story, photo, blotter, bottom line", () => {
    for (const html of [offline, prose]) {
      expect(
        ascending(
          order(html, [
            "<h1>The Night Shift Gazette</h1>",
            '<div class="edition">',
            '<h2 id="lead">',
            '<p class="deck">',
            '<div class="byline">',
            '<div class="copy">',
            'src="assets/title.webp"',
            '<section class="blotter"',
            '<h3 id="blotter">Police blotter</h3>',
            '<p class="bottom">',
          ]),
        ),
      ).toBe(true);
      expect(html.match(/<h1>/g)).toHaveLength(1);
      expect(html).toContain(
        '<div class="edition"><b>Mafia CI Edition</b> <i>·</i> <time datetime="2026-12-20">Sunday, 20 December 2026</time> <i>·</i> <span>Late City Final</span> <i>·</i> <span>$0.33</span></div>',
      );
      expect(html).toContain("<p>One case in 131 test runs.</p>");
      expect(html).toContain(
        '<div class="entry"><p><strong>Cookiecutter’s fix is ready for local review.</strong> Running the subdirectories test first made the existing cookiecutter test fail. The fix passed all 8 local checks.</p><a href="cases/cookiecutter.html" class="jump">Continued on Page A2</a></div>',
      );
      expect(html).toContain('Read the edition in <a href="gazette.md">Markdown</a> or <a href="gazette.json">JSON</a>.');
      expect(html).not.toContain('class="score"');
    }
  });

  it("keeps a case's alone runs from the saved JSON for its page, without changing the front page", () => {
    expect(offline).not.toContain("failed in every order");
    const aloneChecks = { alwaysFailing: 4, checked: 4, promoted: ["a", "b", "c", "d"], failedAlone: [], unchecked: 0 };
    const facts = ccFacts(join(ROOT, "alone"));
    const withAlone = { ...facts, cases: facts.cases.map((c) => ({ ...c, aloneChecks })) };
    expect(normaliseCase(withAlone.cases[0] as GazetteCase).aloneChecks).toEqual(aloneChecks);
    // The run-alone tests don't change a case's status line, so A1 stays the same.
    expect(renderGazettePage(withAlone)).toBe(renderGazettePage(facts));
    // A malformed saved record says nothing rather than something wrong.
    const loose = { ...facts.cases[0], aloneChecks: { alwaysFailing: "4" } } as unknown as GazetteCase;
    expect(normaliseCase(loose).aloneChecks).toBeUndefined();
  });

  it("uses no script, no remote resource and only relative asset URLs", () => {
    for (const html of [offline, prose]) {
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/@import/);
      // CSS URLs are the bundled fonts, inline images or in-page filters: never a remote file.
      for (const url of html.matchAll(/url\("?([^")]*)"?\)/g)) expect(url[1]).toMatch(/^(assets\/fonts\/[\w-]+\.woff2$|data:|#|%23)/);
      for (const src of [...html.matchAll(/\ssrc="([^"]*)"/g)].map((m) => m[1] as string)) expect(src.startsWith("assets/")).toBe(true);
    }
  });

  it("tells the lead story from the facts without prose", () => {
    expect(offline).toContain('<h2 id="lead">Cookiecutter: one test was breaking another</h2>');
    expect(offline).toContain('<p class="deck">16 runs proved which test broke which. The fix is ready for local review.</p>');
    expect(offline).toContain('<div class="byline">By the Night Shift · found by the Scout</div>');
    expect(offline).toContain(
      '<div class="copy"><p>Last night, a test in Cookiecutter was killed. Run alone, the test passed 5 of 5 times. Run right after the subdirectories test, it failed all 5 times.</p><p>With the order swapped, both passed.</p><p>Tirion wrote a fix that changed one file (+11, −3).</p></div>',
    );
    expect(offline).toContain("<figcaption><strong>On the night shift.</strong> Mafia CI worked through one project. The night’s AI bill came to 33 cents.</figcaption>");
    expect(offline).toContain("<p class=\"bottom\">Filed by the night shift.");
  });

  it("pastes the lead's proof under its story as an evidence clipping, in the text column", () => {
    const clipping =
      '<div class="exhibit" role="group" aria-label="Exhibit A, how we know"><p>Exhibit A · how we know</p><ul>' +
      "<li><span>Run it alone</span> <b>✔ passes 5 of 5</b></li>" +
      "<li><span>Run it after the culprit</span> <b>✘ fails 5 of 5</b></li>" +
      "<li><span>Swap their order</span> <b>✔ passes</b></li></ul></div>";
    for (const html of [offline, prose]) {
      expect(html.match(/class="exhibit"/g)).toHaveLength(1);
      // Inside the lead's text column: after the story copy, before the column closes and the art begins.
      const column = html.slice(html.indexOf('<div class="lead">'), html.indexOf('<figure><div class="photo">'));
      expect(column).toContain(`</div>\n${clipping}\n</div>\n`);
      expect(column.indexOf('<div class="copy">')).toBeLessThan(column.indexOf(clipping));
    }
  });

  it("tells it in the model's words when its prose passed the checks", () => {
    expect(prose).toContain('<h2 id="lead">A stray folder trips up Cookiecutter</h2>');
    expect(prose).toContain('<p class="deck">Two tests tried to create the same directory. A cleanup fix passed all 8 local checks.</p>');
    expect(prose).toContain("<p>The clue was a folder in a shared directory. The first test made it and left it behind.</p>");
    expect(prose).toContain("<strong>On the night shift.</strong> The night shift traced one failure to a folder left behind.");
    expect(prose).toContain("Filed at dawn by the night shift.");
  });

  it("drops a case's prose with a wrong number or an insider word, and only that case's", () => {
    const facts = ccFacts(join(ROOT, "drop"));
    const story = CC_PROSE.cases?.[0] as NonNullable<typeof CC_PROSE.cases>[number];
    for (const bad of [{ ...story, deck: "It failed 9 times." }, { ...story, story: ["The culprit ran first.", "Then it failed."] }]) {
      const html = renderGazettePage(facts, { ...CC_PROSE, cases: [bad] });
      expect(html).toContain('<h2 id="lead">Cookiecutter: one test was breaking another</h2>');
      // The night's own prose still stands.
      expect(html).toContain("Filed at dawn by the night shift.");
    }
  });
});

describe("page A1: night shapes", () => {
  const counts = {
    experiments: 12,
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

  it("reports a night without cases", () => {
    const html = renderGazettePage({ night: "2026-12-21", counts, cases: [], needsAttention: [] });
    expect(html).toContain('<h2 id="lead">The night shift found nothing to report</h2>');
    expect(html).toContain('<p class="deck">No cases in 12 test runs.</p>');
    expect(html).toContain('<p class="entry">No cases tonight.</p>');
    expect(html).toContain('src="assets/night-office.webp"');
    expect(html).not.toContain("Continued on Page");
  });

  it("reports a quiet night: cases, but no proven one", () => {
    const quiet: GazetteCase = { caseId: "regex4ocr", repo: "https://github.com/x/regex4ocr", commit: "abc1234", verdict: "no victims", culprits: [], accomplices: [], evidence: [], attempts: 0, reasons: [] };
    const html = renderGazettePage({ night: "2026-12-21", counts: { ...counts, cases: 1 }, cases: [quiet], needsAttention: [] }, undefined, {
      casePages: new Set(["regex4ocr.html"]),
    });
    expect(html).toContain('<h2 id="lead">A quiet night on the night shift</h2>');
    expect(html).toContain('<p class="deck">One case in 12 test runs.</p>');
    expect(blotter(html)).toEqual(["Every test in Regex4ocr passed in every order."]);
    expect(html).toContain('<a href="cases/regex4ocr.html" class="jump">Continued on Page A2</a>');
    expect(html).not.toContain('class="exhibit"');
    expect(renderGazettePage({ night: "2026-12-21", counts, cases: [], needsAttention: [] })).not.toContain('class="exhibit"');
  });

  it("puts the cases that need a human first, saying what to do, then the night's order", () => {
    const html = renderGazettePage(smokeFacts(), undefined, { casePages: new Set(caseFileNames(smokeFacts().cases.map((c) => c.caseId))) });
    const statuses = blotter(html);
    expect(statuses.slice(0, 5)).toEqual([
      "Pyro5’s fix was rejected; someone should read why.",
      "Breathe’s fix was rejected; someone should read why.",
      "The run on Beam stopped early; someone should check it.",
      "The run on Proxy.py-fec682b stopped early; someone should check it.",
      "The run on Typeguard-0322f44 stopped early; someone should check it.",
    ]);
    expect(statuses[5]).toBe("Mdutils’s fix is ready for local review.");
    expect(statuses).toHaveLength(13);
    expect(html).toContain("<p>13 cases in 813 test runs.</p>");
    // Each jump goes to the case's own page number, in the night's case order.
    expect(html).toContain('<a href="cases/beam.html" class="jump">Continued on Page A2</a>');
    expect(html).toContain('<a href="cases/typeguard-0322f44.html" class="jump">Continued on Page A14</a>');
    // The lead is the first complete proof.
    expect(html).toContain('<h2 id="lead">Mdutils: one test was breaking another</h2>');
  });

  it("asks a person to approve or reject a fix waiting on its pull request, with the link", () => {
    const pr = { number: 42, url: "https://github.com/prx-my/mdutils-mafia/pull/42" };
    const repaired: GazetteCase = { caseId: "mdutils", repo: "https://github.com/didix21/mdutils", commit: "c", verdict: "repaired", culprits: [], accomplices: [], evidence: [], attempts: 1, reasons: [], pr };
    const html = renderGazettePage({ night: "2026-12-20", cases: [repaired], needsAttention: [{ caseId: "mdutils", reason: "approve or reject the fix", pr }] });
    expect(blotter(html)).toEqual(["Mdutils’s fix needs a person to approve or reject it."]);
    expect(html).toContain('<a href="https://github.com/prx-my/mdutils-mafia/pull/42" rel="external noopener noreferrer">Pull request #42</a>');
    const unsafe = renderGazettePage({ night: "2026-12-20", cases: [repaired], needsAttention: [{ caseId: "mdutils", reason: "x", pr: { number: 1, url: "javascript:alert(1)" } }] });
    expect(unsafe).not.toContain("javascript:");
  });

  it("adds the box score only when the night was scored", () => {
    expect(renderGazettePage(smokeFacts())).not.toContain("Box score");
    const score = { cases: 9, notRun: 0, victims: 11, found: 5, wrongCulprit: 0, missed: 6, falsePositive: 0, outOfScope: 11, unlabelled: 2 };
    const html = renderGazettePage({ ...smokeFacts(), score });
    expect(html).toContain(
      '<aside class="score" aria-labelledby="score"><h3 id="score">Box score</h3><p>Mafia CI found 5 of 11 known order-dependent tests and accused no innocent test.</p></aside>',
    );
    expect(renderGazettePage({ ...smokeFacts(), score: { ...score, falsePositive: 2 } })).toContain("and accused two innocent tests.");
  });

  it("copes with missing case lists, bad dates and disagreeing counts", () => {
    const loose: LooseFacts = { night: "not-a-date", counts: { cases: 13, proven: 3 } };
    const html = renderGazettePage(loose);
    expect(html).toContain("The case list is missing from this edition.");
    expect(html).not.toContain("<time");
    const disagree = renderGazettePage({ ...smokeFacts(), counts: { cases: 12, experiments: 813 } });
    expect(disagree).toContain("The totals and the case list disagree on projects checked.");
  });
});

describe("page A1: a big night", () => {
  const kase = (caseId: string, verdict: string, extra: Partial<GazetteCase> = {}): GazetteCase => ({
    caseId,
    repo: `https://github.com/example/${caseId}`,
    commit: "abc1234",
    verdict,
    culprits: [],
    accomplices: [],
    evidence: [],
    attempts: 0,
    reasons: [],
    ...extra,
  });
  const proven = { victim: "tests/test_b.py::test_b", culprits: ["tests/test_a.py::test_a"], attempts: 1 };
  const many = (n: number, prefix: string, verdict: string, extra: Partial<GazetteCase> = {}) => Array.from({ length: n }, (_, i) => kase(`${prefix}-${i + 1}`, verdict, extra));
  const cases: GazetteCase[] = [
    ...many(40, "quiet", "no victims"),
    ...many(2, "asks", "repaired", { ...proven, pr: { number: 7, url: "https://github.com/example/asks/pull/7" } }),
    ...many(3, "local", "verified-locally:no-gate", { ...proven, checks: { passed: 8, total: 8 } }),
    ...many(3, "rejected", "repair-rejected:full-suite", { ...proven, reasons: ["full-suite: the whole suite failed"] }),
    ...many(5, "proven", "proven", proven),
    ...many(10, "brittle", "brittle"),
    ...many(6, "cold", "inconclusive:no-repro"),
    ...many(2, "failed", "failed", { reasons: ["The machine ran out of memory"] }),
    kase("open-1", "open"),
    ...many(20, "install", "skipped: won't install"),
    ...many(5, "collect", "skipped: won't collect"),
    ...many(20, "single", "skipped: fewer than two tests: no order to shuffle"),
    kase("mystery", "a verdict nobody has heard of"),
    kase("twin-a", "no victims", { repo: "https://github.com/a/twin" }),
    kase("twin-b", "skipped: fewer than two tests: no order to shuffle", {
      repo: "https://github.com/b/twin",
      log: [{ at: "2026-12-22T03:12:00.000Z", kind: "knocked-out", text: "The night shift was knocked out" }],
    }),
  ];
  const score = { cases: 120, notRun: 0, victims: 10, found: 5, wrongCulprit: 0, missed: 5, falsePositive: 0, outOfScope: 0, unlabelled: 0 };
  const facts: LooseFacts = { night: "2026-12-22", counts: { crashRecoveries: 1 }, cases, score };
  const files = caseFileNames(cases.map((c) => c.caseId));
  const html = renderGazettePage(facts, undefined, { casePages: new Set(files.filter((f) => f !== "quiet-7.html")) });
  const tallyBox = html.slice(html.indexOf('<div class="tally">'), html.indexOf("</section>", html.indexOf('<div class="tally">')));
  const wrongBox = html.slice(html.indexOf('<section class="corrections"'), html.indexOf("</section>", html.indexOf('<section class="corrections"')));

  it("has 120 cases", () => expect(cases).toHaveLength(120));

  it("starts at 16 cases: 15 print in full, 16 get the tally", () => {
    const fifteen = renderGazettePage({ ...facts, cases: cases.slice(0, 15) });
    expect(fifteen).not.toContain('class="tally"');
    expect(fifteen).not.toContain("<details");
    expect(blotter(fifteen)).toHaveLength(15);
    const sixteen = renderGazettePage({ ...facts, cases: cases.slice(0, 16) });
    expect(sixteen).toContain('<div class="tally"><h4>All 16 cases</h4>');
  });

  it("prints three cases in full: one to approve, one to review, one rejected", () => {
    expect(blotter(html)).toEqual([
      "Asks-1’s fix needs a person to approve or reject it.",
      "Local-1’s fix is ready for local review.",
      "Rejected-1’s fix was rejected; someone should read why.",
    ]);
  });

  it("tallies every case exactly once, by outcome, in order", () => {
    expect(tallyBox.startsWith('<div class="tally"><h4>All 120 cases</h4>')).toBe(true);
    const groups = [...tallyBox.matchAll(/<summary><b>(\d+)<\/b> ([^<]*)<\/summary>/g)].map((m) => [m[2], Number(m[1])]);
    expect(groups).toEqual([
      ["needs your yes or no", 2],
      ["fixed, ready for review", 3],
      ["rejected by the local checks", 3],
      ["guilty test proven, no fix yet", 5],
      ["passed in every order", 41],
      ["fail on their own, so order isn’t the cause", 10],
      ["not proven", 6],
      ["stopped early", 3],
      ["couldn’t be tested", 46],
      ["other outcomes", 1],
    ]);
    expect(groups.reduce((sum, [, n]) => sum + (n as number), 0)).toBe(120);
    const items = [...tallyBox.matchAll(/<details><summary>[^]*?<\/summary><p>([^]*?)<\/p><\/details>/g)].flatMap((m) => (m[1] as string).split(" · "));
    expect(items).toHaveLength(120);
    for (const file of files.filter((f) => f !== "quiet-7.html")) expect(items.filter((item) => item.startsWith(`<a href="cases/${file}">`))).toHaveLength(1);
    // No page: plain text. The same title twice: the case ids tell them apart.
    expect(items.filter((item) => item === "Quiet-7")).toHaveLength(1);
    expect(items).toContain('<a href="cases/twin-a.html">Twin (twin-a)</a>');
    expect(items).toContain('<a href="cases/twin-b.html">Twin (twin-b)</a>');
    expect(tallyBox).toContain('<summary><b>1</b> other outcomes</summary><p><a href="cases/mystery.html">Mystery</a></p>');
  });

  it("shows four setbacks, night first then one of each kind, and folds the rest away", () => {
    const fold = wrongBox.indexOf("<details><summary>");
    const shown = [...wrongBox.slice(0, fold).matchAll(/<p>([^]*?)<\/p>/g)].map((m) => m[1] as string);
    const all = [...wrongBox.matchAll(/<p>([^]*?)<\/p>/g)].map((m) => m[1] as string);
    // 2 night lines, 3 stopped runs, 3 rejected fixes, 25 projects that couldn't be tested, 6 cold cases.
    expect(all).toHaveLength(39);
    expect(new Set(all).size).toBe(39);
    for (const line of all) expect(html.split(line)).toHaveLength(2);
    expect(wrongBox).toContain("<details><summary>35 more</summary>");
    expect(shown).toHaveLength(4);
    expect(shown[0]).toMatch(/^Of 10 known failing tests, the night found 5 and missed 5\.$/);
    expect(shown[1]).toMatch(/^<strong>The night shift<\/strong> was knocked out once, at \d\d:\d\d, and picked up where it left off\.$/);
    expect(shown[2]).toMatch(/^<strong>Failed-1<\/strong>’s run stopped early\./);
    expect(shown[3]).toMatch(/^<strong>Rejected-1<\/strong> had its fix rejected\./);
    const rest = all.slice(4);
    expect(rest[0]).toMatch(/^<strong>Install-1<\/strong> wouldn’t install/);
    expect(rest[1]).toMatch(/^<strong>Cold-1<\/strong> went cold\./);
    expect(rest[2]).toMatch(/^<strong>Failed-2<\/strong>’s run stopped early\./);
  });

  it("keeps the closed summaries on a printed front page, and hides closed details on the case pages", () => {
    const print = /@media print\{([^]*?)\n\}/.exec(html)?.[1] ?? "";
    expect(print).toContain("details:not([open]){display:none}");
    expect(print).toContain(".front-notes details:not([open]){display:block}");
    expect(print.indexOf(".front-notes details")).toBeGreaterThan(print.indexOf("details:not([open]){display:none}"));
    expect(html).not.toMatch(/<script/i);
  });
});

describe("page A1: safety", () => {
  it("escapes hostile ids, reasons, prose and URLs", () => {
    const evil = `<img src=x onerror="alert(1)">'"`;
    const facts = smokeFacts();
    const first = facts.cases[0] as GazetteFacts["cases"][number];
    facts.cases[0] = { ...first, caseId: evil, repo: "javascript:alert(1)", reasons: [`boom ${evil}`] };
    facts.needsAttention[0] = { caseId: evil, reason: `boom ${evil}` };
    const page = renderGazettePage(facts, { headline: `<script>x</script>`, intro: evil, signoff: evil }, { casePages: new Set(["case-01.html"]) });
    expect(page).not.toContain("<img src=x");
    expect(page).not.toMatch(/<script/i);
    expect(page).not.toMatch(/href="javascript/i);
    expect(page).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&quot;");
    expect(page).toContain('href="cases/case-01.html"');
    // No attribute named onerror: quoted values (escaped text) set aside.
    for (const tag of page.match(/<[a-z][^>]*>/g) ?? []) expect(tag.replace(/"[^"]*"/g, '""')).not.toMatch(/\sonerror=/);
  });

  it("builds the lead's evidence clipping from counts only, escaping hostile evidence", () => {
    const evil = `<img src=x onerror="alert(1)">`;
    const facts = ccFacts(join(ROOT, "evil-exhibit"));
    const first = facts.cases[0] as GazetteCase;
    const id = (x: string) => `${x}${evil}`;
    facts.cases[0] = {
      ...first,
      victim: id(first.victim ?? ""),
      culprits: first.culprits.map(id),
      evidence: first.evidence.map((row) => ({ ...row, order: row.order.map(id) })),
    };
    const page = renderGazettePage(facts);
    const clipping = page.slice(page.indexOf('<div class="exhibit"'), page.indexOf("</ul></div>", page.indexOf('<div class="exhibit"')));
    expect(clipping).toContain("<li>");
    expect(clipping).not.toContain("<img");
    expect(clipping).not.toContain("onerror");
    // Every row's text is plain words, marks and numbers, with no markup of its own.
    for (const [, label, result] of clipping.matchAll(/<li><span>([^<]*)<\/span> <b>([^<]*)<\/b><\/li>/g)) {
      expect(label).toMatch(/^[A-Za-z ]+$/);
      expect(result).toMatch(/^[✔✘] (passes|fails)( \d+ of \d+)?$/);
    }
    expect(page).not.toContain("<img src=x");
  });

  it("loads nothing from the network and links out only to validated pull requests", () => {
    const html = renderGazettePage(smokeFacts(), undefined, { artifacts: true });
    expect(html).not.toMatch(/<script|@import|<link/i);
    for (const [, url] of html.matchAll(/url\("?([^")]*)"?\)/g)) expect(url).toMatch(/^(assets\/fonts\/[\w-]+\.woff2|data:image\/svg\+xml,|#crease)/);
    for (const [, src] of html.matchAll(/\ssrc="([^"]*)"/g)) expect(src).toMatch(/^assets\/[\w-]+\.webp$/);
    for (const [, href] of html.matchAll(/\shref="([^"]*)"/g)) expect(href).toMatch(/^(cases\/|gazette\.(md|json)$|https:\/\/github\.com\/)/);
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

describe("fonts", () => {
  const FILES = ["Chomsky.woff2", "Newsreader.woff2", "Newsreader-Italic.woff2", "SourceSerif4.woff2", "SourceSerif4-Italic.woff2", "CourierPrime-Regular.woff2"];
  const LICENCES = ["Chomsky-OFL.txt", "Newsreader-OFL.txt", "SourceSerif4-OFL.txt", "CourierPrime-OFL.txt"];

  it("ships the four families and their OFL licences in assets/report/fonts, each under 1 MB", () => {
    expect(REPORT_FONTS.map((f) => f.file)).toEqual(FILES);
    const dir = join(defaultAssetsDir(), "fonts");
    expect(new Set(readdirSync(dir))).toEqual(new Set([...FILES, ...LICENCES]));
    for (const name of LICENCES) expect(readFileSync(join(dir, name), "utf8")).toMatch(/SIL OPEN FONT LICENSE/i);
    for (const name of FILES) expect(readFileSync(join(dir, name)).length).toBeLessThan(1024 * 1024);
  });

  it("copies the font files and licences to the night's assets/fonts, and declares only those", () => {
    const dir = mkdtempSync(join(tmpdir(), "fonts-"));
    try {
      const night = join(dir, "night");
      copyNightFonts(night);
      expect(new Set(readdirSync(join(night, "assets", "fonts")))).toEqual(new Set([...FILES, ...LICENCES]));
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

  it("writes index.html next to gazette.md and ships the art and the fonts in assets/", () => {
    const facts = smokeFacts();
    saveGazette(dir, { facts });
    const night = join(dir, facts.night);
    expect(readdirSync(night).sort((a, b) => a.localeCompare(b))).toEqual(["assets", "gazette.json", "gazette.md", "index.html"]);
    expect(readdirSync(join(night, "assets")).sort((a, b) => a.localeCompare(b))).toEqual(["cat.webp", "file.webp", "fonts", "night-office.webp", "title.webp", "wall.webp"]);
    expect(readdirSync(join(night, "assets", "fonts"))).toHaveLength(10);
    const html = readFileSync(join(night, "index.html"), "utf8");
    expect(html).not.toContain('href="cases/');
    expect(JSON.parse(readFileSync(join(night, "gazette.json"), "utf8"))).toEqual({ facts });
  });

  it("links only the case pages that exist", () => {
    const facts = smokeFacts();
    mkdirSync(join(dir, facts.night, "cases"), { recursive: true });
    writeFileSync(join(dir, facts.night, "cases", "pyro5.html"), "x");
    saveGazette(dir, { facts });
    const html = readFileSync(join(dir, facts.night, "index.html"), "utf8");
    expect(html).toContain('href="cases/pyro5.html"');
    expect(html).not.toContain('href="cases/mdutils.html"');
    expect(existsSync(join(dir, facts.night, "assets", "cat-avatar.png"))).toBe(false);
  });
});
