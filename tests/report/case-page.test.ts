import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderCasePage } from "../../src/report/case-page.js";
import { writeEvidencePages } from "../../src/report/evidence-page.js";
import { saveGazette, type GazetteCase } from "../../src/report/gazette.js";
import { smokeFacts } from "./smoke-fixture.js";

const caseOf = (id: string) => smokeFacts().cases.find((c) => c.caseId === id) as GazetteCase;
const page = (c: GazetteCase) => renderCasePage({ case: c, night: "2026-12-20", counts: smokeFacts().counts });

/** The page with every <details>…</details> block removed (what shows before any disclosure opens). */
function outsideDetails(html: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const open = html.indexOf("<details", at);
    if (open < 0) return out + html.slice(at);
    out += html.slice(at, open);
    const close = html.indexOf("</details>", open);
    at = close < 0 ? html.length : close + "</details>".length;
  }
}
const section = (html: string, id: string) => {
  const start = html.indexOf(`<section id="${id}"`);
  return start < 0 ? "" : html.slice(start, html.indexOf("\n</section>", start));
};

describe("the illustrated case page", () => {
  it("mdutils: proven, thread, four views, the 98-test order collapsed with the full list in a disclosure", () => {
    const html = page(caseOf("mdutils"));
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    for (const id of ["office", "wall", "file", "replay"]) expect(html).toContain(`<section id="${id}" class="view"`);
    expect(html).toContain('<svg class="thread"');
    expect(html).toContain('<b class="note" style="left:10.6%;top:31%;width:12.2%;height:5%">Culprit</b>');
    expect(html).toContain(">1/1 failed</b>");
    expect(html).toContain('<a class="primary" href="#wall">Investigate the order</a>');
    expect(html).toContain("Culprit <code>test_create_file</code> · Victim <code>test_create_md_file</code>");
    expect(html).toContain('href="../index.html#cases"');

    const long = html.slice(html.indexOf("<summary>Show all 98 tests</summary>"));
    const list = long.slice(0, long.indexOf("</ol>"));
    expect(list.match(/<li>/g)).toHaveLength(98);
    expect(list).toContain("<mark>tests/test_mdutils.py::TestMdUtils::test_create_md_file</mark>");
    expect(outsideDetails(html)).not.toContain("test_case_17");

    const replay = section(html, "replay");
    expect(replay).toContain("Recorded results · No tests run here");
    const labels = ["Victim alone", "Original order · 98 tests", "Culprit then victim · 2 tests", "Victim first · 2 tests"].map((l) => replay.indexOf(`<b>${l}</b>`));
    expect(labels.every((i) => i >= 0)).toBe(true);
    expect([...labels].sort((a, b) => a - b)).toEqual(labels);
    expect(replay).toContain("After <code>test_create_file</code>, <code>test_create_md_file</code> failed in 1 of 1 run.");
    expect(html).toContain("Leak not classified.");
    expect(html).toContain("8 of 8 checks passed on the last judged attempt.");
  });

  it("pyro5: rejected, with the seed 9 reason", () => {
    const html = page(caseOf("pyro5"));
    expect(html).toContain('<strong class="fail">Repair rejected</strong> · Culprit proven');
    expect(html).toContain("Fresh orders, seed 9: testGetInterface failed.");
    expect(html).toContain("<pre>fresh-orders: seed 9: tests/test_socketutil.py::TestSocketutil::testGetInterface failed</pre>");
    expect(html).toContain('<svg class="thread"');
  });

  it("bottle-neck: inconclusive observations without accusation or thread", () => {
    const html = page(caseOf("bottle-neck-ebc670a"));
    expect(html).not.toMatch(/culprit/i);
    expect(html).not.toContain('class="thread"');
    expect(html).toContain("Inspect observations");
    expect(html).toContain(">Unresolved</b>");
    const replay = section(html, "replay");
    expect(replay).toContain("<b>Set 1 · Recorded order</b>");
    expect(replay).toContain("<b>Set 1 · Control</b>");
    expect(replay).toContain("<b>Set 2 · Alone</b>");
  });

  it("beam: failed, a short reason in flow and the traceback only inside a disclosure", () => {
    const html = page(caseOf("beam"));
    const visible = outsideDetails(html);
    expect(visible).toContain("Run failed");
    expect(visible).toContain("Collection stopped. Python couldn&#39;t find google.");
    expect(visible).not.toContain("conftest.py:26");
    expect(visible).not.toContain("ModuleNotFoundError");
    expect(html).toContain("conftest.py:26: in &lt;module&gt;");
    expect(html).toContain('<a class="primary" href="#file">See why it stopped</a>');
    expect(html).not.toContain('id="wall"');
    expect(html).not.toContain('id="replay"');
  });

  it("regex4ocr: no victim, a finding and no wall or replay", () => {
    const html = page(caseOf("regex4ocr"));
    expect(html).toContain("No victim found");
    expect(html).toContain("No order-dependent failure surfaced in the orders tested.");
    expect(html).toContain('<a class="primary" href="#file">Read finding</a>');
    expect(html).not.toContain('id="wall"');
    expect(html).not.toContain('id="replay"');
    expect(html).not.toMatch(/culprit/i);
  });

  it("uses only relative local art, no remote resource and one small script", () => {
    for (const c of smokeFacts().cases) {
      const html = page(c);
      const sources = [...html.matchAll(/\ssrc="([^"]*)"/g)].map((m) => m[1] as string);
      expect(sources.length).toBeGreaterThan(0);
      for (const src of sources) {
        expect(src).not.toContain("http");
        expect(src.startsWith("../assets/")).toBe(true);
      }
      expect(html.match(/<script/g)).toHaveLength(1);
      expect(html).not.toMatch(/@import|url\(|@font-face|fetch\(|audio/i);
    }
  });

  it("escapes hostile ids, reasons and test names", () => {
    const evil = `<img src=x onerror="alert(1)">'"`;
    const html = page({ ...caseOf("pyro5"), caseId: evil, repo: "javascript:alert(1)", reasons: [`boom ${evil}`], victim: `t.py::${evil}` });
    expect(html).not.toContain("<img src=x");
    expect(html).not.toMatch(/href="javascript/i);
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&quot;");
    for (const tag of html.match(/<[a-z][^>]*>/g) ?? []) expect(tag).not.toMatch(/\sonerror=/);
  });
});

describe("writing a page per case", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "case-page-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("writes all 13 pages, and the front page links every register row to an existing page", () => {
    const facts = smokeFacts();
    const runsDir = join(dir, "runs");
    const written = writeEvidencePages({ stateDir: join(dir, "state"), runsDir }, facts.night, facts, []);
    expect(written).toHaveLength(13);
    expect(readdirSync(join(runsDir, facts.night, "cases"))).toHaveLength(13);
    expect(existsSync(join(runsDir, facts.night, "cases", "beam.html"))).toBe(true);
    saveGazette(runsDir, { facts });
    const index = readFileSync(join(runsDir, facts.night, "index.html"), "utf8");
    const rows = [...index.matchAll(/class="entry" href="([^"]+)"/g)].map((m) => m[1] as string);
    expect(rows).toHaveLength(13);
    for (const href of rows) {
      expect(href.startsWith("cases/")).toBe(true);
      expect(existsSync(join(runsDir, facts.night, href))).toBe(true);
    }
    expect(index).not.toContain('<details id="report-');
  });
});
