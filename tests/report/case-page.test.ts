import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NOTE_BOUNDS, fitNote, renderCasePage, type Area } from "../../src/report/case-page.js";
import { writeEvidencePages } from "../../src/report/evidence-page.js";
import { defaultAssetsDir } from "../../src/report/gazette-page.js";
import { saveGazette, type GazetteCase } from "../../src/report/gazette.js";
import type { CaseRecord } from "../../src/workflow/night.js";
import { MISSING_TARGET_REASON, smokeFacts } from "./smoke-fixture.js";

const caseOf = (id: string) => smokeFacts().cases.find((c) => c.caseId === id) as GazetteCase;
const page = (c: GazetteCase, record?: CaseRecord) =>
  renderCasePage({ case: c, night: "2026-12-20", counts: smokeFacts().counts, ...(record ? { record } : {}) });

const OPEN = '<script type="application/json" id="mc-data">';
interface Data {
  name: string;
  label: string;
  proven: boolean;
  wall: boolean;
  culprits: { short: string; full: string }[];
  victim: { short: string; full: string } | null;
  clues: string[];
  rows: { label: string; result: string; names: string[]; full: string[]; victimAt: number }[];
  steps: { row: number; label: string; say: string }[];
  reasons: string[];
  raw: string[];
  areas: Record<string, Area[]>;
}
/** The page's data block, parsed. */
function dataOf(html: string): Data {
  const start = html.indexOf(OPEN);
  expect(start).toBeGreaterThan(0);
  const body = html.slice(start + OPEN.length, html.indexOf("</script>", start));
  return JSON.parse(body) as Data;
}
/** The stage markup (#mc014 … its status bar). */
const stageOf = (html: string) => html.slice(html.indexOf('<div id="mc014"'), html.indexOf('<div class="linear"'));
/** The JS-off record, with every <details>…</details> block removed. */
function linearOutsideDetails(html: string): string {
  const linear = html.slice(html.indexOf('<div class="linear"'), html.indexOf(OPEN));
  let out = "";
  let at = 0;
  for (;;) {
    const open = linear.indexOf("<details", at);
    if (open < 0) return out + linear.slice(at);
    out += linear.slice(at, open);
    const close = linear.indexOf("</details>", open);
    at = close < 0 ? linear.length : close + "</details>".length;
  }
}

