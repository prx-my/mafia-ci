/**
 * The Gazette's front page as one static HTML document (handoff §1, §2, §6, §8): semantic,
 * escaped, one inline style, no script, no network. Every human-facing string comes from the copy
 * desk or from the facts. `copyNightAssets` ships the shared art next to it.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { EvidenceRow } from "../detective/investigate.js";
import { EXPLAINER, aloneChecksSentence, leakCopy, leakKind, offlineLead, rowSentence, shortReason, shortTestName, verdictCopy } from "./copy.js";
import { AWAITING_REVIEW, awaitsReview, checkProse, type GazetteCase, type GazetteCounts, type GazetteFacts, type GazetteProse } from "./gazette.js";
import type { ScoreTotals } from "./score.js";
import { evidenceNotes, wallNote } from "./wall-notes.js";

/**
 * What a night folder's `assets/` ships: the plates, the status-bar logo, and the case pages' shared
 * stage CSS and JS (cat-avatar.png is for bot configuration only).
 */
export const REPORT_ART = ["night-office.webp", "wall.webp", "file.webp", "cat.webp", "title.webp", "case.css", "case.js"] as const;

/** The project root (the directory holding package.json), found upwards from this module. */
function projectRootDir(): string {
  return dirname(defaultAssetsDir().replace(/[\\/]report$/, ""));
}

/**
 * The bundled web fonts (Fontsource packages, SIL Open Font License): only the latin woff2 files the
 * pages use, copied to `assets/fonts/` with each package's licence. No font is fetched at runtime.
 */
export const REPORT_FONTS = [
  { pkg: "luckiest-guy", family: "Luckiest Guy", weight: 400, file: "luckiest-guy-latin-400-normal.woff2" },
  { pkg: "ibm-plex-sans", family: "IBM Plex Sans", weight: 400, file: "ibm-plex-sans-latin-400-normal.woff2" },
  { pkg: "ibm-plex-sans", family: "IBM Plex Sans", weight: 600, file: "ibm-plex-sans-latin-600-normal.woff2" },
  { pkg: "ibm-plex-mono", family: "IBM Plex Mono", weight: 500, file: "ibm-plex-mono-latin-500-normal.woff2" },
] as const;

/** `node_modules/@fontsource` of the project. */
export function defaultFontsDir(): string {
  return join(projectRootDir(), "node_modules", "@fontsource");
}

/**
 * Copies the used woff2 files and each package's LICENSE (as `<pkg>-LICENSE.txt`) into
 * `<nightDir>/assets/fonts/`; returns the files present there. A package that is not installed is
 * skipped: the pages fall back to the system fonts named in their font stacks.
 */
export function copyNightFonts(nightDir: string, from: string = defaultFontsDir()): string[] {
  const to = join(nightDir, "assets", "fonts");
  const present: string[] = [];
  const copy = (source: string, target: string) => {
    if (!existsSync(source)) return;
    if (!existsSync(target) || !sameFile(source, target)) {
      mkdirSync(to, { recursive: true });
      copyFileSync(source, target);
    }
    present.push(target);
  };
  for (const font of REPORT_FONTS) copy(join(from, font.pkg, "files", font.file), join(to, font.file));
  for (const pkg of new Set(REPORT_FONTS.map((f) => f.pkg))) copy(join(from, pkg, "LICENSE"), join(to, `${pkg}-LICENSE.txt`));
  return present;
}

/** `@font-face` rules for the bundled fonts, their URLs relative to the stylesheet (`prefix` ends in `fonts/`). */
export function fontFaces(prefix: string): string {
  return REPORT_FONTS.map(
    (f) => `@font-face{font-family:"${f.family}";font-style:normal;font-weight:${f.weight};font-display:swap;src:url("${prefix}${f.file}") format("woff2")}`,
  ).join("\n");
}

const sameFile = (a: string, b: string) => statSync(a).size === statSync(b).size && readFileSync(a).equals(readFileSync(b));

/** `assets/report` of the project, found upwards from this module (src or dist). */
export function defaultAssetsDir(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, "package.json"))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error("package.json not found above the gazette-page module");
    dir = parent;
  }
  return join(dir, "assets", "report");
}

/** Copies the shared art once into `<nightDir>/assets/`; returns the files present there. Missing art is skipped. */
export function copyNightAssets(nightDir: string, from: string = defaultAssetsDir()): string[] {
  const to = join(nightDir, "assets");
  const present: string[] = [];
  for (const name of REPORT_ART) {
    const source = join(from, name);
    const target = join(to, name);
    if (!existsSync(source)) continue;
    if (!existsSync(target) || !sameFile(source, target)) {
      mkdirSync(to, { recursive: true });
      copyFileSync(source, target);
    }
    present.push(target);
  }
  present.push(...copyNightFonts(nightDir));
  return present;
}

// ---------------------------------------------------------------- safe names and escaping

const SAFE_ID = /^[A-Za-z0-9][\w.-]{0,99}$/;

/**
 * One file name per case (`cases/<name>`), in input order: a safe, unique id keeps `<id>.html`;
 * a missing, duplicate or unsafe id gets a generated `case-<ordinal>.html`. Every link and every
 * evidence page uses this one map.
 */
