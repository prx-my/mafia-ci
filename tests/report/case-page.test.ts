import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { breakableId, renderCasePage } from "../../src/report/case-page.js";
import { writeEvidencePages } from "../../src/report/evidence-page.js";
import { saveGazette, type GazetteCase } from "../../src/report/gazette.js";
import type { CaseRecord } from "../../src/workflow/night.js";
import { CC_ACCOMPLICE, CC_CULPRIT, CC_PROSE, CC_VICTIM, ccCase, writeCcNight } from "./cookiecutter-night.js";
import { MISSING_TARGET_REASON, smokeFacts } from "./smoke-fixture.js";

const ROOT = mkdtempSync(join(tmpdir(), "gazette-a2-"));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const caseOf = (id: string) => smokeFacts().cases.find((c) => c.caseId === id) as GazetteCase;
const page = (c: GazetteCase, record?: CaseRecord) => renderCasePage({ case: c, night: "2026-12-20", page: 3, ...(record ? { record } : {}) });
const marks = (html: string, landmarks: readonly string[]) => landmarks.map((mark) => html.indexOf(mark));
const ascending = (xs: number[]) => xs.every((x, i) => x >= 0 && (i === 0 || x > (xs[i - 1] as number)));

describe("page A2: the cookiecutter case", () => {
  const offline = readFileSync(join(writeCcNight(join(ROOT, "offline")), "cases", "cookiecutter.html"), "utf8");
  const prose = readFileSync(join(writeCcNight(join(ROOT, "prose"), CC_PROSE), "cases", "cookiecutter.html"), "utf8");

  it("follows the mockup's order, from the folio to the footnotes", () => {
    for (const html of [offline, prose]) {
      expect(
        ascending(
          marks(html, [
            '<div class="folio">',
            '<div class="case-title">',
            '<p class="continued">',
            '<div class="record">',
            'src="../assets/wall.webp"',
            '<h3 id="judge">The Judge’s ruling</h3>',
            '<div class="investigation">',
            "<h3>Who did it",
            "<h3>Who got hurt",
            '<h3 id="detective">The Detective’s case</h3>',
            "<table",
            '<h3 id="doctor">The Doctor’s save</h3>',
            '<pre class="clip"',
            "<summary>Read the complete patch</summary>",
            '<section class="names"',
          ]),
        ),
      ).toBe(true);
      expect(html).toContain(
        '<div class="folio"><span><a href="../index.html"><time datetime="2026-12-20">Sunday, 20 December 2026</time></a></span><span class="smallplate">The Night Shift Gazette</span><span><b style="font-weight:400">Mafia CI Edition &nbsp; </b><strong>A2</strong></span></div>',
      );
      expect(html).toContain(
        '<p class="continued"><a href="../index.html"><em>Continued from Page A1.</em></a> <strong>The fix is ready for local review.</strong> No SonarQube gate applies here, and no pull request was sent upstream.</p>',
      );
      expect(html).not.toContain("FRONT PAGE");
    }
  });

  it("names who did it and who got hurt in plain words, footnoted to their full ids", () => {
    expect(offline).toContain('<section><h3>Who did it <sup><a href="#note-1">1</a></sup></h3>\n<span class="alias">The subdirectories test</span>');
    expect(offline).toContain("<p>Its fixture left cookiecutter-pytest-plugin in a configuration directory shared for the whole test session.</p>");
    expect(offline).toContain('<section><h3>Who got hurt <sup><a href="#note-2">2</a></sup></h3>\n<span class="alias">The existing cookiecutter test</span>');
    expect(offline).toContain(`<dt id="note-1">1. Subdirectories</dt><dd><code>${breakableId(CC_CULPRIT)}</code></dd>`);
    expect(offline).toContain(`<dt id="note-2">2. Existing cookiecutter</dt><dd><code>${breakableId(CC_VICTIM)}</code></dd>`);
    expect(breakableId(CC_VICTIM)).toBe(
      "tests/<wbr>repository/<wbr>test_<wbr>determine_<wbr>repo_<wbr>dir_<wbr>finds_<wbr>existing_<wbr>cookiecutter.py::<wbr>test_<wbr>should_<wbr>find_<wbr>existing_<wbr>cookiecutter",
    );
    expect(offline).toContain(
      'Full test names from <a href="https://github.com/cookiecutter/cookiecutter/tree/c88fbe921c97c58b65f1883ba90a0ab53cc91b34" rel="external noopener noreferrer">Cookiecutter at c88fbe9</a>',
    );
    expect(offline).toContain(`<p>Another test, <code>${CC_ACCOMPLICE.split("::")[1]}</code>, also triggered the failure. <a href="../gazette.json">See the run data.</a></p>`);
  });

  it("shows the Detective's case as a results table in plain words, with the run after the fix", () => {
    expect(offline).toContain('<p class="role">The Detective reran the tests in different orders until one order always failed.</p>');
    expect(offline).toContain('<tr><th scope="row">Existing cookiecutter alone</th><td><i>✓</i>5/5 passed</td></tr>');
    expect(offline).toContain('<tr><th scope="row">Subdirectories earlier, in a run of four tests</th><td class="fail"><i>✕</i>5/5 failed</td></tr>');
    expect(offline).toContain('<tr><th scope="row">Subdirectories first</th><td class="fail"><i>✕</i>5/5 failed</td></tr>');
    expect(offline).toContain('<tr><th scope="row">Existing cookiecutter first</th><td><i>✓</i>1/1 passed</td></tr>');
    expect(offline).toContain('<tr><th scope="row"><em>After the fix</em> · Subdirectories first</th><td><i>✓</i>5/5 passed</td></tr>');
    expect(offline).toContain("<p>Reversing the order let both tests pass. After the fix, both passed in the original order too.</p>");
  });

  it("gives the Judge's ruling: 8 of 8 passed, and every check in a disclosure", () => {
    expect(offline).toContain("<h4>8 of 8 passed</h4>");
    expect(offline).toContain("<p class=\"role\">The Judge checked Tirion’s fix on this machine.</p>");
    expect(offline).toContain("<p>No new failures in 10 fresh random orders. There were already 107 failing tests.</p>");
    expect(offline).toContain(
      '<details><summary>See all 8 local checks</summary><ol role="list">' +
        [
          "The patch didn’t skip or weaken any tests.",
          "The pair failed all 5 times before the fix.",
          "107 tests already failed in the usual order before the fix.",
          "The same pair passed all 5 times after the fix.",
          "The affected test passed on its own.",
          "Both tests passed in reverse order.",
          "The full suite had no new failures.",
          "10 of 10 fresh orders had no new failures.",
        ]
          .map((s) => `<li>${s}</li>`)
          .join("") +
        "</ol></details>",
    );
  });

  it("prints the Doctor's save: the size, the change, the clipping and the complete patch", () => {
    expect(offline).toContain("<p>Tirion changed one file (+11 lines, −3). The change cleans up after the test.</p>");
    expect(prose).toContain("<p>Tirion changed one file (+11 lines, −3). The fixture now removes only the directories it created.</p>");
    for (const html of [offline, prose]) {
      expect(html).toContain(
        '<pre class="clip" aria-label="Excerpt from the patch"><span class="del">-    return subdir_template_path</span><span class="add">+    yield subdir_template_path</span><span class="add">+</span>',
      );
      expect(html).toContain('<span class="add">+        shutil.rmtree(subdir_template_path, ignore_errors=True)</span></pre>');
      expect(html).toContain('<span class="del">-    if not os.path.exists(cloned_template_path):</span>\n<span class="add">+    created_template_path = not os.path.exists(cloned_template_path)</span>');
      expect(html).toContain("<span>--- a/tests/repository/test_determine_repo_dir_finds_subdirectories.py</span>");
      expect(html).not.toContain("…");
    }
  });

  it("uses the model's headline and deck when the case prose passed its checks", () => {
    expect(offline).toContain("<h2>Cookiecutter: one test was breaking another</h2>\n<p class=\"deck\">16 runs proved which test broke which. The fix is ready for local review.</p>");
    expect(prose).toContain('<h2>A stray folder trips up Cookiecutter</h2>\n<p class="deck">Two tests tried to create the same directory. A cleanup fix passed all 8 local checks.</p>');
  });
});

