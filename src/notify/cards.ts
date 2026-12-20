/**
 * The Gazette's chat cards in plain words, shared by Discord and Slack: the status label of a case,
 * short test names and their GitHub links, who did it and who got hurt, how we know, the fix, the
 * checks and the footer; and the front page's headline, sentence and tally. Every value comes from
 * the night's facts. Renderers escape what these functions return with their own `Markup`.
 */
import { verdictCopy } from "../report/copy.js";
import { nightDate, parseResult, repoName } from "../report/gazette-page.js";
import { acceptedProse, caseReasons, type GazetteCase, type GazetteFacts, type GazetteProse } from "../report/gazette.js";
import { clip, type Markup } from "./format.js";

export type StatusKind = "approved" | "ready" | "found" | "rejected" | "other";

export interface CardStatus {
  kind: StatusKind;
  title: string;
  label: string;
  emoji: string;
  accent: number;
}

/** GitHub's colours: merged purple, open green, pending amber, closed red, neutral grey. */
export const STATUS_ACCENTS: Readonly<Record<StatusKind, number>> = {
  approved: 0x8957e5,
  ready: 0x3fb950,
  found: 0xd29922,
  rejected: 0xf85149,
  other: 0x8b949e,
};

export const CASE_TITLE = "One test was breaking another";

const proven = (c: GazetteCase) => Boolean(c.victim) && c.culprits.length > 0;

/** The case's status label (the design's status table). */
export function cardStatus(c: GazetteCase): CardStatus {
  const copy = verdictCopy(c.verdict);
  if (c.verdict === "repaired") return { kind: "approved", title: CASE_TITLE, label: "Fix approved by SonarQube", emoji: "🟣", accent: STATUS_ACCENTS.approved };
  if (c.verdict.startsWith("repair-rejected") || c.verdict === "failed") {
    return { kind: "rejected", title: proven(c) ? CASE_TITLE : copy.label, label: copy.label, emoji: "🔴", accent: STATUS_ACCENTS.rejected };
  }
  const awaiting = Boolean(c.pr) && c.gate !== "OK" && c.gate !== "ERROR";
  if (c.verdict === "verified-locally:no-gate" || (awaiting && proven(c))) {
    return { kind: "ready", title: CASE_TITLE, label: "Fix ready for review", emoji: "🟢", accent: STATUS_ACCENTS.ready };
  }
  if (c.verdict === "proven") return { kind: "found", title: CASE_TITLE, label: "Cause found, no fix yet", emoji: "🟡", accent: STATUS_ACCENTS.found };
  return { kind: "other", title: copy.label, label: copy.explanation, emoji: "⚪", accent: STATUS_ACCENTS.other };
}

/** Whether the card tells the story (who did it, how we know, the fix, the checks) or only the status and reasons. */
export const tellsStory = (c: GazetteCase, status: CardStatus = cardStatus(c)) =>
  (status.kind === "approved" || status.kind === "ready" || status.kind === "found") && proven(c);

// ---------------------------------------------------------------- short names and links

const MAX_PARAMS = 40;

interface IdParts {
  path: string;
  stem: string;
  func?: string;
  params?: string;
}

function idParts(id: string): IdParts {
  const [path = id, ...rest] = id.split("::");
  const file = path.split("/").at(-1) ?? path;
  const stem = file.startsWith("test_") && file.length > 5 ? file.slice(5) : file;
  const last = rest.at(-1);
  if (!last) return { path, stem };
  const open = last.indexOf("[");
  return open > 0 && last.endsWith("]") ? { path, stem, func: last.slice(0, open), params: last.slice(open) } : { path, stem, func: last };
}

/**
 * The visible names of tests shown together: the file's basename without `test_` and without the
 * words every shown file shares (the last shared word stays, for context); the function name only
 * when two shown tests share a file; parametrised ids keep their `[…]`, cut to 40 characters.
 */
export function shortNames(ids: readonly string[]): string[] {
  const parts = ids.map(idParts);
  const stems = [...new Set(parts.map((p) => p.stem))];
  let drop = 0;
  if (stems.length > 1) {
    const words = stems.map((stem) => stem.split("_"));
    const shortest = Math.min(...words.map((w) => w.length));
    let common = 0;
    while (common < shortest - 1 && words.every((w) => w[common] === words[0]?.[common])) common++;
    drop = Math.max(0, common - 1);
  }
  return parts.map((p) => {
    const sharesFile = parts.filter((other) => other.stem === p.stem).length > 1;
    let name = p.stem.split("_").slice(drop).join("_");
    if (sharesFile && p.func) name += `::${p.func}`;
    if (p.params) name += clip(p.params, MAX_PARAMS);
    return name;
  });
}