export function caseFileNames(ids: readonly (string | undefined)[]): string[] {
  const used = new Set<string>();
  const kept = ids.map((id) => {
    if (typeof id !== "string" || !SAFE_ID.test(id) || id.endsWith(".")) return undefined;
    const name = `${id}.html`;
    if (used.has(name.toLowerCase())) return undefined;
    used.add(name.toLowerCase());
    return name;
  });
  return kept.map((name, i) => {
    if (name) return name;
    const stem = `case-${String(i + 1).padStart(2, "0")}`;
    let candidate = `${stem}.html`;
    for (let k = 2; used.has(candidate.toLowerCase()); k++) candidate = `${stem}-${k}.html`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

/** caseId → file name (the first case with that id), for the evidence page writer. */
export function caseFileMap(cases: readonly { caseId: string }[]): Map<string, string> {
  const names = caseFileNames(cases.map((c) => c.caseId));
  const map = new Map<string, string>();
  cases.forEach((c, i) => {
    if (!map.has(c.caseId)) map.set(c.caseId, names[i] as string);
  });
  return map;
}

export const escapeHtml = (value: unknown): string =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
const esc = escapeHtml;

/** An http(s) URL without credentials, normalised, or undefined. */
/** A saved pull request with a number and a safe web address, else undefined. */
function prLink(raw: unknown): { number: number; url: string } | undefined {
  const pr = raw as { number?: unknown; url?: unknown } | undefined;
  const url = safeExternalUrl(pr?.url);
  return url && typeof pr?.number === "number" ? { number: pr.number, url } : undefined;
}

export function safeExternalUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return undefined;
  return url.href;
}

const external = (url: string, text: string) =>
  `<a href="${esc(url)}" rel="external noopener noreferrer">${esc(text)} <span class="ext">↗ opens online</span></a>`;

/** `owner/repo` when the URL's path has exactly that shape, else undefined. */
export function repoName(repo: string): string | undefined {
  const url = safeExternalUrl(repo);
  if (!url) return undefined;
  const parts = new URL(url).pathname.split("/").filter(Boolean);
  return parts.length === 2 ? `${parts[0]}/${(parts[1] as string).replace(/\.git$/, "")}` : undefined;
}

// ---------------------------------------------------------------- dates

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The night's calendar date, parsed from its components (never today's date). */
export function nightDate(night: unknown): { iso: string; short: string; long: string } | undefined {
  if (typeof night !== "string") return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(night);
  if (!match) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (!days || day < 1 || day > days) return undefined;
  const name = MONTHS[month - 1] as string;
  return { iso: night, short: `${day} ${name.slice(0, 3)} ${year}`, long: `${day} ${name} ${year}` };
}

// ---------------------------------------------------------------- facts as read (possibly partial)

/** Gazette JSON as it may be found on disk: anything can be missing. */
export type LooseFacts = Partial<Omit<GazetteFacts, "counts" | "cases">> & {
  counts?: Partial<GazetteCounts>;
  cases?: readonly Partial<GazetteCase>[];
};

const list = <T>(value: readonly T[] | undefined): T[] => (Array.isArray(value) ? [...value] : []);
const text = (value: unknown): string => (typeof value === "string" ? value : "");

function normalise(raw: Partial<GazetteCase>): GazetteCase {
  return {
    caseId: text(raw.caseId),
    repo: text(raw.repo),
    commit: text(raw.commit),
    verdict: text(raw.verdict),
    ...(raw.victim ? { victim: raw.victim } : {}),
    culprits: list(raw.culprits),
    accomplices: list(raw.accomplices),
    ...(raw.leak ? { leak: raw.leak } : {}),
    ...(raw.leakExplanation ? { leakExplanation: raw.leakExplanation } : {}),
    evidence: list(raw.evidence),
    attempts: typeof raw.attempts === "number" ? raw.attempts : 0,
    ...(raw.checks ? { checks: raw.checks } : {}),
    ...(raw.pr ? { pr: raw.pr } : {}),
    ...(raw.gate ? { gate: raw.gate } : {}),
    reasons: list(raw.reasons).filter((r) => typeof r === "string"),
    ...aloneChecksOf(raw.aloneChecks),
  };
}

/** A saved case's alone-run counts when they are well formed and name at least one test, else nothing. */
function aloneChecksOf(raw: unknown): Pick<GazetteCase, "aloneChecks"> {
  const a = raw as Partial<NonNullable<GazetteCase["aloneChecks"]>> | undefined;
  const count = (n: unknown) => (typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : undefined);
  const alwaysFailing = count(a?.alwaysFailing);
  if (!a || !alwaysFailing) return {};
  const names = (value: unknown) => list(Array.isArray(value) ? (value as unknown[]) : []).filter((t): t is string => typeof t === "string");
  return {
    aloneChecks: {
      alwaysFailing,
      checked: count(a.checked) ?? 0,
      promoted: names(a.promoted),
      failedAlone: names(a.failedAlone),
      unchecked: count(a.unchecked) ?? 0,
    },
  };
}

type CountKey = keyof GazetteCounts;
const isRejected = (c: GazetteCase) => c.verdict.startsWith("repair-rejected");
const isStopped = (c: GazetteCase) => c.verdict === "failed" || c.verdict === "open";
export const isProven = (c: GazetteCase) => Boolean(c.victim) && c.culprits.length > 0;

/** The counts buildGazette derives from the case list (the same predicates). */
const DERIVABLE: Partial<Record<CountKey, (c: GazetteCase) => boolean>> = {
  proven: isProven,
  repaired: (c) => c.verdict === "repaired",
  verifiedLocally: (c) => c.verdict === "verified-locally:no-gate",
  rejected: isRejected,
  inconclusive: (c) => c.verdict.startsWith("inconclusive"),
  brittle: (c) => c.verdict === "brittle",
  skippedInstalls: (c) => c.verdict.startsWith("skipped: won't install"),
  unfinished: isStopped,
};

/** Supplied counts, missing ones derived from a complete case list; and the ones that disagree. */
function resolveCounts(raw: Partial<GazetteCounts> | undefined, cases: GazetteCase[] | undefined) {
  const counts: Partial<GazetteCounts> = {};
  const disagree: string[] = [];
  for (const [key, value] of Object.entries(raw ?? {})) if (typeof value === "number" && Number.isFinite(value)) counts[key as CountKey] = value;
  if (cases) {
    const derived: Partial<GazetteCounts> = { cases: cases.length };
    for (const [key, test] of Object.entries(DERIVABLE)) derived[key as CountKey] = cases.filter(test).length;
    for (const [key, value] of Object.entries(derived) as [CountKey, number][]) {
      if (counts[key] === undefined) counts[key] = value;
      else if (counts[key] !== value) disagree.push(key);
    }
  }
  return { counts, disagree };
}

// ---------------------------------------------------------------- evidence

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** "f/r failed" as numbers, or undefined when the result is not such a fraction. */
export function parseResult(result: string): { failures: number; runs: number } | undefined {
  const match = /^(\d+)\/(\d+) failed$/.exec(result.trim());
  if (!match) return undefined;
  const failures = Number(match[1]);
  const runs = Number(match[2]);
  return failures <= runs && runs > 0 ? { failures, runs } : undefined;
}

export interface Proof {
  victim: string;
  culprits: string[];
  alone?: EvidenceRow;
  original?: EvidenceRow;
  reduced: EvidenceRow;
  reverse: EvidenceRow;
}

/** A complete proof: the reduced forward row [...culprits, victim] and the reverse row [victim, ...culprits]. */
export function proofOf(c: GazetteCase): Proof | undefined {
  if (!c.victim || !c.culprits.length) return undefined;
  const victim = c.victim;
  const reduced = c.evidence.find((r) => r.label === "culprit→victim" && same(r.order, [...c.culprits, victim]));
  const reverse = c.evidence.find((r) => r.label === "reverse" && same(r.order, [victim, ...c.culprits]));
  if (!reduced || !reverse) return undefined;
  const alone = c.evidence.find((r) => r.label === "alone" && same(r.order, [victim]));
  const first = c.evidence.find((r) => r.label === "culprit→victim");
  const original =
    first && first !== reduced && first.order.includes(victim) && c.culprits.every((t) => first.order.includes(t)) ? first : undefined;
  return { victim, culprits: c.culprits, reduced, reverse, ...(alone ? { alone } : {}), ...(original ? { original } : {}) };
}

function tone(verdict: string): string {
  if (verdict === "repaired" || verdict === "verified-locally:no-gate") return "ok";
  if (verdict.startsWith("repair-rejected") || verdict === "failed" || verdict === "brittle" || verdict.startsWith("skipped: won't")) return "fail";
  return "";
}

const resultClass = (result: string) => {
  const parsed = parseResult(result);
  return parsed ? (parsed.failures > 0 ? "fail" : "") : "";
};

const checksLine = (c: GazetteCase) => (c.checks && c.checks.total > 0 ? `${c.checks.passed} of ${c.checks.total} checks passed` : undefined);

/** "Failed 1 of 1" or "Passed 5 of 5" for a short slip; the recorded text when it isn't a fraction. */
export function slipWords(result: string): string {
  const parsed = parseResult(result);
  if (!parsed) return result.trim() || "No result";
  return parsed.failures > 0 ? `Failed ${parsed.failures} of ${parsed.runs}` : `Passed ${parsed.runs} of ${parsed.runs}`;
}

function reviewLine(c: GazetteCase): string | undefined {
  if (c.verdict === "verified-locally:no-gate") return "Not yet reviewed by SonarQube";
  if (!c.pr) return undefined;
  if (c.gate === "OK") return "SonarQube review passed";
  if (c.gate === "ERROR") return "SonarQube review failed";
  if (c.gate === "NONE") return "No SonarQube review result";
  return "SonarQube review status unknown";
}

/** The register's one-line note for a case. */
function noteOf(c: GazetteCase): string {
  if (isProven(c)) return ["Cause proven", checksLine(c)].filter(Boolean).join(" · ");
  if (c.verdict === "proven") return "A cause was reported, but the test details are missing.";
  const copy = verdictCopy(c.verdict);
  return c.reasons.length ? shortReason(c.reasons[0], copy.label) : copy.explanation;
}

// ---------------------------------------------------------------- page

export interface GazettePageOptions {
  /** File names under `cases/` whose evidence page was written; only those are linked. */
  casePages?: ReadonlySet<string>;
  /** Link the local gazette.md and gazette.json from the colophon (they sit next to the page). */
  artifacts?: boolean;
}

interface Entry {
  c: GazetteCase;
  ordinal: number;
  file: string;
  href: string;
  /** Has an evidence page (else an in-page report). */
  page: boolean;
  anchor: string;
  name: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const money = (usd: number) => `$${usd.toFixed(2)}`;
const code = (value: string) => `<code>${esc(value)}</code>`;
const joinNames = (names: readonly string[]) =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) as string}`;

function headlineHtml(headline: string): string {
  return esc(headline);
}

/** Words that keep their capital after a "Label:" lead-in. */
const KEEP_CAPITAL = new Set(["I", "Mafia", "Tirion", "Python", "Docker", "Discord", "Slack", "Node"]);

/**
 * A sentence continued after a "Label:" lead-in: its first word lowercased when it is an ordinary
 * capitalised word ("The fix made …" → "the fix made …"); names, acronyms and code stay as they are.
 */
export function continueSentence(sentence: string): string {
  const word = /^[A-Z][a-z'’]*(?=$|[\s,.:;!?])/.exec(sentence)?.[0];
  return word && !KEEP_CAPITAL.has(word) ? `${sentence.charAt(0).toLowerCase()}${sentence.slice(1)}` : sentence;
}

/** "Label: the reason." in the label's colour, or just "Label." without a reason. */
function labelled(label: string, reason: string, cls: string): string {
  const lead = `<strong${cls ? ` class="${cls}"` : ""}>${esc(label)}${reason ? ":" : "."}</strong>`;
  return reason ? `${lead} ${esc(continueSentence(reason))}` : lead;
}

/** The featured case: the first complete proof (repaired, then local, then other), else the first attention item, else the first case. */
function featuredOf(entries: readonly Entry[], attention: readonly { entry?: Entry }[]): Entry | undefined {
  const rank = (c: GazetteCase) => (c.verdict === "repaired" ? 0 : c.verdict === "verified-locally:no-gate" ? 1 : 2);
  const proofs = entries.filter((e) => proofOf(e.c));
  proofs.sort((a, b) => rank(a.c) - rank(b.c) || a.ordinal - b.ordinal);
  return proofs[0] ?? attention.find((item) => item.entry)?.entry ?? entries[0];
}

/** One recorded order as a sentence about the failing test, coloured by its result. */
function evidenceRow(row: EvidenceRow, ids: readonly string[], victim: string): string {
  return `<div class="row"><span class="${resultClass(row.result)}">${esc(rowSentence(row, ids, victim))}</span></div>`;
}

function leadArticle(entry: Entry): string {
  const { c } = entry;
  const copy = verdictCopy(c.verdict);
  const proof = proofOf(c);
  const ids = [...(c.victim ? [c.victim] : []), ...c.culprits, ...c.evidence.flatMap((r) => r.order)];
  const short = (tests: readonly string[]) => shortTestName(tests, ids);
  const out: string[] = [`<article id="lead" aria-labelledby="lead-title">`];
  out.push(`<h2 id="lead-title">${esc(`${entry.name}: ${proof ? "one test breaks another." : `${continueSentence(copy.label)}.`}`)}</h2>`);
  const repo = safeExternalUrl(c.repo);
  const repoText = repo ? external(repo, repoName(c.repo) ?? "Repository") : c.repo ? esc(c.repo) : "";
  const sha = c.commit ? code(c.commit.slice(0, 7)) : "";
  if (repoText || sha) out.push(`<p class="repo">${repoText && sha ? `${repoText} at commit ${sha}` : repoText || `Commit ${sha}`}</p>`);
  const status = [`<strong class="${tone(c.verdict)}">${esc(copy.label)}</strong>`];
  if (isProven(c) && c.verdict !== "proven") status.push("Cause proven");
  out.push(`<p class="status">${status.join(" · ")}</p>`);
  if (proof) {
    const victim = code(short([proof.victim])[0] as string);
    const culprits = joinNames(short(proof.culprits).map(code));
    out.push(`<p>${victim} fails only when ${culprits} ${proof.culprits.length === 1 ? "runs" : "run"} before ${victim}. Here is what we ran:</p>`);
    for (const row of [proof.alone, proof.original, proof.reduced, proof.reverse]) if (row) out.push(evidenceRow(row, ids, proof.victim));
  } else {
    out.push(`<p>${esc(copy.explanation)}</p>`);
    if (c.reasons.length) out.push(`<p>${esc(shortReason(c.reasons[0], copy.label))}</p>`);
  }
  const checks = checksLine(c);
  const review = reviewLine(c);
  if (checks || (c.attempts > 0 && review)) {
    const value = [checks ?? "No checks recorded", review].filter(Boolean).join(" · ");
    const where = c.verdict === "verified-locally:no-gate" ? "Checks of the fix on this machine" : "Checks of the fix";
    out.push(`<div class="row"><b>${where}</b><span class="${tone(c.verdict)}">${esc(value)}</span></div>`);
  }
  const leak = leakCopy(c.leak, c.leakExplanation);
  if (leak) out.push(`<p class="muted">${esc(leak)}</p>`);
  if (c.aloneChecks?.alwaysFailing) out.push(`<p class="muted">${esc(aloneChecksSentence(c.aloneChecks))}</p>`);
  const links = [`<a class="primary" href="${esc(entry.href)}">Open ${esc(entry.name)} →</a>`];
  if (proof) links.push(`<a href="#wall">Evidence wall ↓</a>`);
  const pr = c.pr && safeExternalUrl(c.pr.url);
  if (pr && c.pr) links.push(external(pr, `Pull request #${c.pr.number}`));
  out.push(`<div class="links">${links.join("")}</div>`, "</article>");
  return out.join("\n");
}

