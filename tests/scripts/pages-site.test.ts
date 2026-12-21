import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildSite, nightEntry, publishedNights, renderIndex } from "../../scripts/pages-site.js";
import { GAZETTE_PAGES_URL } from "../../src/judge/github.js";
import { smokeFacts } from "../report/smoke-fixture.js";

let dir: string;
const runs = () => join(dir, "runs");
const site = () => join(dir, "_site");
const write = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

// A fake lenis package, so the tests need no installed dependency.
const lenis = () => join(dir, "lenis");
const build = () => buildSite(runs(), site(), { lenisDir: lenis() });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pages-site-"));
  write(join(lenis(), "dist", "lenis.min.js"), "/* lenis */");
  write(join(lenis(), "LICENSE"), "MIT License");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("buildSite", () => {
  it("writes an index and no nights when runs/ is missing or empty", () => {
    expect(build()).toEqual([]);
    expect(readFileSync(join(site(), "index.html"), "utf8")).toContain("<p>No nights published yet. ");
    mkdirSync(runs());
    expect(build()).toEqual([]);
  });

  it("stops when Lenis or its licence is missing", () => {
    rmSync(join(lenis(), "LICENSE"));
    expect(build).toThrow(/no licence file/);
    rmSync(lenis(), { recursive: true });
    expect(build).toThrow(/lenis\.min\.js is missing; run npm ci/);
  });

  it("shows the landing page with the sample edition before the first night", () => {
    build();
    const index = readFileSync(join(site(), "index.html"), "utf8");
    expect(index).toContain("<h1><span>The failing<br> test is often<br> innocent.</span></h1>");
    expect(index).not.toMatch(/\{\{\w+\}\}/);
    expect(index).toContain('<iframe id="readerFrame" title="The Night Shift Gazette, 20 December 2026, front page" src="sample/2026-12-20/index.html"');
    expect(index).toContain('href="sample/2026-12-20/index.html" target="_blank"');
    expect(index).toContain('data-src="sample/2026-12-20/cases/cookiecutter.html">Case page, A2</button>');
    expect(index).toContain("The real edition Mafia CI printed for the cookiecutter case.");
    expect(index).toContain('<h2>Gazette archive</h2><p>No nights published yet. <a href="#paper">');
    expect(index).toContain(`<link rel="canonical" href="${GAZETTE_PAGES_URL}/">`);
    expect(index).toContain('<script defer src="night.js"></script>');
    expect(index).not.toContain("base64");
    for (const file of ["sample/2026-12-20/index.html", "sample/2026-12-20/cases/cookiecutter.html", "vendor/lenis.min.js", "vendor/lenis.LICENSE.txt", "night.js", "assets/gazette-a1.webp", "llms.txt"]) {
      expect(existsSync(join(site(), file)), file).toBe(true);
    }
    expect(readFileSync(join(site(), "night.js"), "utf8")).toContain("script.src='vendor/lenis.min.js'");
    expect(readFileSync(join(site(), "vendor", "lenis.min.js"), "utf8")).toBe("/* lenis */");
    expect(readFileSync(join(site(), "vendor", "lenis.LICENSE.txt"), "utf8")).toBe("MIT License");
    expect(readFileSync(join(site(), "robots.txt"), "utf8")).toBe(`User-agent: *\nAllow: /\n\nSitemap: ${GAZETTE_PAGES_URL}/sitemap.xml\n`);
    expect(readFileSync(join(site(), "sitemap.xml"), "utf8")).toContain(`<url><loc>${GAZETTE_PAGES_URL}/</loc></url>\n</urlset>`);
  });

  it("puts the newest night and its first case in the reader, and lists every night", () => {
    const facts = smokeFacts();
    const caseId = facts.cases[0]!.caseId;
    write(join(runs(), "2026-12-19", "index.html"), "old");
    write(join(runs(), "2026-12-20", "index.html"), "new");
    write(join(runs(), "2026-12-20", "gazette.json"), JSON.stringify({ facts }));
    write(join(runs(), "2026-12-20", "cases", `${caseId}.html`), "case");
    write(join(runs(), "2026-12-20", "posted.json"), '{"discord":"123"}');
    write(join(runs(), "2026-12-20", "raw", "big.log"), "raw");

    expect(build()).toEqual(["2026-12-20", "2026-12-19"]);
    const index = readFileSync(join(site(), "index.html"), "utf8");
    const a2 = `2026-12-20/cases/${encodeURIComponent(caseId)}.html`;
    expect(index).toContain('<button role="tab" aria-selected="true" aria-controls="readerFrame" data-src="2026-12-20/index.html">Front page, A1</button>');
    expect(index).toContain(`<button role="tab" aria-selected="false" aria-controls="readerFrame" data-src="${a2}">Case page, A2</button>`);
    expect(index).toContain('<a class="reader-open" id="readerOpen" href="2026-12-20/index.html"');
    expect(index).toContain('<iframe id="readerFrame" title="The Night Shift Gazette, 20 December 2026, front page" src="2026-12-20/index.html"');
    expect(index).toContain("f.title='The Night Shift Gazette, 20 December 2026, '");
    expect(index).toContain(
      '<p class="reader-note">The latest edition Mafia CI printed, for the night of 20 December 2026. Scroll inside it, or follow &quot;Continued on Page A2&quot;.</p>',
    );
    expect(index).not.toContain("sample/2026-12-20");
    const archive = index.slice(index.indexOf('id="archive"'));
    expect(archive).toContain('<ol reversed>\n<li><a href="2026-12-20/"><time datetime="2026-12-20">20 December 2026</time></a>\n<p>3 flaky tests solved overnight</p>');
    expect(archive.indexOf('href="2026-12-20/"')).toBeLessThan(archive.indexOf('href="2026-12-19/"'));
    expect(archive).not.toContain("No nights published yet.");
    const sitemap = readFileSync(join(site(), "sitemap.xml"), "utf8");
    expect(sitemap).toContain(`<loc>${GAZETTE_PAGES_URL}/2026-12-20/</loc>`);
    expect(sitemap).toContain(`<loc>${GAZETTE_PAGES_URL}/2026-12-19/</loc>`);
    expect(existsSync(join(site(), "2026-12-20", "posted.json"))).toBe(false);
    expect(existsSync(join(site(), "2026-12-20", "raw"))).toBe(false);
    expect(existsSync(join(site(), "2026-12-20", "cases", `${caseId}.html`))).toBe(true);
  });

  it("has no A2 tab when the newest night has no case page", () => {
    write(join(runs(), "2026-12-20", "index.html"), "new");
    write(join(runs(), "2026-12-20", "gazette.json"), JSON.stringify({ facts: smokeFacts() }));
    build();
    const index = readFileSync(join(site(), "index.html"), "utf8");
    expect(index).not.toContain("Case page, A2");
    expect(index).toContain('<p class="reader-note">The latest edition Mafia CI printed, for the night of 20 December 2026.</p>');
  });

  it("never shows the model's headline in the archive", () => {
    const facts = smokeFacts();
    write(join(runs(), "2026-12-20", "index.html"), "new");
    write(join(runs(), "2026-12-20", "gazette.json"), JSON.stringify({ facts, prose: { headline: "<script>alert(1)</script>", intro: "A quiet night.", signoff: "Good morning." } }));
    build();
    const index = readFileSync(join(site(), "index.html"), "utf8");
    expect(index).not.toContain("alert(1)");
    expect(index).toContain("<p>3 flaky tests solved overnight</p>");
  });

  it("keeps the reader's tabs apart from the Discord and Slack switch", () => {
    build();
    const index = readFileSync(join(site(), "index.html"), "utf8");
    expect(index).toContain("document.querySelectorAll('.reader .reader-bar [role=tab]')");
    expect(index).not.toContain("querySelectorAll('.reader-bar [role=tab]')");
    const reader = index.indexOf('<div class="reader"');
    const readerEnd = index.indexOf('<iframe id="readerFrame"');
    expect(reader).toBeGreaterThan(-1);
    let at = index.indexOf('aria-controls="readerFrame"');
    expect(at).toBeGreaterThan(-1);
    for (; at !== -1; at = index.indexOf('aria-controls="readerFrame"', at + 1)) {
      expect(at).toBeGreaterThan(reader);
      expect(at).toBeLessThan(readerEnd);
    }
    const cardBar = index.slice(index.indexOf('class="reader-bar card-bar"'));
    expect(cardBar.slice(0, cardBar.indexOf("</div>"))).not.toContain('aria-controls="readerFrame"');
  });

  it("copies every night with a front page, newest first, without raw/", () => {
    write(join(runs(), "2026-12-19", "index.html"), "old");
    write(join(runs(), "2026-12-20", "index.html"), "new");
    write(join(runs(), "2026-12-20", "cases", "mdutils.html"), "case");
    write(join(runs(), "2026-12-20", "raw", "big.log"), "raw");
    write(join(runs(), "2026-12-20", "gazette.json"), JSON.stringify({ facts: smokeFacts() }));
    write(join(runs(), "2026-12-21", "gazette.md"), "no front page yet");
    write(join(runs(), "2026-12-21.jsonl"), "{}");
    write(join(site(), "stale.html"), "stale");

    expect(build()).toEqual(["2026-12-20", "2026-12-19"]);
    expect(existsSync(join(site(), "2026-12-20", "cases", "mdutils.html"))).toBe(true);
    expect(existsSync(join(site(), "2026-12-20", "raw"))).toBe(false);
    expect(existsSync(join(site(), "2026-12-21"))).toBe(false);
    expect(existsSync(join(site(), "stale.html"))).toBe(false);
    const index = readFileSync(join(site(), "index.html"), "utf8");
    expect(index.indexOf('href="2026-12-20/"')).toBeLessThan(index.indexOf('href="2026-12-19/"'));
    expect(index).toContain('<a href="https://github.com/prx-my/mafia-ci">GitHub ↗</a>');
  });
});

