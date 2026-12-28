import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildSite, nightEntry, publishedNights, renderIndex, scriptJson } from "../../scripts/pages-site.js";
import { GAZETTE_PAGES_URL } from "../../src/judge/github.js";
import type { SavedGazette } from "../../src/report/gazette.js";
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

const SLOT = '<script type="application/json" id="paper-pages">';
/** The built landing page's pages JSON, as written between its script tags. */
const slotText = (index: string) => {
  const start = index.indexOf(SLOT) + SLOT.length;
  expect(start).toBeGreaterThanOrEqual(SLOT.length);
  return index.slice(start, index.indexOf("</script>", start));
};
const paperPages = (index: string): unknown => JSON.parse(slotText(index));
/** facts whose first cases have the given ids, in that order. */
const factsWith = (...ids: string[]) => {
  const facts = smokeFacts();
  ids.forEach((id, i) => {
    facts.cases[i]!.caseId = id;
  });
  return facts;
};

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
    expect(paperPages(index)).toEqual([
      { label: "A1", url: "sample/2026-12-20/index.html" },
      { label: "A2", url: "sample/2026-12-20/cases/cookiecutter.html" },
    ]);
    expect(index).toContain('<link rel="stylesheet" href="flip.css">');
    expect(index).toContain('<script defer src="flip.js"></script>');
    expect(index).toContain('<h2>Gazette archive</h2><p>No nights published yet. <a href="#paper">');
    expect(index).toContain(`<link rel="canonical" href="${GAZETTE_PAGES_URL}/">`);
    expect(index).toContain('<script defer src="night.js"></script>');
    expect(index).not.toContain("base64");
    for (const file of ["sample/2026-12-20/index.html", "sample/2026-12-20/cases/cookiecutter.html", "vendor/lenis.min.js", "vendor/lenis.LICENSE.txt", "night.js", "flip.js", "flip.css", "assets/gazette-a1.webp", "assets/title.png", "llms.txt"]) {
      expect(existsSync(join(site(), file)), file).toBe(true);
    }
    expect(readFileSync(join(site(), "night.js"), "utf8")).toContain("script.src='vendor/lenis.min.js'");
    expect(readFileSync(join(site(), "vendor", "lenis.min.js"), "utf8")).toBe("/* lenis */");
    expect(readFileSync(join(site(), "vendor", "lenis.LICENSE.txt"), "utf8")).toBe("MIT License");
    expect(readFileSync(join(site(), "robots.txt"), "utf8")).toBe(`User-agent: *\nAllow: /\n\nSitemap: ${GAZETTE_PAGES_URL}/sitemap.xml\n`);
    expect(readFileSync(join(site(), "sitemap.xml"), "utf8")).toContain(
      `<url><loc>${GAZETTE_PAGES_URL}/</loc></url>\n<url><loc>${GAZETTE_PAGES_URL}/about/</loc></url>\n</urlset>`,
    );
  });

  it("turns the newest night's pages in folio order, skips missing case pages, and lists every night", () => {
    const facts = factsWith("alpha", "beta", "gamma", "delta");
    write(join(runs(), "2026-12-19", "index.html"), "old");
    write(join(runs(), "2026-12-19", "gazette.json"), JSON.stringify({ facts }));
    write(join(runs(), "2026-12-19", "cases", "alpha.html"), "old case");
    write(join(runs(), "2026-12-20", "index.html"), "new");
    write(join(runs(), "2026-12-20", "gazette.json"), JSON.stringify({ facts }));
    write(join(runs(), "2026-12-20", "cases", "delta.html"), "case");
    write(join(runs(), "2026-12-20", "cases", "beta.html"), "case");
    write(join(runs(), "2026-12-20", "posted.json"), '{"discord":"123"}');
    write(join(runs(), "2026-12-20", "raw", "big.log"), "raw");

    expect(build()).toEqual(["2026-12-20", "2026-12-19"]);
    const index = readFileSync(join(site(), "index.html"), "utf8");
    expect(paperPages(index)).toEqual([
      { label: "A1", url: "2026-12-20/index.html" },
      { label: "A3", url: "2026-12-20/cases/beta.html" },
      { label: "A5", url: "2026-12-20/cases/delta.html" },
    ]);
    expect(index).not.toContain("sample/2026-12-20");
    expect(slotText(index)).not.toContain("2026-12-19");
    const archive = index.slice(index.indexOf('id="archive"'));
    expect(archive).toContain('<ol reversed>\n<li><a href="2026-12-20/"><time datetime="2026-12-20">20 December 2026</time></a>\n<p>3 flaky tests solved overnight</p>');
    expect(archive.indexOf('href="2026-12-20/"')).toBeLessThan(archive.indexOf('href="2026-12-19/"'));
    expect(archive).not.toContain("No nights published yet.");
    const sitemap = readFileSync(join(site(), "sitemap.xml"), "utf8");
    expect(sitemap).toContain(`<loc>${GAZETTE_PAGES_URL}/2026-12-20/</loc>`);
    expect(sitemap).toContain(`<loc>${GAZETTE_PAGES_URL}/2026-12-19/</loc>`);
    expect(existsSync(join(site(), "2026-12-20", "posted.json"))).toBe(false);
    expect(existsSync(join(site(), "2026-12-20", "raw"))).toBe(false);
    expect(existsSync(join(site(), "2026-12-20", "cases", "beta.html"))).toBe(true);
  });

  it("shows A1 and only the first six case pages that exist on a big night, and still copies every case", () => {
    const ids = ["c01", "c02", "c03", "c04", "c05", "c06", "c07", "c08", "c09", "c10"];
    const facts = factsWith(...ids);
    facts.cases = facts.cases.slice(0, ids.length);
    write(join(runs(), "2026-12-22", "index.html"), "new");
    write(join(runs(), "2026-12-22", "gazette.json"), JSON.stringify({ facts }));
    for (const id of ids) if (id !== "c02") write(join(runs(), "2026-12-22", "cases", `${id}.html`), "case");

    build();
    expect(paperPages(readFileSync(join(site(), "index.html"), "utf8"))).toEqual([
      { label: "A1", url: "2026-12-22/index.html" },
      { label: "A2", url: "2026-12-22/cases/c01.html" },
      { label: "A4", url: "2026-12-22/cases/c03.html" },
      { label: "A5", url: "2026-12-22/cases/c04.html" },
      { label: "A6", url: "2026-12-22/cases/c05.html" },
      { label: "A7", url: "2026-12-22/cases/c06.html" },
      { label: "A8", url: "2026-12-22/cases/c07.html" },
    ]);
    for (const id of ids) {
      if (id !== "c02") expect(existsSync(join(site(), "2026-12-22", "cases", `${id}.html`)), id).toBe(true);
    }
  });

  it("shows only the front page when the newest night has no case page or no gazette.json", () => {
    write(join(runs(), "2026-12-20", "index.html"), "new");
    write(join(runs(), "2026-12-20", "gazette.json"), JSON.stringify({ facts: smokeFacts() }));
    build();
    expect(paperPages(readFileSync(join(site(), "index.html"), "utf8"))).toEqual([{ label: "A1", url: "2026-12-20/index.html" }]);
    write(join(runs(), "2026-12-20", "gazette.json"), "{not json");
    build();
    expect(paperPages(readFileSync(join(site(), "index.html"), "utf8"))).toEqual([{ label: "A1", url: "2026-12-20/index.html" }]);
  });

  it("keeps a hostile case id from breaking out of the pages JSON", () => {
    const hostile = `x</script><script>alert("1")</script>'`;
    write(join(runs(), "2026-12-20", "index.html"), "new");
    write(join(runs(), "2026-12-20", "gazette.json"), JSON.stringify({ facts: factsWith("alpha", hostile) }));
    // The renderer gives an unsafe id the file name case-<folio>.
    write(join(runs(), "2026-12-20", "cases", "case-02.html"), "case");
    build();
    const index = readFileSync(join(site(), "index.html"), "utf8");
    expect(index).not.toContain("alert(");
    expect(slotText(index)).not.toMatch(/[<>&]/);
    expect(paperPages(index)).toEqual([
      { label: "A1", url: "2026-12-20/index.html" },
      { label: "A3", url: "2026-12-20/cases/case-02.html" },
    ]);
  });

  it("escapes <, > and & in the pages JSON", () => {
    const pages = [{ label: "A1", url: `a</script><!--&"'.html` }];
    const text = scriptJson(pages);
    expect(text).not.toMatch(/[<>&]/);
    expect(text).toContain("\\u003c/script\\u003e\\u003c!--\\u0026");
    expect(JSON.parse(text)).toEqual(pages);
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

  it("keeps the Discord and Slack switch outside the book, with no old reader left", () => {
    build();
    const index = readFileSync(join(site(), "index.html"), "utf8");
    expect(index).not.toContain("readerFrame");
    expect(index).not.toContain('class="reader"');
    expect(index).not.toContain("<iframe");
    expect(index).toContain("document.querySelectorAll('.card-bar [role=tab]')");
    const trackEnd = index.indexOf('<div class="wrap">', index.indexOf('<div class="paper-track">'));
    expect(index.indexOf('<div class="paper-track">')).toBeGreaterThan(-1);
    expect(index.indexOf('class="reader-bar card-bar"')).toBeGreaterThan(trackEnd);
    const book = index.slice(index.indexOf('<div class="paper-track">'), trackEnd);
    expect(book).not.toContain('role="tab"');
    expect(book).toContain('<div class="folios" role="group" aria-label="Pages of the Night Shift Gazette"></div>');
    expect(readFileSync(join(site(), "night.js"), "utf8")).not.toContain(".reader");
    expect(readFileSync(join(site(), "print.css"), "utf8")).not.toMatch(/\.reader(?:[ {]|-note|-open)/);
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

describe("the About page", () => {
  const about = () => {
    build();
    return readFileSync(join(site(), "about", "index.html"), "utf8");
  };

  it("is published at /about/ with structured data that claims nothing extra", () => {
    const page = about();
    expect(page).toContain(`<link rel="canonical" href="${GAZETTE_PAGES_URL}/about/">`);
    const blocks = [...page.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)].map((m) => m[1]!);
    expect(blocks).toHaveLength(1);
    const data = JSON.parse(blocks[0]!) as { "@graph": { "@type": string }[] };
    expect(data["@graph"].map((node) => node["@type"]).sort((a, b) => a.localeCompare(b))).toEqual([
      "AboutPage",
      "BreadcrumbList",
      "Person",
      "SocialMediaPosting",
      "SoftwareApplication",
      "VideoObject",
      "WebSite",
    ]);
    for (const key of ["aggregateRating", "review", "award"]) expect(blocks[0]).not.toContain(`"${key}"`);
  });

  it("links the demo video and the launch film without loading anything from YouTube or X, and no page says none is merged", () => {
    const page = about();
    expect(page).toContain('<a class="btn" href="https://youtu.be/xy6tGGhCGas">');
    expect(page).toContain('aria-label="Play the Mafia CI demo on YouTube"');
    expect(page).toContain('src="../assets/demo-night.webp"');
    expect(page).toContain('<a class="btn" href="https://x.com/_prxmy/status/2135264581379629562">');
    expect(page).toContain('<a class="btn outline" href="https://x.com/_prxmy/status/2135409320573681912">');
    expect(page).toContain('aria-label="Play the Mafia CI launch film on X"');
    expect(page).toContain('src="../assets/launch-film.webp"');
    expect(page).toContain('<a href="https://www.linkedin.com/posts/prxmy_nightshift-ugcPost-7541178790937341952-jvk8/">LinkedIn ↗</a>');
    expect(page).not.toContain("67-second");
    expect(page).not.toContain("<iframe");
    expect(page).not.toMatch(/<script[^>]*\ssrc=/);
    expect(page).not.toMatch(/(?:src|srcset)="https:\/\/[^"]*(?:x\.com|twitter\.com|twimg\.com)/);
    for (const file of ["demo-night.webp", "launch-film.webp"]) expect(existsSync(join(site(), "assets", file))).toBe(true);
    const landing = readFileSync(join(site(), "index.html"), "utf8");
    expect(page).toContain('<a href="https://github.com/irmen/Pyro5/pull/121">');
    expect(page).toContain('<a href="https://github.com/pydantic/pydantic-settings/pull/1246">');
    expect(page).toContain('<a href="https://github.com/agronholm/typeguard/pull/675">');
    for (const html of [page, landing]) {
      expect(html).not.toContain("none is merged");
      expect(html).not.toContain("the other 9 are open");
      expect(html).not.toContain("the other 8 are open");
    }
  });

  it("has a Pyro5 section that links the merged fix and the case page", () => {
    const page = about();
    const section = page.slice(page.indexOf('id="pyro5"'), page.indexOf('id="after"'));
    expect(section).toContain('<a class="btn" href="https://github.com/irmen/Pyro5/pull/121">');
    expect(section).toContain('href="../2026-12-22/cases/pyro5-main.html"');
  });

  it("links only to files and folders in the built site", () => {
    const page = about();
    const base = new URL(`${GAZETTE_PAGES_URL}/about/index.html`);
    const refs = [...page.matchAll(/\b(?:href|src)="([^"]*)"/g)].map((m) => m[1]!);
    const local = refs.filter((ref) => !/^[a-z]+:/i.test(ref) && !ref.startsWith("#"));
    expect(local.length).toBeGreaterThan(5);
    for (const ref of local) {
      const path = new URL(ref, base).pathname.slice(new URL(`${GAZETTE_PAGES_URL}/`).pathname.length);
      if (path.startsWith("2026-12-22/")) continue;
      expect(existsSync(join(site(), decodeURIComponent(path))), ref).toBe(true);
    }
  });

  it("shows the night's figures from its committed record, each with its own label", () => {
    const record = join(fileURLToPath(new URL("../..", import.meta.url)), "runs", "2026-12-22", "gazette.json");
    const { counts } = (JSON.parse(readFileSync(record, "utf8")) as SavedGazette).facts;
    const page = about();
    const figure = (value: string, label: string) => expect(page).toContain(`<dt>${value}</dt><dd>${label}</dd>`);
    figure(String(counts.cases), "cases opened");
    figure(counts.experiments.toLocaleString("en-US"), "test runs");
    expect(counts.experiments).toBeGreaterThanOrEqual(1000);
    figure(String(counts.proven), "culprits proven");
    figure(String(counts.repaired + counts.verifiedLocally), "fixes that passed all eight checks");
    figure(String(counts.rejected), "fixes refused by the Judge");
    figure(`$${counts.costUsd.toFixed(2)}`, "spent on AI");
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

  it("does not publish a separate run's folder, such as runs/2026-12-22-gate/, as a night", () => {
    write(join(runs(), "2026-12-22-gate", "index.html"), "x");
    expect(publishedNights(runs())).toEqual([]);
  });
});