/** The evidence wall plate for a proven featured case; the test names on the notes, the facts in the caption. */
function wall(entry: Entry): string {
  const proof = proofOf(entry.c);
  if (!proof) return "";
  const ids = [proof.victim, ...proof.culprits];
  const names = shortTestName(ids);
  const all = [...ids, ...entry.c.evidence.flatMap((r) => r.order)];
  const leak = leakCopy(entry.c.leak, entry.c.leakExplanation);
  return [
    `<details id="board">`,
    `<summary>Evidence wall · ${esc(entry.name)}</summary>`,
    `<figure id="wall">`,
    `<div class="wall" aria-hidden="true">`,
    `<img loading="lazy" src="assets/wall.webp" width="1672" height="941" alt="">`,
    wallNote("left", names.slice(1).join(" + "), "check", esc),
    wallNote("right", names[0] as string, "x", esc),
    evidenceNotes({ tests: proof.reduced.order.length, result: parseResult(proof.reduced.result) }, leakKind(entry.c.leak), esc),
    `</div>`,
    `<figcaption class="caption">The failing test is ${code(names[0] as string)}. The test that breaks it is ${joinNames(names.slice(1).map(code))}. ${esc(
      rowSentence(proof.reduced, all, proof.victim),
    )}${leak ? ` ${esc(leak)}` : ""}</figcaption>`,
    `</figure>`,
    `</details>`,
  ].join("\n");
}