describe("the ported case stage", () => {
  it("is the prototype's stage: plates, status bar with the logo, hints and sound, modal sheet and shared assets", () => {
    const html = page(caseOf("mdutils"));
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    const stage = stageOf(html);
    for (const part of ['class="mcview"', 'class="scene"', 'class="points"', 'class="under"', 'class="overlay" hidden', 'class="vfx"', 'class="rain"', 'class="status"']) {
      expect(stage).toContain(part);
    }
    expect(stage).toContain('<img alt="Mafia CI" src="../assets/title.webp">');
    expect(stage).toContain('data-do="audio" aria-pressed="false"');
    expect(stage).toContain('role="dialog" aria-modal="true"');
    expect(html).toContain('<link rel="stylesheet" href="../assets/case.css">');
    expect(html).toContain('<script src="../assets/case.js" defer></script>');
    expect(html).not.toContain("<style");
    expect(html.match(/<script/g)).toHaveLength(2);
  });

  it("mdutils: culprit, victim and the recorded rows in the data block; names on the wall; thread; the 98-test order", () => {
    const html = page(caseOf("mdutils"));
    const data = dataOf(html);
    expect(data.proven).toBe(true);
    expect(data.culprits).toEqual([{ short: "test_create_file", full: "tests/test_fileutils/test_fileutils.py::TestMarkdownFile::test_create_file" }]);
    expect(data.victim).toEqual({ short: "test_create_md_file", full: "tests/test_mdutils.py::TestMdUtils::test_create_md_file" });
    expect(data.clues).toEqual(["victim", "suspect", "order"]);
    expect(data.steps.map((s) => s.label)).toEqual(["On its own", "Original run of 98 tests", "Right after the test that breaks it", "Check: failing test first"]);
    expect(data.steps.map((s) => data.rows[s.row]?.result)).toEqual(["Passed 5 of 5", "Failed 5 of 5", "Failed 1 of 1", "Passed 1 of 1"]);
    expect(data.steps.map((s) => s.say)).toEqual([
      "test_create_md_file passed 5 out of 5 times on its own.",
      "test_create_md_file failed 5 out of 5 times in the original run of 98 tests.",
      "test_create_md_file failed 1 out of 1 time right after test_create_file.",
      "test_create_md_file passed 1 out of 1 time when it ran before test_create_file.",
    ]);
    const original = data.rows[data.steps[1]?.row as number];
    expect(original?.full).toHaveLength(98);
    expect(original?.victimAt).toBe(97);

    const stage = stageOf(html);
    expect(stage).toContain("<span>test_<wbr>create_<wbr>file</span><i aria-hidden=\"true\">✓</i></b>");
    expect(stage).toContain('<span>test_<wbr>create_<wbr>md_<wbr>file</span><i class="x" aria-hidden="true">×</i></b>');
    // The evidence notes: the proving order's length in the centre, its plain result on the slip.
    expect(stage).toMatch(/<b class="note n-centre" style="[^"]*"><span>2 tests<\/span><\/b>/);
    expect(stage).toMatch(/<b class="note n-result" style="[^"]*"><span>failed every time<\/span><\/b>/);
    const wallNotes = stage.slice(stage.indexOf('<div class="type wall"'), stage.indexOf('<div class="type book"'));
    expect(wallNotes).not.toMatch(/Culprit|Victim|Failed 1 of 1/);
    expect(stage).toContain('<p class="explain" data-view="office">Some tests only fail when another test runs before them');
    expect(stage).toContain('<svg class="web" hidden');
    expect(stage).toContain('<div class="bk-parties"><span>Culprit</span><span>test_create_file</span><span>Victim</span><span>test_create_md_file</span></div>');
    expect(stage).toContain('<b class="circled">Failed 1 of 1</b>');
    expect(stage).toContain('<div class="bk-stamp ok">Fixed, awaiting review</div>');
    expect(stage).toContain('<div class="bk-say">test_create_md_file fails only when test_create_file runs before test_create_md_file.</div>');
    expect(stage).not.toContain("IN REVIEW");
    // No patch, no Sonar link and no PR on the smoke night: the file shows none of them.
    expect(stage).not.toContain("View patch");
    expect(stage).not.toContain("bk-pr");

    expect(html).toContain("<summary>Show all 98 tests</summary>");
    expect(linearOutsideDetails(html)).not.toContain("test_bulk_");
  });

  it("pyro5: rejected, with the seed 9 reason", () => {
    const html = page(caseOf("pyro5"));
    const data = dataOf(html);
    expect(data.label).toBe("Fix rejected");
    expect(data.reasons).toEqual(["The fix made testGetInterface fail when the tests ran in a new random order (seed 9)."]);
    expect(data.raw).toEqual(["fresh-orders: seed 9: tests/test_socketutil.py::TestSocketutil::testGetInterface failed"]);
    expect(stageOf(html)).toContain('<div class="bk-stamp fail">Fix rejected</div>');
  });

  it("bottle-neck: inconclusive, the same stage without culprit, clues or thread", () => {
    const html = page(caseOf("bottle-neck-ebc670a"));
    const data = dataOf(html);
    expect(data.proven).toBe(false);
    expect(data.culprits).toEqual([]);
    expect(data.victim).toBeNull();
    expect(data.clues).toEqual([]);
    expect(data.wall).toBe(true);
    const keys = (view: string) => (data.areas[view] ?? []).map((a) => a[0]);
    expect(keys("wall")).not.toContain("suspect");
    expect(keys("wall")).not.toContain("solve");
    expect(keys("desk")).not.toContain("suspect");
    const labels = [...Object.values(data.areas).flat().map((a) => a[1]), ...data.rows.map((r) => r.label), ...data.steps.map((s) => `${s.label} ${s.say}`)];
    for (const label of labels) expect(label).not.toMatch(/culprit|victim/i);
    const stage = stageOf(html);
    expect(stage).not.toMatch(/culprit/i);
    expect(stage).not.toContain('class="web"');
    expect(stage).not.toContain("✓");
    // No test is proven, so the wall's notes stay blank (no caption notes).
    expect(stage).not.toContain('class="type wall"');
    expect(data.steps.map((s) => s.label)).toEqual([
      "Round 1 · On its own",
      "Round 1 · What we ran",
      "Round 1 · What we ran",
      "Round 1 · Check: order reversed",
      "Round 2 · On its own",
    ]);
  });

  it("beam: failed, the short reason in the file and the full traceback only inside a disclosure", () => {
    const html = page(caseOf("beam"));
    const data = dataOf(html);
    expect(data.reasons).toEqual(['The tests couldn\'t start: the Python package "google" isn\'t installed.']);
    expect(data.raw[0]).toContain("conftest.py:26: in <module>");
    expect(data.wall).toBe(false);
    expect(data.steps).toEqual([]);
    expect(data.areas.wall).toBeUndefined();
    const stage = stageOf(html);
    expect(stage).not.toContain("wall.webp");
    expect(stage).toContain('<div class="bk-foot">The tests couldn&#39;t start: the Python package &quot;google&quot; isn&#39;t installed.</div>');
    expect(stage).not.toContain("conftest");
    const visible = linearOutsideDetails(html);
    expect(visible).toContain("The tests couldn&#39;t start: the Python package &quot;google&quot; isn&#39;t installed.");
    expect(visible).not.toContain("ModuleNotFoundError");
    expect(html).toContain("conftest.py:26: in &lt;module&gt;");
  });

  it("regex4ocr: no victim, a finding, no wall and no replay", () => {
    const data = dataOf(page(caseOf("regex4ocr")));
    expect(data.label).toBe("No failing test found");
    expect(data.wall).toBe(false);
    expect(data.steps).toEqual([]);
    expect(Object.keys(data.areas).sort((a, b) => a.localeCompare(b))).toEqual(["desk", "office"]);
  });

  it("offers only hotspots with real data: no crew call, crash drill or review simulation", () => {
    for (const c of smokeFacts().cases) {
      const data = dataOf(page(c));
      const labels = Object.values(data.areas).flat().map((a) => a[1]);
      expect(labels).not.toContain("Call the crew");
      expect(labels).not.toContain("Recovery drill");
      expect(labels).not.toContain("Morning handover");
    }
    const script = readFileSync(join(defaultAssetsDir(), "case.js"), "utf8");
    for (const gone of ["openai", "setWidgetState", "drill", "Simulate approval", "Call the crew", "Power lost"]) expect(script).not.toContain(gone);
  });

  it("puts each wall pin on its note's thumbtack, clear of the note text, on a 720px plate", () => {
    const width = 720;
    const height = (width * 941) / 1672;
    const radius = 7.5;
    const bounds = Object.values(NOTE_BOUNDS).map(([x, y, w, h]) => [(x / 100) * width, (y / 100) * height, (w / 100) * width, (h / 100) * height] as const);
    for (const id of ["mdutils", "pyro5", "bottle-neck-ebc670a"]) {
      const wall = dataOf(page(caseOf(id))).areas.wall ?? [];
      expect(wall.length).toBeGreaterThan(3);
      for (const [key, , x, y, w, h, , px, py] of wall) {
        const cx = ((x + (w * (px ?? 50)) / 100) / 100) * width;
        const cy = ((y + (h * (py ?? 50)) / 100) / 100) * height;
        for (const [bx, by, bw, bh] of bounds) {
          const nx = Math.max(bx, Math.min(cx, bx + bw));
          const ny = Math.max(by, Math.min(cy, by + bh));
          expect(Math.hypot(cx - nx, cy - ny), `${id}: ${key}`).toBeGreaterThan(radius);
        }
      }
    }
  });

  it("sizes the names to fit their notes on a 720px plate", () => {
    expect(fitNote("test_create_file", NOTE_BOUNDS.left, 2)).toBeGreaterThanOrEqual(1);
    expect(fitNote("test_create_md_file", NOTE_BOUNDS.right, 2)).toBeGreaterThanOrEqual(1);
    expect(fitNote("test_a_rather_long_parametrised_name[case-with-many-parts-1]", NOTE_BOUNDS.left, 2)).toBeUndefined();
  });

  it("turns a missing PR target into one sentence, the raw text only in Technical details", () => {
    const html = page(caseOf("mdutils"), { reason: MISSING_TARGET_REASON } as unknown as CaseRecord);
    const data = dataOf(html);
    expect(data.reasons).toContain("No pull request: the target repo prx-my/mdutils-mafia doesn't exist.");
    expect(data.raw).toContain(MISSING_TARGET_REASON);
    expect(linearOutsideDetails(html)).not.toContain("GraphQL");
    expect(stageOf(html)).not.toContain("GraphQL");
  });

  it("keeps a JS-off record with the replay as chips", () => {
    const html = page(caseOf("mdutils"));
    expect(html).toContain('<div class="linear" id="facts">');
    expect(html).toContain('<li class="victim">test_create_md_file</li>');
    expect(html).toContain('<li class="more">… 94 more</li>');
    expect(html).toContain('<p class="result fail">Failed 5 of 5</p>');
  });

  it("uses only relative local art and no remote resource", () => {
    for (const c of smokeFacts().cases) {
      const html = page(c);
      const sources = [...html.matchAll(/\ssrc="([^"]*)"/g)].map((m) => m[1] as string);
      expect(sources.length).toBeGreaterThan(2);
      for (const src of sources) {
        expect(src).not.toContain("http");
        expect(src.startsWith("../assets/")).toBe(true);
      }
      expect(html).not.toMatch(/@import|url\(|@font-face|fetch\(/i);
    }
  });

  it("escapes hostile ids and reasons, in the markup and in the data block", () => {
    const evil = `</script><img src=x onerror="alert(1)">'"&`;
    const html = page({ ...caseOf("pyro5"), caseId: evil, repo: "javascript:alert(1)", reasons: [`boom ${evil}`], victim: `t.py::${evil}` });
    const start = html.indexOf(OPEN) + OPEN.length;
    const block = html.slice(start, html.indexOf("</script>", start));
    expect(block).not.toMatch(/[<>]/);
    const data = dataOf(html);
    expect(data.name).toBe(evil);
    expect(data.raw).toEqual([`boom ${evil}`]);
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    expect(html).not.toContain("<img src=x");
    expect(html).not.toMatch(/href="javascript/i);
    // No tag gains an onerror attribute (escaped text inside a quoted attribute value is inert).
    for (const tag of html.match(/<[a-z][^>]*>/g) ?? []) expect(tag.replace(/"[^"]*"/g, '""')).not.toMatch(/\sonerror=/);
  });
});

describe("writing a page per case", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "case-page-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("writes all 13 pages and the shared stage once, and the front page links every row to an existing page", () => {
    const facts = smokeFacts();
    const runsDir = join(dir, "runs");
    const paths = { stateDir: join(dir, "state"), runsDir };
    const written = writeEvidencePages(paths, facts.night, facts, []);
    expect(written).toHaveLength(13);
    expect(readdirSync(join(runsDir, facts.night, "cases"))).toHaveLength(13);
    expect(existsSync(join(runsDir, facts.night, "cases", "beam.html"))).toBe(true);

    const assets = join(runsDir, facts.night, "assets");
    for (const name of ["case.css", "case.js"]) {
      expect(readFileSync(join(assets, name))).toEqual(readFileSync(join(defaultAssetsDir(), name)));
      utimesSync(join(assets, name), new Date(2020, 0, 1), new Date(2020, 0, 1));
    }
    expect(existsSync(join(assets, "title.webp"))).toBe(true);
    expect(existsSync(join(assets, "cat-avatar.png"))).toBe(false);
    for (const file of written) expect(statSync(file).size).toBeLessThan(40_000);

    writeEvidencePages(paths, facts.night, facts, []);
    saveGazette(runsDir, { facts });
    for (const name of ["case.css", "case.js"]) expect(statSync(join(assets, name)).mtime.getFullYear()).toBe(2020);

    const index = readFileSync(join(runsDir, facts.night, "index.html"), "utf8");
    const rows = [...index.matchAll(/class="entry" href="([^"]+)"/g)].map((m) => m[1] as string);
    expect(rows).toHaveLength(13);
    for (const href of rows) {
      expect(href.startsWith("cases/")).toBe(true);
      expect(existsSync(join(runsDir, facts.night, href))).toBe(true);
    }
  });
});