describe("the night list", () => {
  it("takes the headline and counts from gazette.json", () => {
    write(join(runs(), "2026-12-20", "gazette.json"), JSON.stringify({ facts: smokeFacts() }));
    expect(nightEntry(runs(), "2026-12-20")).toEqual({
      night: "2026-12-20",
      headline: "3 flaky tests solved overnight",
      counts: "13 projects checked · 3 causes proven · 0 fixes approved by SonarQube · 5 cases need a human",
    });
  });

  it("lists a night by its date alone when gazette.json is missing or broken", () => {
    expect(nightEntry(runs(), "2026-12-20")).toEqual({ night: "2026-12-20" });
    write(join(runs(), "2026-12-21", "gazette.json"), "{not json");
    expect(nightEntry(runs(), "2026-12-21")).toEqual({ night: "2026-12-21" });
  });

  it("renders a plain, escaped, accessible list", () => {
    const html = renderIndex([{ night: "2026-12-20", headline: "<b>Caught</b>", counts: "1 project checked" }]);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<li><a href="2026-12-20/"><time datetime="2026-12-20">20 December 2026</time></a>\n<p>&lt;b&gt;Caught&lt;/b&gt;</p>\n<p>1 project checked</p></li>');
  });

  it("ignores folders that are not nights", () => {
    write(join(runs(), "notes", "index.html"), "x");
    expect(publishedNights(runs())).toEqual([]);
  });
});