const LEDGER: readonly [CountKey, string][] = [
  ["experiments", "Test runs"],
  ["cases", "Projects checked"],
  ["proven", "Causes proven"],
  ["repaired", "Fixed and approved by SonarQube"],
  ["verifiedLocally", "Fixed, awaiting review"],
  ["rejected", "Fixes rejected"],
  ["inconclusive", "Not proven"],
  ["brittle", "Tests that fail on their own"],
  ["skippedInstalls", "Projects that couldn't be installed"],
  ["unfinished", "Runs that stopped early"],
  ["crashRecoveries", "Restarts after a crash"],
  ["repeated", "Test runs repeated after a restart"],
];

function ledger(counts: Partial<GazetteCounts>, cases: GazetteCase[] | undefined): string {
  const items: [string, string][] = LEDGER.filter(([key]) => counts[key] !== undefined).map(([key, label]) => [label, String(counts[key])]);
  if (cases) {
    items.push(["Projects where every test passed", String(cases.filter((c) => c.verdict === "no victims").length)]);
    items.push(["Projects with only one test", String(cases.filter((c) => c.verdict === "skipped: fewer than two tests: no order to shuffle").length)]);
  }
  if (counts.costUsd !== undefined) items.push(["Spent on AI", money(counts.costUsd)]);
  if (!items.length) return "";
  const summary = ["Night totals", counts.experiments !== undefined ? `${counts.experiments} test runs` : "", counts.costUsd !== undefined ? `${money(counts.costUsd)} spent on AI` : ""]
    .filter(Boolean)
    .join(" · ");
  return `<details>\n<summary>${esc(summary)}</summary>\n<dl class="ledger">${items.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>\n</details>`;
}

