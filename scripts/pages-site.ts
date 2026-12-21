// Builds the GitHub Pages site from the committed nights:
//   npm run pages -- [--runs runs] [--out _site]
// copies the landing page's static files from site/, every runs/<night>/ that has an index.html to
// <out>/<night>/ (never raw/ or posted.json) and Lenis to <out>/vendor/, then writes <out>/index.html
// from site/index.html: the latest night in "The morning paper" (the sample edition before the first
// night) and every night in the archive, newest first. Also robots.txt, sitemap.xml and llms.txt.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "../src/cli.js";
import { GAZETTE_PAGES_URL } from "../src/judge/github.js";
import { nightDate } from "../src/report/gazette-page.js";
import type { SavedGazette } from "../src/report/gazette.js";
import { frontLead } from "../src/notify/cards.js";
import type { Markup } from "../src/notify/format.js";

const REPO_URL = "https://github.com/prx-my/mafia-ci";

/** The repo root: the nearest folder above this file (scripts/ or dist/scripts/) holding site/index.html. */
function repoRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, "site", "index.html"))) {
    const up = dirname(dir);
    if (up === dir) throw new Error("pages: site/index.html not found above " + fileURLToPath(import.meta.url));
    dir = up;
  }
  return dir;
}

/** The edition the reader shows before any night is published, under `<out>/sample/`. */
const SAMPLE = {
  a1: "sample/2026-12-20/index.html",
  a2: "sample/2026-12-20/cases/cookiecutter.html",
  date: "20 December 2026",
  note: 'The real edition Mafia CI printed for the cookiecutter case. Scroll inside it, or follow "Continued on Page A2".',
};
const NO_NIGHTS = '<p>No nights published yet. <a href="#paper">View the cookiecutter example ↑</a></p>';

export interface NightEntry {
  night: string;
  headline?: string;
  counts?: string;
}

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Plain text, unchanged: the archive escapes it as HTML itself. */
const AS_IS: Markup = { text: (value) => value, code: (value) => value, bold: (value) => value, link: (label) => label };

/** The nights under `runsDir` with a front page, newest first. */
export function publishedNights(runsDir: string): string[] {
  if (!existsSync(runsDir)) return [];
  return readdirSync(runsDir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name) && existsSync(join(runsDir, name, "index.html")))
    .sort((a, b) => b.localeCompare(a));
}

/**
 * A night's headline and counts from its gazette.json; just the night when the file is missing or
 * unreadable. The headline is built from the counts, as on Slack's front page: the model's prose can
 * disagree with the numbers.
 */
export function nightEntry(runsDir: string, night: string): NightEntry {
  try {
    const saved = JSON.parse(readFileSync(join(runsDir, night, "gazette.json"), "utf8")) as SavedGazette;
    const { counts } = saved.facts;
    const waiting = saved.facts.needsAttention?.length ?? 0;
    return {
      night,
      headline: frontLead(saved.facts, undefined, AS_IS).headline,
      counts: [
        plural(counts.cases, "project checked", "projects checked"),
        plural(counts.proven, "cause proven", "causes proven"),
        plural(counts.repaired, "fix approved by SonarQube", "fixes approved by SonarQube"),
        plural(waiting, "case needs a human", "cases need a human"),
      ].join(" · "),
    };
  } catch {
    return { night };
  }
}

/** One night as a list item: its date linking `<night>/`, then its headline and counts. */
function nightItem(e: NightEntry): string {
  const date = nightDate(e.night);
  const link = `<a href="${esc(e.night)}/"><time datetime="${esc(e.night)}">${esc(date?.long ?? e.night)}</time></a>`;
  const parts = [link, ...(e.headline ? [`<p>${esc(e.headline)}</p>`] : []), ...(e.counts ? [`<p>${esc(e.counts)}</p>`] : [])];
  return `<li>${parts.join("\n")}</li>`;
}

