/**
 * Page A1 of the web Gazette, the front page of the Mafia CI edition (docs/design/gazette-newspaper):
 * one static, escaped HTML document with one inline style, no script and no network. Its words come
 * from the night's facts or from the model's checked prose. The shared helpers here (safe file names,
 * escaping, dates, proofs) serve the case pages, the chat cards and the PR body too.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { EvidenceRow } from "../detective/investigate.js";
import { plainWords, proofRows } from "../notify/cards.js";
import { offlineLead, shortReason, verdictCopy } from "./copy.js";
import { AWAITING_REVIEW, awaitsReview, checkProse, type GazetteCase, type GazetteCounts, type GazetteFacts, type GazetteProse, type MissedTest } from "./gazette.js";
import { clockTime } from "./night-log.js";
import {
  CREASE_FILTER,
  FONT_LICENCES,
  asSentence,
  REPORT_FONTS,
  capitalise,
  caseNames,
  caseWords,
  counted,
  humanSentence,
  joinAnd,
  longDate,
  numberWord,
  paperStyle,
  plainNames,
  repoTitle,
  scoreSentence,
  statusSentence,
  theTests,
} from "./newspaper.js";

/** The art a night folder's `assets/` ships (cat-avatar.png and title.png are for the chat bots only). */
export const REPORT_ART = ["title.webp", "wall.webp", "night-office.webp", "file.webp", "cat.webp"] as const;

export { REPORT_FONTS, fontFaces } from "./newspaper.js";

/** `assets/report/fonts` of the project: the four families' woff2 files and their OFL licences. */
export function defaultFontsDir(): string {
  return join(defaultAssetsDir(), "fonts");
}

const sameFile = (a: string, b: string) => statSync(a).size === statSync(b).size && readFileSync(a).equals(readFileSync(b));

/** Copies `source` to `target` unless it is missing or already the same; returns whether `target` is there. */
function copyOnce(source: string, target: string): boolean {
  if (!existsSync(source)) return false;
  if (!existsSync(target) || !sameFile(source, target)) {
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
  }
  return true;
}

/**
 * Copies the font files and their licences into `<nightDir>/assets/fonts/`; returns the files
 * present there. A missing file is skipped: the pages fall back to the serif fonts in their stacks.
 */
export function copyNightFonts(nightDir: string, from: string = defaultFontsDir()): string[] {
  const to = join(nightDir, "assets", "fonts");
  const names = [...REPORT_FONTS.map((f) => f.file), ...FONT_LICENCES];
  return names.map((name) => join(to, name)).filter((target, i) => copyOnce(join(from, names[i] as string), target));
}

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

/** What the old design left in a night's `assets/`; removed when the night is rendered again. */
export const STALE_ASSETS = ["case.css", "case.js"] as const;

/**
 * Copies the shared art and fonts once into `<nightDir>/assets/` and removes the old design's stale
 * files; returns the files present there. Missing art is skipped.
 */