function benchmark(score: ScoreTotals | undefined): string {
  if (!score) return "";
  const summary =
    score.victims === 0 ? "Score against known answers: no known failing tests to score" : `Score against known answers: found ${score.found} of ${score.victims} known failing tests`;
  const parts = [
    `${score.cases} projects scored`,
    `${score.notRun} projects not run`,
    `${score.missed} known failing tests missed`,
    `${score.wrongCulprit} times the wrong test was blamed`,
    `${score.falsePositive} false alarms`,
    `${score.outOfScope} known failing tests outside what Mafia CI checks`,
    ...(typeof score.unlabelled === "number" ? [`${score.unlabelled} new pairs not in the answer key`] : []),
  ];
  return [
    `<details id="benchmark">`,
    `<summary>${esc(summary)}</summary>`,
    `<p>${esc(parts.join(" · "))}</p>`,
    `<p>The score counts individual failing tests. The totals above count projects.</p>`,
    `</details>`,
  ].join("\n");
}

const STRIP: readonly [CountKey, string][] = [
  ["proven", "Causes proven"],
  ["repaired", "Fixed and approved by SonarQube"],
  ["verifiedLocally", "Fixed, awaiting review"],
  ["rejected", "Fixes rejected"],
  ["inconclusive", "Not proven"],
  ["costUsd", "Spent on AI"],
];