const SHA = /^[0-9a-f]{7,40}$/i;

/** `https://github.com/<owner>/<repo>/blob/<sha>/<path>` for a test of the case, when the repo and commit are known. */
export function testUrl(c: Pick<GazetteCase, "repo" | "commit">, id: string): string | undefined {
  const repo = repoName(c.repo);
  if (!repo || !SHA.test(c.commit)) return undefined;
  const path = idParts(id).path.split("/").filter((s) => s && s !== "." && s !== "..");
  if (!path.length) return undefined;
  return `https://github.com/${repo}/blob/${c.commit}/${path.map(encodeURIComponent).join("/")}`;
}

/** A test name linked to its file, or the name as code when there is no link. */
export function testLink(m: Markup, name: string, url: string | undefined): string {
  return url ? m.link(name, url) : m.code(name);
}

// ---------------------------------------------------------------- who did it

export const FALLBACK_SENTENCES = ["Runs first and leaves something behind.", "Fails only when it runs after the test above."] as const;
const MAX_CULPRITS = 3;
const SEPARATORS = [". ", "; ", " — ", " – ", " - ", ", so ", ", which ", ", and then "];

const asSentence = (text: string) => {
  let t = text.replace(/\s+/g, " ").trim();
  while (t && ".,;:".includes(t.charAt(t.length - 1))) t = t.slice(0, -1);
  if (!t) return "";
  // Capitalise a plain word only; `os.chdir` stays as written.
  if (/^[a-z]+(?:\s|$)/.test(t)) t = `${t.charAt(0).toUpperCase()}${t.slice(1)}`;
  return `${t}.`;
};

/**
 * `leakExplanation` as two sentences: what the culprit leaves behind, and why the victim fails. A fixed
 * split at the first sentence break (". ", "; ", " — ", ", so "…); without a second part the victim gets
 * the fallback sentence, and without an explanation both do.
 */
export function leakSentences(explanation: string | undefined): [string, string] {
  const text = (explanation ?? "").replace(/\s+/g, " ").trim();
  if (!text) return [...FALLBACK_SENTENCES];
  let at = -1;
  let sep = "";
  for (const s of SEPARATORS) {
    const i = text.indexOf(s);
    if (i > 0 && (at < 0 || i < at)) [at, sep] = [i, s];
  }
  const first = asSentence(at > 0 ? text.slice(0, at) : text);
  const second = at > 0 ? asSentence(text.slice(at + sep.length)) : "";
  return [first || FALLBACK_SENTENCES[0], second || FALLBACK_SENTENCES[1]];
}

export interface WhoDidIt {
  culprits: { name: string; url?: string }[];
  /** Culprits beyond the three named. */
  more: number;
  victim: { name: string; url?: string };
  culpritSentence: string;
  victimSentence: string;
}

export function whoDidIt(c: GazetteCase): WhoDidIt | undefined {
  if (!c.victim || !c.culprits.length) return undefined;
  const shown = c.culprits.slice(0, MAX_CULPRITS);
  const names = shortNames([...shown, c.victim]);
  const ref = (id: string, i: number) => {
    const url = testUrl(c, id);
    return { name: names[i] as string, ...(url ? { url } : {}) };
  };
  // A skipped classification (no ANTHROPIC_API_KEY) explains nothing about the leak: the fallback sentences apply.
  const classified = Boolean(c.leak) && !c.leak?.startsWith("skipped");
  const [culpritSentence, victimSentence] = leakSentences(classified ? c.leakExplanation : undefined);
  return {
    culprits: shown.map((id, i) => ref(id, i)),
    more: c.culprits.length - shown.length,
    victim: ref(c.victim, shown.length),
    culpritSentence,
    victimSentence,
  };
}

/** "🔪 **Who did it**\n<names> · <sentence>\n\n🩸 **Who got hurt**\n<name> · <sentence>", escaped for `m`. */
export function whoText(who: WhoDidIt, m: Markup): string {
  const culprits = who.culprits.map((t) => testLink(m, t.name, t.url)).join(" + ") + (who.more > 0 ? ` and ${who.more} more` : "");
  return [
    `🔪 ${m.bold("Who did it")}`,
    `${culprits} · ${m.text(who.culpritSentence)}`,
    "",
    `🩸 ${m.bold("Who got hurt")}`,
    `${testLink(m, who.victim.name, who.victim.url)} · ${m.text(who.victimSentence)}`,
  ].join("\n");
}

// ---------------------------------------------------------------- how we know