describe("page A2: tests run alone", () => {
  it("says in the Detective's case which tests failed in every order and what running them alone showed", () => {
    const c = ccCase(join(ROOT, "alone"));
    expect(page(c)).not.toContain("failed in every order");
    const html = page({ ...c, aloneChecks: { alwaysFailing: 3, checked: 3, promoted: [c.victim as string], failedAlone: ["a", "b"], unchecked: 0 } });
    const detective = html.slice(html.indexOf('<h3 id="detective">'), html.indexOf("</section>", html.indexOf('<h3 id="detective">')));
    expect(detective).toContain(
      "<p>The Detective ran three tests that failed in every order on their own; one passed alone, so it became a suspect; two failed alone too, so they are broken whatever the order.</p>",
    );
  });
});

describe("page A2+: other cases", () => {
  it("says the Doctor couldn't save a rejected fix, and why", () => {
    const html = page({ ...ccCase(join(ROOT, "rejected")), verdict: "repair-rejected:fresh-orders", reasons: ["fresh-orders: seed 9: tests/x.py::t failed"] });
    expect(html).toContain('<h3 id="doctor">The Doctor couldn’t save it</h3>');
    expect(html).toContain("<strong>The fix was rejected.</strong>");
    expect(html).toContain("<strong>A3</strong>");
  });

  it("says no fix was attempted for a proven case without one", () => {
    const c: GazetteCase = { ...ccCase(join(ROOT, "nofix")), verdict: "proven", attempts: 0 };
    delete c.fix;
    delete c.checks;
    delete c.checkList;
    const html = page(c);
    expect(html).toContain("<p>No fix was attempted.</p>");
    expect(html).toContain("<strong>The cause is proven; no fix yet.</strong>");
    expect(html).not.toContain("The Judge’s ruling");
  });

  it("gives a skipped case a short page: folio, verdict, reasons and footnotes", () => {
    const record = { caseId: "mdutils-clean", reason: MISSING_TARGET_REASON } as CaseRecord;
    const html = page({ ...caseOf("ecs-crd-cli-d90757d") }, record);
    expect(html).toContain("<h2>Ecs-crd-cli-d90757d: skipped: only one test</h2>");
    expect(html).toContain('<p class="deck">The project has only one test, so there&#39;s no order to change.</p>');
    expect(html).toContain('src="../assets/file.webp"');
    expect(html).not.toContain("Who did it");
    expect(html).not.toContain("<table");
    const beam = page(caseOf("beam"));
    expect(beam).toContain("<strong>The run on Beam stopped early.</strong>");
    expect(beam).toContain("isn&#39;t installed.");
    expect(beam).not.toContain("conftest.py:26");
  });

  it("escapes hostile ids, explanations, diffs and URLs", () => {
    const evil = `<img src=x onerror="alert(1)">'"`;
    const c: GazetteCase = {
      ...ccCase(join(ROOT, "evil")),
      caseId: evil,
      repo: "javascript:alert(1)",
      victim: `tests/${evil}.py::t`,
      leakExplanation: evil,
      fix: { files: 1, additions: 1, deletions: 0, excerpt: `+${evil}` },
      pr: { number: 7, url: "javascript:alert(1)" },
    };
    const html = renderCasePage({ case: c, night: "2026-12-20", diff: `+${evil}`, sonarUrl: "javascript:alert(2)" });
    expect(html).not.toContain("<img src=x");
    expect(html).not.toMatch(/href="javascript/i);
    for (const tag of html.match(/<[a-z][^>]*>/g) ?? []) expect(tag.replace(/"[^"]*"/g, '""')).not.toMatch(/\sonerror=/);
    expect(html).toContain("&lt;img src=x");
  });

  it("loads nothing from the network and links out only to GitHub, the PR and SonarQube", () => {
    const c: GazetteCase = { ...ccCase(join(ROOT, "links")), pr: { number: 9, url: "https://github.com/prx-my/cookiecutter-mafia/pull/9" }, gate: "OK" };
    const html = renderCasePage({ case: c, night: "2026-12-20", sonarUrl: "https://sonarcloud.io/summary/new_code?id=x&pullRequest=9", runData: true });
    expect(html).not.toMatch(/<script|@import|<link/i);
    for (const [, url] of html.matchAll(/url\("?([^")]*)"?\)/g)) expect(url).toMatch(/^(\.\.\/assets\/fonts\/[\w-]+\.woff2|data:image\/svg\+xml,|#crease)/);
    for (const [, src] of html.matchAll(/\ssrc="([^"]*)"/g)) expect(src).toMatch(/^\.\.\/assets\/[\w-]+\.webp$/);
    const hrefs = [...html.matchAll(/\shref="([^"]*)"/g)].map((m) => m[1] as string);
    for (const href of hrefs) expect(href).toMatch(/^(\.\.\/index\.html|\.\.\/gazette\.json|#note-\d+|https:\/\/github\.com\/|https:\/\/sonarcloud\.io\/)/);
    expect(html).toContain("SonarQube approved");
  });
});

describe("writeEvidencePages", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "case-pages-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("writes one numbered page per case, and the front page jumps to each", () => {
    const facts = smokeFacts();
    const paths = { stateDir: join(dir, "state"), runsDir: join(dir, "runs") };
    const files = writeEvidencePages(paths, facts.night, facts, []);
    expect(files).toHaveLength(13);
    saveGazette(paths.runsDir, { facts });
    const night = join(paths.runsDir, facts.night);
    expect(readdirSync(join(night, "cases"))).toHaveLength(13);
    facts.cases.forEach((c, i) => {
      const html = readFileSync(files[i] as string, "utf8");
      expect(html).toContain(`<strong>A${i + 2}</strong>`);
      expect(readFileSync(join(night, "index.html"), "utf8")).toContain(`class="jump">Continued on Page A${i + 2}</a>`);
      expect(c.caseId.length).toBeGreaterThan(0);
    });
  });

  it("gives the pages the prose saveGazette writes after them", () => {
    const night = writeCcNight(join(dir, "late"));
    expect(readFileSync(join(night, "cases", "cookiecutter.html"), "utf8")).toContain("<h2>Cookiecutter: one test was breaking another</h2>");
    // The publish order: pages first (no prose saved yet), then gazette.json with the new prose.
    const facts = JSON.parse(readFileSync(join(night, "gazette.json"), "utf8")).facts;
    saveGazette(join(dir, "late", "runs"), { facts, prose: CC_PROSE });
    expect(readFileSync(join(night, "cases", "cookiecutter.html"), "utf8")).toContain("<h2>A stray folder trips up Cookiecutter</h2>");
  });
});