/** The Gazette's front page: a complete static HTML document. */
export function renderGazettePage(facts: LooseFacts | GazetteFacts, prose?: GazetteProse, opts: GazettePageOptions = {}): string {
  const loose = facts as LooseFacts;
  const cases = Array.isArray(loose.cases) ? loose.cases.map(normalise) : undefined;
  const { counts, disagree } = resolveCounts(loose.counts, cases);
  const date = nightDate(loose.night);
  const accepted = prose && cases && !checkProse(prose, { ...loose, cases, counts } as GazetteFacts) ? prose : undefined;
  const lead = accepted ? { headline: accepted.headline, intro: accepted.intro } : offlineLead(counts, cases?.map((c) => c.verdict));
  const pages = opts.casePages ?? new Set<string>();

  const files = caseFileNames((cases ?? []).map((c) => c.caseId));
  const entries: Entry[] = (cases ?? []).map((c, i) => {
    const file = files[i] as string;
    const anchor = `report-${file.slice(0, -".html".length)}`;
    const page = pages.has(file);
    return { c, ordinal: i + 1, file, page, anchor, href: page ? `cases/${encodeURIComponent(file)}` : `#${anchor}`, name: c.caseId || `Case ${i + 1}` };
  });
  const byId = new Map<string, Entry>();
  for (const entry of entries) if (entry.c.caseId && !byId.has(entry.c.caseId)) byId.set(entry.c.caseId, entry);

  // Needs attention: the saved list (or derived like buildGazette), rejections first, then stopped runs.
  // A repaired case with an open pull request waits on a human too (derived lists assume no review yet).
  const rawAttention = Array.isArray(loose.needsAttention)
    ? loose.needsAttention.map((item) => ({ caseId: text(item?.caseId), reason: text(item?.reason), pr: prLink(item?.pr) }))
    : (cases ?? [])
        .filter((c) => isRejected(c) || isStopped(c) || awaitsReview(c))
        .map((c) => (awaitsReview(c) ? { caseId: c.caseId, reason: AWAITING_REVIEW, pr: prLink(c.pr) } : { caseId: c.caseId, reason: c.reasons[0] ?? "", pr: undefined }));
  const group = (entry?: Entry) => (!entry ? 2 : isRejected(entry.c) ? 0 : isStopped(entry.c) ? 1 : 2);
  const attention = rawAttention
    .map((item, index) => ({ ...item, index, entry: byId.get(item.caseId) }))
    .sort((a, b) => group(a.entry) - group(b.entry) || a.index - b.index);

  const featured = featuredOf(entries, attention);
  const title = `The Night Shift Gazette${date ? ` · ${date.long}` : ""} · Mafia CI`;
  const casesWord = (n: number) => `${n} ${n === 1 ? "case" : "cases"}`;

  const html: string[] = [];
  html.push(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${STYLE}</style>
</head>
<body id="top">
<a class="skip" href="#cases">Skip to all cases</a>
<header>
<img class="cover" src="assets/title.webp" width="1672" height="941" alt="Mafia CI. A black cat with a lime check tag stands in the shadow of a detective in a fedora.">
<div class="imprint"><div class="name">The Night Shift Gazette</div>${
    date ? `<time datetime="${esc(date.iso)}">Morning edition, ${esc(date.long)}</time>` : `<span class="edition">Morning edition</span>`
  }</div>
</header>
<main>`);

  // Lead
  const leadLinks: string[] = [];
  if (featured) leadLinks.push(`<a class="primary" href="#lead">Read the lead case ↓</a>`);
  else if (attention.length) leadLinks.push(`<a class="primary" href="#needs">Needs a human ↓</a>`);
  if (counts.cases !== undefined && counts.cases > 0) leadLinks.push(`<a href="#cases">All ${counts.cases} cases ↓</a>`);
  else if (cases?.length) leadLinks.push(`<a href="#cases">All cases ↓</a>`);
  html.push(`<section class="hero" aria-labelledby="headline">
<h1 class="headline" id="headline">${headlineHtml(lead.headline)}</h1>
<p class="explainer">${esc(EXPLAINER)}</p>
<p class="intro">${esc(lead.intro)}</p>
${leadLinks.length ? `<nav class="links" aria-label="In this edition">${leadLinks.join("")}</nav>` : ""}
</section>`);

  // Strip
  const strip = STRIP.filter(([key]) => counts[key] !== undefined).map(([key, label]) => {
    const value = key === "costUsd" ? money(counts.costUsd as number) : String(counts[key]);
    return `<div><b>${esc(value)}</b><span>${esc(label)}</span></div>`;
  });
  if (strip.length) html.push(`<div class="stats" role="group" aria-label="Overnight totals">${strip.join("")}</div>`);
  if (disagree.length) {
    const names = disagree.map((key) => LEDGER.find(([k]) => k === key)?.[1] ?? key);
    html.push(`<p class="notice" role="note">The totals and the case list disagree on: ${esc(joinNames(names))}. Read this report with care.</p>`);
  }

  // Lead case and the morning desk
  const desk: string[] = [`<section class="queue" aria-labelledby="needs">`];
  desk.push(`<h2 id="needs">${attention.length ? esc(`Needs a human: ${casesWord(attention.length)}`) : "Needs a human"}</h2>`);
  if (!attention.length) desk.push(`<p class="muted">No case needs a human this morning.</p>`);
  for (const item of attention) {
    const label = verdictCopy(item.entry?.c.verdict).label;
    const reason = shortReason(item.reason || item.entry?.c.reasons[0]);
    const name = `<b>${esc(item.caseId || "Unnamed case")}</b>`;
    if (item.pr) {
      // Two links in one row (the pull request and the case file), so the row itself is not a link.
      const links = [`<a href="${esc(item.pr.url)}">Pull request #${item.pr.number}</a>`, ...(item.entry ? [`<a href="${esc(item.entry.href)}">Case file</a>`] : [])];
      desk.push(`<div class="item">${name}<span>${labelled(label, reason, "ok")} ${links.join(" · ")}</span></div>`);
    } else {
      const body = `${name}<span>${labelled(label, reason, "fail")}</span>`;
      desk.push(item.entry ? `<a href="${esc(item.entry.href)}">${body}</a>` : `<div class="item">${body}</div>`);
    }
  }
  desk.push(`</section>`);
  html.push(`<div class="columns">`, featured ? leadArticle(featured) : "", desk.join("\n"), `</div>`);
  if (featured) html.push(wall(featured));

  // Register
  html.push(`<section id="cases" aria-labelledby="register">`);
  html.push(`<h2 id="register">${cases?.length ? esc(`Every case: ${casesWord(cases.length)}`) : "Every case"}</h2>`);
  if (!cases) html.push(`<p class="muted">The case list is missing from this report.</p>`);
  else if (!cases.length) html.push(`<p class="muted">No cases recorded.</p>`);
  else {
    html.push(`<ol class="register">`);
    for (const entry of entries) {
      const { c } = entry;
      const copy = verdictCopy(c.verdict);
      const where = [repoName(c.repo) ?? (c.repo || undefined), c.commit ? c.commit.slice(0, 7) : undefined].filter(Boolean).join(" · ");
      html.push(
        `<li><a class="entry" href="${esc(entry.href)}"><small>${pad(entry.ordinal)}</small><span class="record">${esc(entry.name)}${where ? `<small>${esc(where)}</small>` : ""}</span><strong class="${tone(c.verdict)}">${esc(copy.label)}</strong><span class="note">${esc(noteOf(c))}</span></a></li>`,
      );
    }
    html.push(`</ol>`);
  }
  html.push(`</section>`);

  const ledgerHtml = ledger(counts, cases);
  if (ledgerHtml) html.push(ledgerHtml);
  const scoreHtml = benchmark(loose.score);
  if (scoreHtml) html.push(scoreHtml);

  // In-page reports for cases without an evidence page: the short reason, the full record in a disclosure.
  const reports = entries.filter((entry) => !entry.page);
  if (reports.length) {
    const allStopped = reports.every((entry) => isStopped(entry.c));
    html.push(`<section class="reports" aria-labelledby="reports">`, `<h2 id="reports">${allStopped ? "Runs that stopped early" : "Cases without a case page"}</h2>`);
    for (const entry of reports) {
      const { c } = entry;
      const copy = verdictCopy(c.verdict);
      const reason = c.reasons.length ? shortReason(c.reasons[0], copy.label) : "";
      const ids = [...(c.victim ? [c.victim] : []), ...c.culprits, ...c.evidence.flatMap((r) => r.order)];
      const orders = c.evidence.map((row) => `<li>${esc(rowSentence(row, ids, c.victim))}</li>`);
      const raw = [`<p>Raw verdict: <code>${esc(c.verdict || "missing")}</code></p>`, ...c.reasons.map((r) => `<pre>${esc(r.replace(/\r\n?/g, "\n"))}</pre>`)];
      html.push(
        [
          `<details id="${esc(entry.anchor)}">`,
          `<summary>${esc([entry.name, copy.label, reason].filter(Boolean).join(" · "))}</summary>`,
          `<p>${esc(copy.explanation)}</p>`,
          ...(orders.length ? [`<h3>What we ran</h3>`, `<ul>${orders.join("")}</ul>`] : []),
          `<details><summary>Technical details</summary>${raw.join("\n")}</details>`,
          `<p><a href="#cases">Back to all cases ↑</a></p>`,
          `</details>`,
        ].join("\n"),
      );
    }
    html.push(`</section>`);
  }

  html.push(`</main>`);
  const artifacts = opts.artifacts ? `<a href="gazette.md">Markdown</a><a href="gazette.json">JSON</a>` : "";
  html.push(
    `<footer><span>${esc(accepted?.signoff ?? "Filed by the night shift · Mafia CI")}</span><div class="links">${artifacts}<a href="#top">Back to top ↑</a></div></footer>`,
    `</body>`,
    `</html>`,
    "",
  );
  return html.filter((part) => part !== "").join("\n");
}