export interface ProofRow {
  label: string;
  pass: boolean;
  result: string;
}

/** Up to three rows from the evidence: alone, the minimal culprit→victim pair, and the swapped order. */
export function proofRows(c: GazetteCase): ProofRow[] {
  const rows: ProofRow[] = [];
  const counted = (label: string, result: string | undefined) => {
    const parsed = result === undefined ? undefined : parseResult(result);
    if (!parsed) return;
    rows.push(
      parsed.failures > 0
        ? { label, pass: false, result: `fails ${parsed.failures} of ${parsed.runs}` }
        : { label, pass: true, result: `passes ${parsed.runs} of ${parsed.runs}` },
    );
  };
  const alone = c.evidence.find((r) => r.label === "alone" && r.order.length === 1) ?? c.evidence.find((r) => r.label === "alone");
  counted("Run it alone", alone?.result);
  // The culprit→victim row with the most runs; on a tie, the shorter order.
  const runs = (result: string) => parseResult(result)?.runs ?? 0;
  const pairs = c.evidence.filter((r) => r.label === "culprit→victim" && runs(r.result) > 0);
  const pair = pairs.reduce<(typeof pairs)[number] | undefined>((best, r) => {
    if (!best) return r;
    const [a, b] = [runs(r.result), runs(best.result)];
    return a > b || (a === b && r.order.length < best.order.length) ? r : best;
  }, undefined);
  counted("Run it after the culprit", pair?.result);
  const reverse = c.evidence.find((r) => r.label === "reverse");
  const parsed = reverse ? parseResult(reverse.result) : undefined;
  if (parsed) rows.push({ label: "Swap their order", pass: parsed.failures === 0, result: parsed.failures === 0 ? "passes" : "fails" });
  return rows;
}

const ANSI = { green: "\u001b[32m", red: "\u001b[31m", reset: "\u001b[0m" } as const;

/** The rows with padded labels; `ansi` colours the ✔/✘ results (Discord), plain text keeps only the marks (Slack). */
export function proofTable(rows: readonly ProofRow[], ansi: boolean): string {
  const width = Math.max(0, ...rows.map((r) => r.label.length));
  return rows
    .map((r) => {
      const result = `${r.pass ? "✔" : "✘"} ${r.result}`;
      return `${r.label.padEnd(width)}  ${ansi ? `${r.pass ? ANSI.green : ANSI.red}${result}${ANSI.reset}` : result}`;
    })
    .join("\n");
}

// ---------------------------------------------------------------- the fix

/** The fix's one-line summary, the same for every case (Tirion's own words read badly in a card). */
export const FIX_SUMMARY = "clean up after the test";

/** "1 file changed" and "+12 −3", or undefined without a fix. */
export function fixStat(c: GazetteCase): { files: string; lines: string } | undefined {
  if (!c.fix) return undefined;
  return { files: `${c.fix.files} ${c.fix.files === 1 ? "file" : "files"} changed`, lines: `+${c.fix.additions} −${c.fix.deletions}` };
}