export function copyNightAssets(nightDir: string, from: string = defaultAssetsDir()): string[] {
  const to = join(nightDir, "assets");
  for (const name of STALE_ASSETS) rmSync(join(to, name), { force: true });
  const present = REPORT_ART.map((name) => join(to, name)).filter((target, i) => copyOnce(join(from, REPORT_ART[i] as string), target));
  present.push(...copyNightFonts(nightDir, join(from, "fonts")));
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

/** A saved pull request with a number and a safe web address, else undefined. */
function prLink(raw: unknown): { number: number; url: string } | undefined {
  const pr = raw as { number?: unknown; url?: unknown } | undefined;
  const url = safeExternalUrl(pr?.url);
  return url && typeof pr?.number === "number" ? { number: pr.number, url } : undefined;
}

/** An http(s) URL without credentials, normalised, or undefined. */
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

/** A case as read from disk, with every list present. */
export function normaliseCase(raw: Partial<GazetteCase>): GazetteCase {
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
    ...(Array.isArray(raw.checkList) ? { checkList: raw.checkList } : {}),
    ...(raw.fix ? { fix: raw.fix } : {}),
    ...(raw.pr ? { pr: raw.pr } : {}),
    ...(raw.gate ? { gate: raw.gate } : {}),
    reasons: list(raw.reasons).filter((r) => typeof r === "string"),
    ...(typeof raw.why === "string" && raw.why ? { why: raw.why } : {}),
    ...(Array.isArray(raw.log) ? { log: raw.log.filter((l) => typeof l?.at === "string" && typeof l.text === "string" && typeof l.kind === "string") } : {}),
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
  const match = /^(\d+)\/(\d+) failed$/.exec(String(result ?? "").trim());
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

/** "Failed 1 of 1" or "Passed 5 of 5" for a short slip; the recorded text when it isn't a fraction. */
export function slipWords(result: string): string {
  const parsed = parseResult(result);
  if (!parsed) return result.trim() || "No result";
  return parsed.failures > 0 ? `Failed ${parsed.failures} of ${parsed.runs}` : `Passed ${parsed.runs} of ${parsed.runs}`;
}

// ---------------------------------------------------------------- page A1

export interface GazettePageOptions {
  /** File names under `cases/` whose case page was written; only those are linked. */
  casePages?: ReadonlySet<string>;
  /** Link the local gazette.md and gazette.json at the bottom of the page (they sit next to it). */
  artifacts?: boolean;
}

interface Entry {
  c: GazetteCase;
  /** The case's page number: A2 for the night's first case. */
  page: number;
  /** `cases/<file>` when the case page was written. */
  href?: string;
}

/** The featured case: the first complete proof (repaired, then local, then other), else the first attention item, else the first case. */
function featuredOf(entries: readonly Entry[], attention: readonly { entry?: Entry }[]): Entry | undefined {
  const rank = (c: GazetteCase) => (c.verdict === "repaired" ? 0 : c.verdict === "verified-locally:no-gate" ? 1 : 2);
  const proofs = entries.filter((e) => proofOf(e.c));
  proofs.sort((a, b) => rank(a.c) - rank(b.c) || a.page - b.page);
  return proofs[0] ?? attention.find((item) => item.entry)?.entry ?? entries[0];
}

const money = (usd: number) => (usd < 1 ? `${Math.round(usd * 100)} ${Math.round(usd * 100) === 1 ? "cent" : "cents"}` : `$${usd.toFixed(2)}`);

/** "One case in 131 test runs." */
function countSentence(cases: number | undefined, runs: number | undefined): string {
  const what = cases === undefined ? "The case list is missing" : cases === 0 ? "No cases" : capitalise(counted(cases, "case"));
  return `${what}${runs !== undefined ? ` in ${runs} test ${runs === 1 ? "run" : "runs"}` : ""}.`;
}

/** The blotter's one or two plain sentences about a case. */
function blotterSentences(c: GazetteCase): string {
  const out: string[] = [];
  if (isProven(c)) {
    const names = caseNames(c);
    const culprits = c.culprits.map((t) => names.get(t) as string);
    out.push(`Running ${theTests(culprits).replace(/^The/, "the")} first made the ${names.get(c.victim as string) as string} test fail.`);
    if (c.checks && c.checks.total > 0) {
      out.push(
        c.checks.passed === c.checks.total
          ? `The fix passed all ${c.checks.total} local checks.`
          : `The fix passed ${c.checks.passed} of ${c.checks.total} local checks.`,
      );
    } else if (c.attempts === 0) out.push("No fix was attempted.");
  } else {
    out.push(verdictCopy(c.verdict).explanation);
  }
  if (isRejected(c) || isStopped(c)) {
    const reason = shortReason(c.reasons[0], "");
    if (reason) out.push(asSentence(reason));
  }
  return out.slice(0, 2).join(" ");
}

type Need = { reason: string; pr?: { number: number; url: string } | undefined; entry?: Entry | undefined };

/**
 * The line under the edition line: what needs a human, from the chat cards' attention list (pull
 * requests to approve, rejected fixes, stopped runs) and the local patches to review; a bold lead-in
 * linked to the first case that needs a human, then plain sentences about that case.
 */
function editorLine(entries: readonly Entry[], attention: readonly Need[]): string {
  const prs = attention.filter((item) => item.reason === AWAITING_REVIEW || item.pr);
  const rest = attention.filter((item) => !prs.includes(item));
  const local = entries.filter((e) => e.c.verdict === "verified-locally:no-gate");
  const rejected = rest.filter((item) => item.entry && isRejected(item.entry.c));
  const stopped = rest.filter((item) => item.entry && isStopped(item.entry.c));
  const phrases = [
    prs.length ? `approve or reject ${counted(prs.length, "pull request")}` : "",
    local.length ? `review ${counted(local.length, "local patch", "local patches")}` : "",
    rejected.length ? `read why ${rejected.length === 1 ? "one fix was" : `${numberWord(rejected.length)} fixes were`} rejected` : "",
    stopped.length ? `check ${counted(stopped.length, "run")} that stopped early` : "",
  ].filter(Boolean);
  if (!phrases.length) return `<p class="editor"><strong>Nothing needs you this morning.</strong></p>`;
  const lead = esc(`${capitalise(joinAnd(phrases))}.`);

  const first: { entry?: Entry | undefined; item?: Need } = prs[0] ? { entry: prs[0].entry, item: prs[0] } : local[0] ? { entry: local[0] } : { entry: (rejected[0] ?? stopped[0])?.entry, item: rejected[0] ?? stopped[0] };
  const c = first.entry?.c;
  const fullPage = c && isProven(c) && !c.verdict.startsWith("skipped");
  const href = first.entry?.href ? `${first.entry.href}${fullPage ? "#fix" : ""}` : first.item?.pr?.url;
  const words: string[] = [];
  let scope = "";
  if (first.item && prs.includes(first.item)) {
    if (first.item.pr) words.push(`Pull request #${first.item.pr.number} is waiting for review.`);
    if (c?.gate === "OK") words.push("SonarQube approved it.");
  } else if (c?.verdict === "verified-locally:no-gate") {
    const total = c.checkList?.length || c.checks?.total;
    const passed = c.checkList?.length ? c.checkList.filter((ch) => ch.pass).length : c.checks?.passed;
    if (total && passed !== undefined) words.push(passed === total ? `${capitalise(numberWord(total))} local checks passed.` : `${passed} of ${total} local checks passed.`);
    if (!c.pr) scope = "No SonarQube gate. No upstream PR.";
  } else if (c) {
    const reason = shortReason(first.item?.reason || c.reasons[0], verdictCopy(c.verdict).explanation);
    if (reason) words.push(asSentence(reason));
  }
  const bold = href ? `<a href="${esc(href)}">${lead}</a>` : lead;
  return `<p class="editor"><strong>${bold}</strong>${words.length ? ` ${esc(words.join(" "))}` : ""}${scope ? ` <span class="scope">${esc(scope)}</span>` : ""}</p>`;
}

/** "once", "twice", "3 times". */
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
/** A reason as a clause after a colon: no capital, no full stop. */
const clause = (text: string) => {
  const t = text.trim().replace(/\.$/, "");
  return t && /^[A-Z][a-z]/.test(t) ? `${t.charAt(0).toLowerCase()}${t.slice(1)}` : t;
};

/** The setbacks by kind, each an escaped HTML paragraph in the night's case order. */
interface Setbacks {
  /** Projects that wouldn't install or whose tests wouldn't start. */
  untestable: string[];
  cold: string[];
  stopped: string[];
  rejected: string[];
  /** About the whole night: the scored night's misses, then the knock-outs. */
  night: string[];
}

/**
 * "What went wrong": failed installs, cases that went cold, runs that stopped, rejected fixes, the
 * known failing tests a scored night missed and the knock-outs, each only when the night's data has
 * it. Escaped HTML paragraphs by kind; `cleanNight` says when there are none.
 */
function setbacks(cases: readonly GazetteCase[], counts: Partial<GazetteCounts>, score: ScoreLike | undefined, missed: readonly MissedTest[] | undefined): Setbacks {
  const out: Setbacks = { untestable: [], cold: [], stopped: [], rejected: [], night: [] };
  const who = (c: GazetteCase) => `<strong>${esc(repoTitle(c))}</strong>`;
  for (const c of cases) {
    if (c.verdict.startsWith("skipped: won't install")) {
      out.untestable.push(`<p>${who(c)} wouldn’t install${c.why ? `: ${esc(clause(c.why))}` : ", so its tests never ran"}.</p>`);
    } else if (c.verdict.startsWith("skipped: won't collect")) {
      out.untestable.push(`<p>${who(c)}’s tests wouldn’t start${c.why ? `: ${esc(clause(c.why))}` : ""}.</p>`);
    }
  }
  for (const c of cases) if (c.verdict.startsWith("inconclusive")) out.cold.push(`<p>${who(c)} went cold. ${esc(verdictCopy(c.verdict).explanation)}</p>`);
  for (const c of cases) {
    if (!isStopped(c)) continue;
    const reason = shortReason(c.reasons[0], "");
    out.stopped.push(`<p>${who(c)}’s run stopped early.${reason ? ` ${esc(asSentence(reason))}` : ""}</p>`);
  }
  for (const c of cases) {
    if (!isRejected(c)) continue;
    const reason = shortReason(c.reasons[0], verdictCopy(c.verdict).explanation);
    out.rejected.push(`<p>${who(c)} had its fix rejected.${reason ? ` ${esc(asSentence(reason))}` : ""}</p>`);
  }
  if (score && score.victims > 0 && typeof score.missed === "number" && score.missed > 0) {
    const parts = [`found ${score.found}`, `missed ${score.missed}`, ...(score.wrongCulprit > 0 ? [`blamed the wrong test for ${score.wrongCulprit}`] : [])];
    let text = `Of ${score.victims} known failing tests, the night ${joinAnd(parts)}.`;
    const named = (missed ?? []).slice(0, 3);
    if (named.length) {
      const names = plainNames(named.map((m) => m.victim));
      const title = (caseId: string) => {
        const c = cases.find((x) => x.caseId === caseId);
        return c ? repoTitle(c) : caseId;
      };
      const more = score.missed - named.length;
      const list = named.map((m, i) => `the ${names[i] as string} test in ${title(m.caseId)}`);
      text += ` Missed: ${joinAnd([...list, ...(more > 0 ? [`${more} more`] : [])])}.`;
    }
    out.night.push(`<p>${esc(text)}</p>`);
  }
  const knocks = counts.crashRecoveries ?? 0;
  if (knocks > 0) {
    const at = cases
      .flatMap((c) => c.log ?? [])
      .filter((line) => line.kind === "knocked-out")
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .map((line) => clockTime(line.at))
      .filter((t): t is string => Boolean(t));
    const when = at.length === knocks ? `, at ${joinAnd(at)},` : "";
    out.night.push(`<p><strong>The night shift</strong> was knocked out ${times(knocks)}${esc(when)} and picked up where it left off.</p>`);
  }
  return out;
}

/** The one paragraph of a night without setbacks. */
function cleanNight(cases: readonly GazetteCase[], counts: Partial<GazetteCounts>): string {
  const parts: string[] = [];
  if (cases.length === 1) parts.push(`${repoTitle(cases[0] as GazetteCase)} installed`);
  else if (cases.length > 1) parts.push("every project installed");
  if (cases.length && cases.every(isProven)) parts.push(cases.length === 1 ? "the case was solved" : "every case was solved");
  if (counts.crashRecoveries === 0) parts.push("the shift ran without interruption");
  const sentence = parts.length ? ` ${capitalise(joinAnd(parts))}.` : cases.length ? "" : " No project was checked.";
  return `<p>No setbacks to report.${esc(sentence)}</p>`;
}

/** A big night: more cases than the front page prints in full. */
const BIG_NIGHT = 15;
/** Full blotter entries on a big night. */
const BIG_BLOTTER = 3;
/** Setback paragraphs shown before the rest fold away on a big night. */
const BIG_SETBACKS = 4;

/**
 * The paragraphs of "What went wrong" in page order. On a normal night: projects that couldn't be
 * tested, cold cases, stopped runs, rejected fixes, then the night's lines. On a big night: the night's
 * lines first, then one of each kind in turn (stopped, rejected, couldn't be tested, cold).
 */
function setbackOrder(s: Setbacks, big: boolean): string[] {
  if (!big) return [...s.untestable, ...s.cold, ...s.stopped, ...s.rejected, ...s.night];
  const kinds = [s.stopped, s.rejected, s.untestable, s.cold];
  const out = [...s.night];
  const longest = Math.max(...kinds.map((k) => k.length));
  for (let i = 0; i < longest; i++) for (const kind of kinds) if (i < kind.length) out.push(kind[i] as string);
  return out;
}

/** The outcome groups of a big night's tally, in order; every case lands in the first that takes it. */
function tallyGroups(waitingForYes: ReadonlySet<Entry>): readonly { label: string; takes: (e: Entry) => boolean }[] {
  return [
    { label: "needs your yes or no", takes: (e) => waitingForYes.has(e) },
    { label: "fixed, ready for review", takes: (e) => e.c.verdict === "verified-locally:no-gate" },
    { label: "rejected by the local checks", takes: (e) => isRejected(e.c) },
    { label: "guilty test proven, no fix yet", takes: (e) => e.c.verdict === "proven" || (isProven(e.c) && !isStopped(e.c) && e.c.verdict !== "repaired" && !e.c.verdict.startsWith("skipped")) },
    { label: "passed in every order", takes: (e) => e.c.verdict === "no victims" },
    { label: "fail on their own, so order isn’t the cause", takes: (e) => e.c.verdict === "brittle" },
    { label: "not proven", takes: (e) => e.c.verdict.startsWith("inconclusive") },
    { label: "stopped early", takes: (e) => isStopped(e.c) },
    { label: "couldn’t be tested", takes: (e) => e.c.verdict.startsWith("skipped") },
    { label: "other outcomes", takes: () => true },
  ];
}

/** "All N cases": one closed disclosure per outcome, holding a link to each case's page. */
function tally(entries: readonly Entry[], waitingForYes: ReadonlySet<Entry>): string {
  const titles = new Map<string, number>();
  for (const e of entries) titles.set(repoTitle(e.c), (titles.get(repoTitle(e.c)) ?? 0) + 1);
  const name = (e: Entry) => {
    const title = repoTitle(e.c);
    return (titles.get(title) ?? 0) > 1 && e.c.caseId && e.c.caseId !== title ? `${title} (${e.c.caseId})` : title;
  };
  const groups = tallyGroups(waitingForYes).map((g) => ({ ...g, entries: [] as Entry[] }));
  for (const e of entries) groups.find((g) => g.takes(e))?.entries.push(e);
  const html = [`<div class="tally"><h4>${esc(`All ${entries.length} cases`)}</h4>`];
  for (const g of groups) {
    if (!g.entries.length) continue;
    const links = g.entries.map((e) => (e.href ? `<a href="${esc(e.href)}">${esc(name(e))}</a>` : esc(name(e))));
    html.push(`<details><summary><b>${g.entries.length}</b> ${esc(g.label)}</summary><p>${links.join(" · ")}</p></details>`);
  }
  html.push(`</div>`);
  return html.join("\n");
}

/** Page A1: the nameplate, the lead story, the police blotter and the box score; a complete static HTML document. */
export function renderGazettePage(facts: LooseFacts | GazetteFacts, prose?: GazetteProse, opts: GazettePageOptions = {}): string {
  const loose = facts as LooseFacts;
  const cases = Array.isArray(loose.cases) ? loose.cases.map(normaliseCase) : undefined;
  const { counts, disagree } = resolveCounts(loose.counts, cases);
  const date = nightDate(loose.night);
  const dateLine = longDate(loose.night);
  const accepted = prose && cases && !checkProse(prose, { ...loose, cases, counts } as GazetteFacts) ? prose : undefined;
  const pages = opts.casePages ?? new Set<string>();
  const files = caseFileNames((cases ?? []).map((c) => c.caseId));
  const entries: Entry[] = (cases ?? []).map((c, i) => {
    const file = files[i] as string;
    return { c, page: i + 2, ...(pages.has(file) ? { href: `cases/${encodeURIComponent(file)}` } : {}) };
  });
  const byId = new Map<string, Entry>();
  for (const entry of entries) if (entry.c.caseId && !byId.has(entry.c.caseId)) byId.set(entry.c.caseId, entry);

  // Needs a human: the saved list (or derived like buildGazette), rejections first, then stopped runs.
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
  const lead = featured && proofOf(featured.c) ? featured : undefined;
  const plain = (s: string | undefined) => (s && plainWords(s) ? s : undefined);
  const title = `The Night Shift Gazette${date ? ` · ${date.long}` : ""} · Mafia CI Edition`;

  const html: string[] = [
    `<!doctype html>`,
    `<html lang="en">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width,initial-scale=1">`,
    `<title>${esc(title)}</title>`,
    `<style>${paperStyle("assets/fonts/")}</style>`,
    `</head>`,
    `<body>`,
    CREASE_FILTER,
    `<main>`,
    `<article class="sheet" id="front" aria-label="Front page">`,
    `<header>`,
    `<h1>The Night Shift Gazette</h1>`,
  ];
  const edition = [`<b>Mafia CI Edition</b>`];
  if (dateLine && date) edition.push(`<time datetime="${esc(date.iso)}">${esc(dateLine)}</time>`);
  edition.push(`<span>Late City Final</span>`);
  if (counts.costUsd !== undefined) edition.push(`<span>$${esc(counts.costUsd.toFixed(2))}</span>`);
  html.push(`<div class="edition">${edition.join(" <i>·</i> ")}</div>`);
  if (cases) html.push(editorLine(entries, attention));
  html.push(`</header>`);

  // The lead story: the featured case, or the night itself.
  const count = countSentence(counts.cases, counts.experiments);
  const cost = counts.costUsd !== undefined ? ` The night’s AI bill came to ${money(counts.costUsd)}.` : "";
  let story: { headline: string; deck: string; paragraphs: string[]; byline: string; photo: string; alt: string; caption: string };
  if (lead) {
    const words = caseWords(lead.c, prose, { kill: true });
    const scout = proofOf(lead.c)?.original ? " · found by the Scout" : "";
    const intro = plain(accepted?.intro);
    story = {
      headline: words.headline,
      deck: words.deck,
      paragraphs: words.story,
      byline: `By the Night Shift${scout}`,
      photo: "title.webp",
      alt: "A black cat casts the long shadow of a detective beside the words Mafia CI.",
      caption: `<strong>On the night shift.</strong> ${esc(intro ?? `Mafia CI worked through ${counted(counts.cases ?? 0, "project")}.`)}${esc(cost)}`,
    };
  } else {
    const quiet = Boolean(cases?.length);
    const offline = offlineLead(counts, cases?.map((c) => c.verdict));
    story = {
      headline: plain(accepted?.headline) ?? (quiet ? "A quiet night on the night shift" : "The night shift found nothing to report"),
      deck: count,
      paragraphs: [plain(accepted?.intro) ?? offline.intro],
      byline: "By the Night Shift",
      photo: "night-office.webp",
      alt: "A black cat watches a lamp-lit desk in a rainy detective’s office.",
      caption: `<strong>The office at night.</strong> ${esc(quiet ? "No test was caught breaking another." : "No project was checked.")}${esc(cost)}`,
    };
  }
  const clipping = lead ? exhibit(lead.c) : "";
  html.push(
    `<section aria-labelledby="lead">`,
    `<div class="headline">`,
    `<h2 id="lead">${esc(story.headline)}</h2>`,
    `<p class="deck">${esc(story.deck)}</p>`,
    `</div>`,
    `<div class="lead">`,
    `<div>`,
    `<div class="byline">${esc(story.byline)}</div>`,
    `<div class="copy">${story.paragraphs.map((p) => `<p>${esc(p)}</p>`).join("")}</div>`,
    ...(clipping ? [clipping] : []),
    `</div>`,
    `<figure><div class="photo"><img src="assets/${story.photo}" width="1672" height="941" style="height:auto" alt="${esc(story.alt)}"></div>`,
    `<figcaption>${story.caption}</figcaption></figure>`,
    `</div>`,
    `</section>`,
  );

  // The police blotter: cases that need a human first, then the night's order.
  const waiting = new Map(attention.filter((item) => item.entry).map((item) => [item.entry as Entry, item]));
  const ordered = [...waiting.keys(), ...entries.filter((entry) => !waiting.has(entry))];
  // A big night prints a few cases in full and tallies the rest by outcome.
  const big = entries.length > BIG_NIGHT;
  const asksYes = (item: Need) => item.reason === AWAITING_REVIEW || Boolean(item.pr);
  const waitingForYes = new Set([...waiting].filter(([, item]) => asksYes(item)).map(([entry]) => entry));
  const picks = [
    ordered.find((e) => waitingForYes.has(e)),
    ordered.find((e) => e.c.verdict === "verified-locally:no-gate"),
    ordered.find((e) => isRejected(e.c)),
  ].filter((e): e is Entry => Boolean(e));
  const full = !big ? ordered : picks.length ? picks : ordered.slice(0, BIG_BLOTTER);
  html.push(
    `<div class="front-notes">`,
    `<section class="blotter" aria-labelledby="blotter">`,
    `<header>`,
    `<div class="cat"><img src="assets/cat.webp" width="192" height="192" alt="Mafia CI’s black cat"></div>`,
    `<div><h3 id="blotter">Police blotter</h3><p>${esc(count)}</p></div>`,
    `</header>`,
    `<div class="notice">`,
  );
  if (disagree.length) html.push(`<p class="entry"><em>${esc(`The totals and the case list disagree on ${joinKeys(disagree)}. Read this edition with care.`)}</em></p>`);
  if (!cases) html.push(`<p class="entry">The case list is missing from this edition.</p>`);
  else if (!cases.length) html.push(`<p class="entry">No cases tonight.</p>`);
  for (const entry of full) {
    const repo = repoTitle(entry.c);
    const item = waiting.get(entry);
    const status = item ? humanSentence(entry.c, repo, item.reason === AWAITING_REVIEW || Boolean(item.pr)) : statusSentence(entry.c, repo);
    const pr = item?.pr ? ` <a href="${esc(item.pr.url)}" rel="external noopener noreferrer">Pull request #${esc(item.pr.number)}</a>.` : "";
    html.push(
      `<div class="entry"><p><strong>${esc(status)}</strong> ${esc(blotterSentences(entry.c))}${pr}</p>${
        entry.href ? `<a href="${esc(entry.href)}" class="jump">Continued on Page A${entry.page}</a>` : ""
      }</div>`,
    );
  }
  html.push(`</div>`);
  if (big) html.push(tally(entries, waitingForYes));
  html.push(`</section>`);

  // What went wrong, from the night's data only.
  const score = loose.score as ScoreLike | undefined;
  if (cases) {
    const found = setbacks(cases, counts, score && typeof score.victims === "number" ? score : undefined, Array.isArray(loose.missed) ? loose.missed : undefined);
    const paragraphs = setbackOrder(found, big);
    if (!paragraphs.length) paragraphs.push(cleanNight(cases, counts));
    const folded =
      big && paragraphs.length > BIG_SETBACKS
        ? [...paragraphs.slice(0, BIG_SETBACKS), `<details><summary>${paragraphs.length - BIG_SETBACKS} more</summary>`, ...paragraphs.slice(BIG_SETBACKS), `</details>`]
        : paragraphs;
    html.push(`<section class="corrections" aria-labelledby="wrong">`, `<h3 id="wrong">What went wrong</h3>`, ...folded, `</section>`);
  }
  html.push(`</div>`);

  // The box score, when the night was scored.
  if (score && typeof score.victims === "number") {
    html.push(`<aside class="score" aria-labelledby="score"><h3 id="score">Box score</h3><p>${esc(scoreSentence(score))}</p></aside>`);
  }

  const signoff = plain(accepted?.signoff) ?? "Filed by the night shift.";
  html.push(
    `<p class="bottom">${esc(signoff)}${opts.artifacts ? ` Read the edition in <a href="gazette.md">Markdown</a> or <a href="gazette.json">JSON</a>.` : ""}</p>`,
    `</article>`,
    `</main>`,
    `</body>`,
    `</html>`,
    ``,
  );
  return html.join("\n");
}

/**
 * The lead's evidence clipping, "Exhibit A · how we know": the case card's proof rows (alone, after
 * the culprit, swapped), pasted under the story. "" when the case has no proof rows.
 */
function exhibit(c: GazetteCase): string {
  const rows = proofRows(c);
  if (!rows.length) return "";
  return [
    `<div class="exhibit" role="group" aria-label="Exhibit A, how we know">`,
    `<p>Exhibit A · how we know</p>`,
    `<ul>${rows.map((r) => `<li><span>${esc(r.label)}</span> <b>${r.pass ? "✔" : "✘"} ${esc(r.result)}</b></li>`).join("")}</ul>`,
    `</div>`,
  ].join("");
}

type ScoreLike = { victims: number; found: number; wrongCulprit: number; falsePositive: number; missed?: number };

const COUNT_WORDS: Readonly<Record<string, string>> = {
  cases: "projects checked",
  proven: "causes proven",
  repaired: "fixes approved",
  verifiedLocally: "fixes awaiting review",
  rejected: "fixes rejected",
  inconclusive: "cases not proven",
  brittle: "tests that fail on their own",
  skippedInstalls: "projects that couldn’t be installed",
  unfinished: "runs that stopped early",
};
const joinKeys = (keys: readonly string[]) => {
  const words = keys.map((key) => COUNT_WORDS[key] ?? key);
  return words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1) as string}`;
};