const STYLE = `
${fontFaces("assets/fonts/")}
:root{color-scheme:dark;--night:#04091c;--ink:#04091c;--text:#f7f3e9;--muted:#c8c1b5;--lime:#beff46;--rule:#938d81;--fail:#ff9f97;--paper:#ede6d6;--panel:#071536;--display:"Luckiest Guy",Impact,"Arial Narrow",sans-serif;--sans:"IBM Plex Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;--mono:"IBM Plex Mono","SFMono-Regular",Consolas,"Liberation Mono",monospace}
*{box-sizing:border-box}
.columns>*,.entry>*{min-width:0}
body{background:var(--night);color:var(--text);margin:0 auto;width:min(1160px,94%);font:400 16px/1.5 var(--sans);overflow-wrap:anywhere;container-type:inline-size}
strong,b{font-weight:600}
a{color:inherit;text-underline-offset:.2em}a:hover,summary:hover{color:var(--lime)}
a:focus-visible,summary:focus-visible{outline:3px solid var(--lime);outline-offset:3px}
.skip{position:absolute;top:-100px;padding:12px;background:var(--night)}.skip:focus{top:8px;z-index:3}
.imprint,footer,.row,.links{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.cover{display:block;width:100%;height:auto;aspect-ratio:1672/941}
.imprint{border-top:1px solid var(--rule);border-bottom:4px double var(--rule);padding:10px 0;gap:6px 16px}
time,.edition{color:var(--text);font:400 16px/1.5 var(--sans)}
h1,h2,h3,p,figure,dl,dd,ol{margin:0}
.name,h1,h2{font-family:var(--display);font-weight:400;font-synthesis:none;line-height:1.04;text-wrap:balance;color:var(--text)}
.name{font-size:clamp(23px,3cqi,32px)}
h1{font-size:clamp(38px,7.5cqi,84px);margin:20px 0 12px}
h2{font-size:clamp(30px,4.2cqi,46px)}
h3{font:600 18px/1.35 var(--sans);color:var(--text);margin:12px 0 8px}
.hero{padding:0}
.explainer{font-size:18px;line-height:1.5;max-width:73ch;margin-bottom:12px}
.intro{font-size:clamp(16px,1.86cqi,20px);line-height:1.45;max-width:73ch}
.columns{display:grid;gap:32px}
.wall img{display:block;width:100%;height:auto;aspect-ratio:1672/941}
.links{justify-content:flex-start;gap:8px 24px;margin-top:16px;font-weight:600;font-size:16px}
.links a{display:inline-flex;align-items:center;gap:6px;min-height:44px}
.links .primary{background:var(--lime);color:var(--ink);text-decoration:none;padding:0 16px}
.primary:hover{background:var(--text)}
.ext{font-weight:400;color:var(--muted)}
.stats{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));background:var(--paper);color:var(--ink);padding:14px 0;margin-top:20px}
.stats div{text-align:center;border-left:1px solid var(--rule);padding:0 4px}
.stats div:first-child{border:0}
.stats b{display:block;font:600 clamp(24px,3cqi,34px)/1.12 var(--sans);font-variant-numeric:tabular-nums}
.stats span{display:block;font:400 16px/1.3 var(--sans);margin-top:4px}
.notice{border:1px solid var(--fail);color:var(--fail);padding:12px;margin-top:16px}
.columns{grid-template-columns:1.08fr 1fr;padding:32px 0}
article{border-right:1px solid var(--rule);padding-right:32px}
.columns h2{margin:0 0 12px}
.repo{margin-bottom:12px}
code,pre,.record,.queue b{font:500 16px/1.5 var(--mono);font-variant-ligatures:none}
article p{margin-bottom:12px}
.row,.queue>a,.queue .item,summary,.entry{border-top:1px solid var(--rule);padding:12px 0}
.row{font-size:16px;gap:4px 12px}
.fail{color:var(--fail)}.ok{color:var(--lime)}
.queue>a,.queue .item{display:grid;grid-template-columns:1fr auto;text-decoration:none;gap:2px 12px}
.queue>a:after{content:"→";grid-column:2;grid-row:1/3;align-self:center;font-size:22px}
.queue>a:hover b,.entry:hover .record{text-decoration:underline}
.queue span,.muted,footer{color:var(--muted);font-size:16px}
details{border-bottom:1px solid var(--rule)}
summary{font-weight:600;cursor:pointer;color:var(--muted);min-height:48px}
details[open] summary{margin-bottom:8px}
.wall{position:relative;container-type:inline-size}
.wall .note{position:absolute;display:flex;align-items:center;justify-content:center;gap:.35em;text-align:center;overflow:hidden;color:#0b1838;font-family:var(--mono);font-weight:700;line-height:1.05}
.wall .note i{font-style:normal;font-family:var(--sans);font-weight:800}.wall .note i.x{color:#7a1410}
.caption{padding:16px 0}
#cases{padding:32px 0 16px}
#cases h2{margin-bottom:12px}

.register{list-style:none;padding:0}
.entry{display:grid;grid-template-columns:32px 1fr 1.12fr 1.54fr 24px;gap:12px;text-decoration:none;align-items:center;font-size:16px;min-height:54px}
.entry small{font:500 15px var(--mono);color:var(--muted)}
.record small{display:block;font-weight:400;font-size:15px}
.entry:after{content:"→";font-size:20px;text-align:right}
.entry:hover,.queue>a:hover{background:var(--panel)}
.entry .note{color:var(--muted);font-size:15px}
.ledger{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px 24px;padding-bottom:16px}
.ledger div{display:flex;flex-direction:column-reverse;justify-content:flex-end;gap:2px;border-top:1px solid var(--rule);padding-top:8px}
dt{color:var(--muted);font:400 16px/1.4 var(--sans)}
dd{font:600 clamp(22px,2.4cqi,28px)/1.2 var(--sans);font-variant-numeric:tabular-nums}
details:target{background:var(--panel);outline:2px solid var(--muted);outline-offset:4px}
details p,pre{margin-bottom:16px}pre{white-space:pre-wrap;overflow-wrap:anywhere;color:var(--muted);font-size:15px;line-height:1.55}
.reports{padding-top:32px}.reports h2{margin-bottom:16px}
footer{padding:24px 0 36px}
footer a{padding:12px 0}
@media(max-width:1065px){
.wall{display:grid;grid-template-columns:1fr 1fr;gap:1px}
.wall img{grid-column:1/-1}
.wall .note{position:static;width:auto!important;height:auto!important;font:700 15px/1.4 var(--mono)!important;background:var(--paper);padding:8px}
}
@media(max-width:920px){
.columns{gap:20px}article{padding-right:20px}
.entry{grid-template-columns:24px 1fr 1.2fr 20px;gap:4px 12px}.entry .note{grid-column:2/4}.entry:after{grid-area:1/4/3/5}
}
@media(max-width:740px){
.columns{grid-template-columns:1fr}.imprint{padding:8px 0}
.stats{grid-template-columns:repeat(3,minmax(0,1fr));row-gap:14px}.stats div:nth-child(4){border:0}
article{border:0;padding:0}.columns{padding:24px 0}
.entry{grid-template-columns:24px 1fr 16px;gap:4px 8px}.entry .note,.entry strong{grid-column:2}.entry:after{grid-area:1/3/4/4}
.links{gap:16px}.links .primary{padding:0 12px}footer{display:block}footer a{display:inline-block}
}
@media(max-width:440px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.stats div:nth-child(odd){border:0}.links .primary{padding:0 8px}}
@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important;animation:none!important}}
`;