/** The diff excerpt, safe inside a code block: no fence closes early and no mention survives. */
export function safeExcerpt(excerpt: string): string {
  return excerpt.replace(/```/g, "`\u200b`\u200b`").replace(/@/g, "@\u200b").replace(/</g, "<\u200b");
}

// ---------------------------------------------------------------- checks

const CHECK_WORDS: Readonly<Record<string, string>> = {
  integrity: "fix doesn't skip or weaken any test",
  "repro-before": "bug shows up before the fix",
  "repro-after": "gone after it",
  baseline: "no new failures in normal order",
  alone: "failing test passes on its own",
  reverse: "passes in reverse order",
  "full-suite": "full test suite still passes",
};

/** One check in plain words; fresh orders count their orders from the detail ("8/8 fresh orders passed"). */
export function checkWords(check: { name: string; detail: string }): string {
  if (check.name === "fresh-orders") {
    const n = /^\s*(\d+)\s*\//.exec(check.detail)?.[1];
    return n ? `${n} random orders pass` : "random orders pass";
  }
  return Object.hasOwn(CHECK_WORDS, check.name) ? (CHECK_WORDS[check.name] as string) : check.name;
}

export interface ChecksSummary {
  passed: number;
  total: number;
  /** The checks in plain words: all of them when every one passed, else only the failed ones. */
  names: string[];
}

export function checksSummary(c: GazetteCase): ChecksSummary | undefined {
  if (c.checkList?.length) {
    const failed = c.checkList.filter((check) => !check.pass);
    return {
      passed: c.checkList.length - failed.length,
      total: c.checkList.length,
      names: (failed.length ? failed : c.checkList).map(checkWords),
    };
  }
  return c.checks && c.checks.total > 0 ? { passed: c.checks.passed, total: c.checks.total, names: [] } : undefined;
}

/** "✅ **All checks have passed** · 8 successful checks" or "❌ **2 of 8 checks failed**". */
export function checksHeadline(s: ChecksSummary, m: Pick<Markup, "bold">): string {
  if (s.passed === s.total) return `✅ ${m.bold("All checks have passed")} · ${s.total} successful ${s.total === 1 ? "check" : "checks"}`;
  return `❌ ${m.bold(`${s.total - s.passed} of ${s.total} checks failed`)}`;
}

// ---------------------------------------------------------------- footer and header

/** The case's footer: where the fix stands upstream; none for a case without a fix or a pull request. */
export function footerLine(c: GazetteCase): string | undefined {
  if (!c.pr) return c.fix ? "Checked on our machine · not yet sent upstream" : undefined;
  if (c.gate === "OK") return "Approved by SonarQube";
  if (c.gate === "ERROR") return "Rejected by SonarQube";
  return `Pull request #${c.pr.number} is open`;
}

/** "CASE #2 · didix21/mdutils" (the case id when the repo is unknown). */
export function caseHeader(c: GazetteCase, n: number): string {
  return `CASE #${n} · ${repoName(c.repo) ?? (c.repo || c.caseId || "unnamed")}`;
}

/** The reasons of a case as one line. */
export const reasonsLine = (c: GazetteCase) => caseReasons(c).join(" · ");

// ---------------------------------------------------------------- the Evidence reply

/** What the Evidence button answers privately: the card's case with every detail the card leaves out. */
export interface EvidenceReport {
  case: GazetteCase;
  /** The case's number on the night, when the night's Gazette lists it. */
  n?: number;
  /** The public evidence page, only when the night is on the public site. */
  pageUrl?: string;
}

const MAX_EVIDENCE_CULPRITS = 5;
const DETAIL_WIDTH = 80;
/** Evidence rows kept when a reply is over its platform's limit. */
export const MAX_EVIDENCE_ROWS = 6;

/** "Evidence · Case #1 · cookiecutter/cookiecutter". */
export function evidenceTitle(c: GazetteCase, n?: number): string {
  return `Evidence${n ? ` · Case #${n}` : ""} · ${repoName(c.repo) ?? (c.repo || c.caseId || "unnamed")}`;
}

/** A full node id, split into its file (which links to GitHub) and the rest (`::Class::test[…]`). */
export interface NodeId {
  id: string;
  path: string;
  rest: string;
  url?: string;
}

function nodeId(c: GazetteCase, id: string): NodeId {
  const at = id.indexOf("::");
  const url = testUrl(c, id);
  return { id, path: at >= 0 ? id.slice(0, at) : id, rest: at >= 0 ? id.slice(at) : "", ...(url ? { url } : {}) };
}

/** The culprits' full node ids (at most five, then how many more) and the victim's. */
export function evidenceTests(c: GazetteCase): { culprits: NodeId[]; more: number; victim?: NodeId } {
  const shown = c.culprits.slice(0, MAX_EVIDENCE_CULPRITS);
  return {
    culprits: shown.map((id) => nodeId(c, id)),
    more: c.culprits.length - shown.length,
    ...(c.victim ? { victim: nodeId(c, c.victim) } : {}),
  };
}

function runLabel(c: GazetteCase, row: GazetteCase["evidence"][number]): string {
  if (row.label === "alone") return "Run it alone";
  if (row.label === "reverse") return "Swap their order";
  if (row.label === "pair") return "Only the two of them";
  const at = c.victim ? row.order.indexOf(c.victim) : -1;
  const before = at >= 0 ? at : Math.max(0, row.order.length - 1);
  return `Run it after the culprit (${before} ${before === 1 ? "test" : "tests"} before it)`;
}

/**
 * Every evidence row as "<plain label>  ✔ passed 5 of 5" (✘ when the failing test failed), labels
 * padded; never the order itself. Past `max` rows, the rest are counted.
 */
export function runLines(c: GazetteCase, max = Number.POSITIVE_INFINITY): string[] {
  const rows = c.evidence.slice(0, max).map((row) => {
    const parsed = parseResult(row.result);
    const result = !parsed
      ? "? no readable result"
      : parsed.failures > 0
        ? `✘ failed ${parsed.failures} of ${parsed.runs}`
        : `✔ passed ${parsed.runs} of ${parsed.runs}`;
    return [runLabel(c, row), result] as const;
  });
  const width = Math.max(0, ...rows.map(([label]) => label.length));
  const lines = rows.map(([label, result]) => `${label.padEnd(width)}  ${result}`);
  const rest = c.evidence.length - rows.length;
  if (rest > 0) lines.push(`and ${rest} more ${rest === 1 ? "run" : "runs"}`);
  return lines;
}

/** One line per check of the fix: ✔/✘, the plain words and (with `details`) the detail cut to 80 characters. */
export function checkLines(c: GazetteCase, details: boolean): string[] {
  return (c.checkList ?? []).map((check) => {
    const detail = details ? clip(check.detail.replace(/\s+/g, " ").trim(), DETAIL_WIDTH) : "";
    return `${check.pass ? "✔" : "✘"} ${checkWords(check)}${detail ? ` · ${detail}` : ""}`;
  });
}

/** How much detail a reply keeps: check details go first, then evidence rows beyond six. */
export const EVIDENCE_LEVELS = [
  { details: true, rows: Number.POSITIVE_INFINITY },
  { details: false, rows: Number.POSITIVE_INFINITY },
  { details: false, rows: MAX_EVIDENCE_ROWS },
] as const;

export const PRIVATE_PAGE = "The full evidence page is in the night's report folder.";

/**
 * The last resort for a reply still over `max`: whole lines are dropped from the end (an open code
 * block is closed) and the last line, the evidence page, is kept.
 */
export function fitReply(text: string, max: number): string {
  const size = (s: string) => Array.from(s).length;
  if (size(text) <= max) return text;
  const lines = text.split("\n");
  const page = lines.pop() ?? "";
  while (lines.length) {
    lines.pop();
    const open = lines.filter((line) => line === "```").length % 2 === 1;
    const fitted = [...lines, "…", ...(open ? ["```"] : []), "", page].join("\n");
    if (size(fitted) <= max) return fitted;
  }
  return clip(page, max);
}

// ---------------------------------------------------------------- front page

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Sunday, 20 December 2026" (from the night, never today's date). */
export function frontDate(night: string): string | undefined {
  const date = nightDate(night);
  if (!date) return undefined;
  const [y, m, d] = night.split("-").map(Number) as [number, number, number];
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${date.long}`;
}

/** Words the front page never uses (insider terms); prose with any of them is not used. */
const INSIDER = /culprit|victim|judge|fresh order|sonarqube|order-dependent|→|::|\bOD\b/i;

/** Whether the model's prose follows the plain-word rules. */
export const plainWords = (text: string) => !INSIDER.test(text);

/**
 * The front page's headline and sentence, escaped for `m`: the accepted prose when it is in plain
 * words, otherwise built from the counts ("1 flaky test solved overnight").
 */
export function frontLead(facts: GazetteFacts, prose: GazetteProse | undefined, m: Markup): { headline: string; sentence: string } {
  const accepted = acceptedProse(facts, prose);
  if (accepted && plainWords(accepted.headline) && plainWords(accepted.intro)) return { headline: m.text(accepted.headline), sentence: m.text(accepted.intro) };
  const { experiments: n, proven: k } = facts.counts;
  const headline = k === 0 ? "No flaky tests found tonight" : `${k} flaky ${k === 1 ? "test" : "tests"} solved overnight`;
  const ran = m.bold(`${n} ${n === 1 ? "time" : "times"} in different orders`);
  const caught =
    k === 0 ? "found no test breaking another" : `caught ${m.bold(`${k} ${k === 1 ? "test that was" : "tests that were"} breaking other tests`)}`;
  return { headline: m.text(headline), sentence: `While you slept, Mafia CI ran your tests ${ran} and ${caught}.` };
}

/** The tally's items: causes found and fixes ready (each left out at zero), then the AI cost. */
export function tallyItems(facts: GazetteFacts): { counts: string[]; cost: string } {
  const k = facts.counts.proven;
  const f = facts.counts.repaired + facts.counts.verifiedLocally;
  const counts = [...(k ? [`${k} ${k === 1 ? "cause" : "causes"} found`] : []), ...(f ? [`${f} ${f === 1 ? "fix" : "fixes"} ready`] : [])];
  return { counts, cost: `$${facts.counts.costUsd.toFixed(2)} AI cost` };
}

/** The tally line; `ansi` paints the ✔ marks green. */
export function tallyLine(facts: GazetteFacts, ansi: boolean): string {
  const { counts, cost } = tallyItems(facts);
  const mark = ansi ? `${ANSI.green}✔${ANSI.reset}` : "✔";
  return [...counts.map((item) => `${mark} ${item}`), cost].join("   ");
}
