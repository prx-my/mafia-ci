// Builds the GitHub Pages site from the committed nights:
//   npm run pages -- [--runs runs] [--out _site]
// copies every runs/<night>/ that has an index.html to <out>/<night>/ (never raw/) and writes
// <out>/index.html, a plain list of the nights, newest first. No nights yet is not an error.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "../src/cli.js";
import { nightDate } from "../src/report/gazette-page.js";
import { leadOf, type SavedGazette } from "../src/report/gazette.js";

const REPO_URL = "https://github.com/prx-my/mafia-ci";

export interface NightEntry {
  night: string;
  headline?: string;
  counts?: string;
}

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The nights under `runsDir` with a front page, newest first. */
export function publishedNights(runsDir: string): string[] {
  if (!existsSync(runsDir)) return [];
  return readdirSync(runsDir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name) && existsSync(join(runsDir, name, "index.html")))
    .sort((a, b) => b.localeCompare(a));
}

/** A night's headline and counts from its gazette.json; just the night when the file is missing or unreadable. */
export function nightEntry(runsDir: string, night: string): NightEntry {
  try {
    const saved = JSON.parse(readFileSync(join(runsDir, night, "gazette.json"), "utf8")) as SavedGazette;
    const { counts } = saved.facts;
    const waiting = saved.facts.needsAttention?.length ?? 0;
    return {
      night,
      headline: leadOf(saved.facts, saved.prose).headline,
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

/** The site's front page: every night, newest first, linking `<night>/`. */
export function renderIndex(entries: readonly NightEntry[]): string {
  const items = entries.map((e) => {
    const date = nightDate(e.night);
    const link = `<a href="${esc(e.night)}/"><time datetime="${esc(e.night)}">${esc(date?.long ?? e.night)}</time></a>`;
    const parts = [link, ...(e.headline ? [`<p>${esc(e.headline)}</p>`] : []), ...(e.counts ? [`<p>${esc(e.counts)}</p>`] : [])];
    return `<li>${parts.join("\n")}</li>`;
  });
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

/** Writes the site to `outDir` (replaced) from `runsDir`; returns the nights published. */
export function buildSite(runsDir: string, outDir: string): string[] {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const nights = publishedNights(runsDir);
  for (const night of nights) {
    const from = join(runsDir, night);
    const raw = join(from, "raw");
    cpSync(from, join(outDir, night), { recursive: true, filter: (src) => src !== raw && !src.startsWith(raw + sep) });
  }
  writeFileSync(join(outDir, "index.html"), renderIndex(nights.map((night) => nightEntry(runsDir, night))));
  return nights;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { flags } = parseArgs(["pages", ...process.argv.slice(2)]);
  const runs = resolve(typeof flags.runs === "string" ? flags.runs : "runs");
  const out = resolve(typeof flags.out === "string" ? flags.out : "_site");
  const nights = buildSite(runs, out);
  console.log(`pages: ${nights.length} night(s) in ${out}${nights.length ? `: ${nights.join(", ")}` : ""}`);
}