/** A plain page listing every night, newest first, linking `<night>/`. */
export function renderIndex(entries: readonly NightEntry[]): string {
  const items = entries.map(nightItem);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The Night Shift Gazette · Mafia CI</title>
</head>
<body>
<main>
<h1>The Night Shift Gazette</h1>
<p>Every morning edition of Mafia CI's report on order-dependent tests, newest first.</p>
${items.length ? `<ol reversed>\n${items.join("\n")}\n</ol>` : "<p>No nights published yet.</p>"}
</main>
<footer><p><a href="${REPO_URL}">Mafia CI on GitHub</a></p></footer>
</body>
</html>
`;
}

/** The landing page's archive: every night, newest first, or the sentence for no nights yet. */
export function renderArchive(entries: readonly NightEntry[]): string {
  return entries.length ? `<ol reversed>\n${entries.map(nightItem).join("\n")}\n</ol>` : NO_NIGHTS;
}

/** The first case of a night with a page at `<night>/cases/<caseId>.html`, if any. */
export function firstCasePage(runsDir: string, night: string): string | undefined {
  try {
    const saved = JSON.parse(readFileSync(join(runsDir, night, "gazette.json"), "utf8")) as SavedGazette;
    const caseId: unknown = saved.facts.cases[0]?.caseId;
    if (typeof caseId !== "string" || !caseId || caseId.startsWith(".") || basename(caseId) !== caseId) return undefined;
    return existsSync(join(runsDir, night, "cases", `${caseId}.html`)) ? `${night}/cases/${encodeURIComponent(caseId)}.html` : undefined;
  } catch {
    return undefined;
  }
}

export interface Reader {
  /** The front page shown first, relative to the site root. */
  a1: string;
  /** The first case page, when there is one. */
  a2?: string;
  /** The night's date, as in "20 December 2026". */
  date: string;
  note: string;
}

/** What "The morning paper" shows: the newest night, or the sample edition before any night. */
export function readerFor(runsDir: string, nights: readonly string[]): Reader {
  const night = nights[0];
  if (!night) return SAMPLE;
  const a2 = firstCasePage(runsDir, night);
  const date = nightDate(night)?.long ?? night;
  const follow = a2 ? ' Scroll inside it, or follow "Continued on Page A2".' : "";
  return { a1: `${night}/index.html`, ...(a2 ? { a2 } : {}), date, note: `The latest edition Mafia CI printed, for the night of ${date}.${follow}` };
}

/** Fills `{{name}}` in the landing page template; every name must be given. Values are inserted as is. */
export function fillTemplate(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`pages: no value for {{${name}}} in site/index.html`);
    return value;
  });
}

/** The landing page from its template, the reader and the archive. */
export function renderLanding(template: string, reader: Reader, entries: readonly NightEntry[]): string {
  const a2Tab = reader.a2
    ? `<button role="tab" aria-selected="false" aria-controls="readerFrame" data-src="${esc(reader.a2)}">Case page, A2</button>\n`
    : "";
  return fillTemplate(template, {
    siteUrl: esc(GAZETTE_PAGES_URL),
    a1: esc(reader.a1),
    a2Tab,
    date: esc(reader.date),
    note: esc(reader.note),
    archive: renderArchive(entries),
  });
}

/** robots.txt: every page may be crawled; the sitemap is named. */
export const renderRobots = () => `User-agent: *\nAllow: /\n\nSitemap: ${GAZETTE_PAGES_URL}/sitemap.xml\n`;

/** sitemap.xml: the landing page and every night, with absolute URLs. */
export function renderSitemap(nights: readonly string[]): string {
  const urls = [`${GAZETTE_PAGES_URL}/`, ...nights.map((night) => `${GAZETTE_PAGES_URL}/${night}/`)];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `<url><loc>${esc(url)}</loc></url>`).join("\n")}
</urlset>
`;
}

/** Copies Lenis's browser build and its licence from the package folder `pkg` to `<out>/vendor/`. */
function copyLenis(pkg: string, outDir: string): void {
  const script = join(pkg, "dist", "lenis.min.js");
  if (!existsSync(script)) throw new Error(`pages: ${script} is missing; run npm ci`);
  const licence = existsSync(pkg) ? readdirSync(pkg).find((name) => /^licen[cs]e/i.test(name)) : undefined;
  if (!licence) throw new Error(`pages: no licence file in ${pkg}`);
  mkdirSync(join(outDir, "vendor"), { recursive: true });
  cpSync(script, join(outDir, "vendor", "lenis.min.js"));
  cpSync(join(pkg, licence), join(outDir, "vendor", "lenis.LICENSE.txt"));
}

export interface BuildOptions {
  /** The lenis package folder (default: the repo's node_modules/lenis). */
  lenisDir?: string;
}

/** Writes the site to `outDir` (replaced) from `runsDir`; returns the nights published. */
export function buildSite(runsDir: string, outDir: string, options: BuildOptions = {}): string[] {
  const root = repoRoot();
  const siteDir = join(root, "site");
  const templatePath = join(siteDir, "index.html");
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  cpSync(siteDir, outDir, { recursive: true, filter: (src) => src !== templatePath });
  copyLenis(options.lenisDir ?? join(root, "node_modules", "lenis"), outDir);
  const nights = publishedNights(runsDir);
  for (const night of nights) {
    const from = join(runsDir, night);
    const raw = join(from, "raw");
    cpSync(from, join(outDir, night), {
      recursive: true,
      filter: (src) => src !== raw && !src.startsWith(raw + sep) && basename(src) !== "posted.json",
    });
  }
  const entries = nights.map((night) => nightEntry(runsDir, night));
  writeFileSync(join(outDir, "index.html"), renderLanding(readFileSync(templatePath, "utf8"), readerFor(runsDir, nights), entries));
  writeFileSync(join(outDir, "robots.txt"), renderRobots());
  writeFileSync(join(outDir, "sitemap.xml"), renderSitemap(nights));
  cpSync(join(root, "llms.txt"), join(outDir, "llms.txt"));
  return nights;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { flags } = parseArgs(["pages", ...process.argv.slice(2)]);
  const runs = resolve(typeof flags.runs === "string" ? flags.runs : "runs");
  const out = resolve(typeof flags.out === "string" ? flags.out : "_site");
  const nights = buildSite(runs, out);
  console.log(`pages: ${nights.length} night(s) in ${out}${nights.length ? `: ${nights.join(", ")}` : ""}`);
}
