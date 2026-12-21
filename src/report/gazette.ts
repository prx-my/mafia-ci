import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agent, createOmega, type JsonObject } from "@future-agi/omega-core";
import { RUN_SPEND_BUDGET, SKIPPED_NO_KEY, clip, costMeter, resolveProvider, type ModelDeps } from "../agents/crew.js";
import type { EvidenceRow } from "../detective/investigate.js";
import type { GateStatus } from "../judge/sonar.js";
import { ExperimentStore } from "../store/experiments.js";
import { readRecords } from "../store/records.js";
import { NightBudget } from "../workflow/budget.js";
import { readRunsLog, type CaseRecord, type NightPaths } from "../workflow/night.js";
import { caseRecordPath, type AloneChecks } from "../workflow/steps.js";
import {
  EXPLAINER_SENTENCES,
  aloneChecksSentence,
  leakCopy,
  offlineLead,
  oneLine,
  rowSentence,
  shortReason,
  shortTestName,
  verdictCopy,
  verdictHeading,
  type Lead,
} from "./copy.js";
import { refreshCasePages } from "./evidence-page.js";
import { caseFileNames, copyNightAssets, renderGazettePage } from "./gazette-page.js";
import { nightLog, readRunTimes, repeatsByCase, type LogLine, type RunTimes } from "./night-log.js";
import type { NightScore, ScoreTotals } from "./score.js";

/** Everything recorded about one night, as `loadNight` reads it from disk. */
export interface NightData {
  night: string;
  /** The lines of `runs/<night>.jsonl`. */
  log: Record<string, unknown>[];
  /** The case records of the cases in the log (a record whose case did not finish this night is ignored). */
  cases: CaseRecord[];
  /** Experiments run (not served) this night. */
  experiments: number;
  /** Executions of an already recorded experiment key; must be 0. */
  repeated: number;
  /** The night's recorded model and Tirion spend. */
  spendUsd: number;
  /** The benchmark score totals, once `npm run score` wrote `runs/<night>/score.json`. */
  score?: ScoreTotals;
  /** The known failing tests the scored night missed (from score.json). */
  missed?: MissedTest[];
  /** The night's case runs from the workflow run store (times only), for each case's night log. */
  runs?: RunTimes[];
  /** Repeated experiments by `repo@commit` (`repeatKey`). */
  repeats?: Record<string, number>;
}

/** A known failing test the scored night did not find. */
export interface MissedTest {
  caseId: string;
  victim: string;
}

export interface GazetteCounts {
  experiments: number;
  cases: number;
  /** Cases with a proven culprit→victim pair. */
  proven: number;
  repaired: number;
  verifiedLocally: number;
  rejected: number;
  inconclusive: number;
  brittle: number;
  skippedInstalls: number;
  /** Cases whose run failed or never reached a verdict. */
  unfinished: number;
  crashRecoveries: number;
  repeated: number;
  costUsd: number;
}

export interface GazetteCase {
  caseId: string;
  repo: string;
  commit: string;
  verdict: string;
  victim?: string;
  culprits: string[];
  accomplices: string[];
  leak?: string;
  leakExplanation?: string;
  evidence: EvidenceRow[];
  /** Repair attempts made (0 when none). */
  attempts: number;
  /** Verification checks of the last judged attempt. */
  checks?: { passed: number; total: number };
  /** Every check of the last judged attempt, in order. */
  checkList?: { name: string; pass: boolean; detail: string }[];
  /** The last succeeded repair attempt's patch: its size and an excerpt of its biggest hunk. */
  fix?: GazetteFix;
  pr?: { number: number; url: string };
  gate?: GateStatus;
  /** Why the case was rejected or failed. */
  reasons: string[];
  /** Tests that failed in every discovery order and what running them alone showed, when there were any. */
  aloneChecks?: AloneChecks;
  /** Why the project couldn't be installed or its tests couldn't start, in a few words. */
  why?: string;
  /** The night's log of the case: one timed line per step that ran (see night-log.ts). */
  log?: LogLine[];
}

export interface GazetteFix {
  files: number;
  additions: number;
  deletions: number;
  /**
   * At most 8 whole lines (never cut) of the hunk with the most added lines that changes more than
   * imports: the window there with the most added lines (see `excerptWindow`).
   */
  excerpt: string;
}

export interface GazetteFacts {
  night: string;
  counts: GazetteCounts;
  cases: GazetteCase[];
  needsAttention: AttentionItem[];
  /** The benchmark score totals, if the night was scored. */
  score?: ScoreTotals;
  /** The known failing tests the scored night missed. */
  missed?: MissedTest[];
}

/** A case a person should look at; `pr` is set when the case waits on its open pull request. */
export interface AttentionItem {
  caseId: string;
  reason: string;
  pr?: { number: number; url: string };
}

/** The reason a repaired case with an open, unmerged pull request needs a human. */
export const AWAITING_REVIEW = "approve or reject the fix";

/** Cases whose pull request a morning review already merged or closed (a successful approve or reject). */
export function reviewedCases(log: readonly Record<string, unknown>[]): Set<string> {
  const reviewed = new Set<string>();
  for (const line of log) {
    const caseId = str(line.caseId);
    if (line.event === "review" && line.ok === true && (line.action === "approve" || line.action === "reject") && caseId) reviewed.add(caseId);
  }
  return reviewed;
}

/** Whether a case waits on a human: a repaired case whose pull request no review has merged or closed yet. */
export function awaitsReview(c: Pick<GazetteCase, "caseId" | "verdict" | "pr">, reviewed: ReadonlySet<string> = new Set()): boolean {
  return c.verdict === "repaired" && Boolean(c.pr) && !reviewed.has(c.caseId);
}

/** The model's words around the facts; it may not add or change a number. */
export interface GazetteProse {
  headline: string;
  intro: string;
  signoff: string;
  /** The newspaper's words for each case: its headline, deck, story and what the fix changed. */
  cases?: CaseProse[];
}

/** One case's words in the web Gazette (A1's lead story and the case page). */
export interface CaseProse {
  caseId: string;
  headline: string;
  deck: string;
  /** 2–4 short paragraphs. */
  story: string[];
  /** What the fix changed, in plain words. */
  fix?: string;
}

const cents = (usd: number) => Math.round(usd * 100) / 100;
const str = (value: unknown) => (typeof value === "string" ? value : undefined);

/** Case ids in the order the log first names them. */
function caseIdsOf(log: readonly Record<string, unknown>[]): string[] {
  const ids: string[] = [];
  for (const line of log) {
    if (line.event === "review") continue;
    const id = str(line.caseId);
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

const EXCERPT_LINES = 8;

const IMPORT_LINE = /^(?:import\s|from\s+\S+\s+import\s)/;
const isChanged = (line: string) => line.startsWith("+") || line.startsWith("-");
/** A changed line that only adds or removes an import (a blank changed line counts as one). */
const isImport = (line: string) => {
  const code = line.slice(1).trim();
  return !code || IMPORT_LINE.test(code);
};

const isAdded = (line: string) => line.startsWith("+");

/**
 * The excerpt the case page's clipping and the chat cards both show: of the hunks that change more
 * than imports, the one with the most added lines (the first on a tie); in it, the window of at most
 * 8 lines that starts at a changed line and holds the most added lines (the first on a tie), its
 * trailing context dropped. Lines are kept whole.
 */
export function excerptWindow(hunks: readonly (readonly string[])[]): string[] {
  let best: readonly string[] | undefined;
  let most = 0;
  for (const h of hunks) {
    const changed = h.filter(isChanged);
    const added = h.filter(isAdded).length;
    if (changed.length && !changed.every(isImport) && (!best || added > most)) [best, most] = [h, added];
  }
  if (!best) return [];
  let window: string[] = [];
  let score = -1;
  for (const [start, line] of best.entries()) {
    if (!isChanged(line)) continue;
    const lines = best.slice(start, start + EXCERPT_LINES);
    while (lines.length && !isChanged(lines.at(-1) as string)) lines.pop();
    const added = lines.filter(isAdded).length;
    if (added > score) [window, score] = [lines, added];
  }
  return window;
}

/** A unified diff's size and its excerpt (`excerptWindow`). */
export function patchFix(diff: string): GazetteFix {
  const lines = diff.split("\n").map((line) => line.replace(/\r$/, ""));
  let files = 0;
  let additions = 0;
  let deletions = 0;
  const hunks: string[][] = [];
  let hunk: string[] | undefined;
  for (const [i, line] of lines.entries()) {
    if (line.startsWith("diff --git ")) {
      files++;
      hunk = undefined;
    } else if (line.startsWith("--- ") && lines[i + 1]?.startsWith("+++ ")) {
      hunk = undefined;
    } else if (line.startsWith("@@")) {
      hunk = [];
      hunks.push(hunk);
    } else if (hunk) {
      if (line.startsWith("+")) additions++;
      else if (line.startsWith("-")) deletions++;
      if (!line.startsWith("\\")) hunk.push(line);
    }
  }
  if (!files) files = lines.filter((line) => line.startsWith("+++ ")).length || (hunks.length ? 1 : 0);
  return { files, additions, deletions, excerpt: excerptWindow(hunks).join("\n") };
}

/** The last succeeded repair attempt's fix, or undefined when there is none or its patch file is gone. */
function fixOf(record: CaseRecord): GazetteFix | undefined {
  if (record.repair?.status !== "attempted") return undefined;
  const attempts = record.repair.attempts;
  for (let i = attempts.length - 1; i >= 0; i--) {
    const attempt = attempts[i];
    if (attempt?.outcome !== "succeeded" || !attempt.patchPath) continue;
    if (!existsSync(attempt.patchPath)) return undefined;
    try {
      return patchFix(readFileSync(attempt.patchPath, "utf8"));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** One case's Gazette summary from its record. */
export function caseFromRecord(record: CaseRecord): GazetteCase {
  const last = record.judgement?.attempts.at(-1);
  const fix = fixOf(record);
  const withPr = [...(record.judgement?.attempts ?? [])].reverse().find((attempt) => attempt.pr);
  const attempts = record.repair?.status === "attempted" ? record.repair.attempts.length : 0;
  return {
    caseId: record.caseId,
    repo: record.repo,
    commit: record.commit,
    verdict: record.verdict,
    ...(record.victim ? { victim: record.victim } : {}),
    culprits: record.culprits,
    accomplices: record.accomplices,
    ...(record.leak ? { leak: record.leak.leak, leakExplanation: record.leak.explanation } : {}),
    evidence: record.evidence,
    attempts,
    ...(last && last.checks.length ? { checks: { passed: last.checks.filter((c) => c.pass).length, total: last.checks.length } } : {}),
    ...(last && last.checks.length ? { checkList: last.checks.map((c) => ({ name: c.name, pass: c.pass, detail: c.detail })) } : {}),
    ...(fix ? { fix } : {}),
    ...(withPr?.pr ? { pr: { number: withPr.pr.number, url: withPr.pr.url } } : {}),
    ...(withPr?.gate ? { gate: withPr.gate } : {}),
    reasons: record.verdict.startsWith("repair-rejected") ? (last?.reasons ?? []) : [],
    ...(isSetup(record.verdict) && shortReason(record.reason) ? { why: shortReason(record.reason) } : {}),
    ...(record.aloneChecks?.alwaysFailing ? { aloneChecks: record.aloneChecks } : {}),
  };
}

/** A verdict of a project that couldn't be installed or whose tests couldn't start. */
const isSetup = (verdict: string) => verdict.startsWith("skipped: won't install") || verdict.startsWith("skipped: won't collect");

/** A case the log names that did not finish this night: its last status and error. */
function unfinishedCase(caseId: string, log: readonly Record<string, unknown>[]): GazetteCase {
  const lines = log.filter((line) => line.caseId === caseId);
  const failed = [...lines].reverse().find((line) => line.event === "case-error" || (line.event === "finished" && line.status !== "succeeded"));
  const started = lines.find((line) => typeof line.repo === "string");
  return {
    caseId,
    repo: str(started?.repo) ?? "",
    commit: str(started?.commit) ?? "",
    verdict: failed ? "failed" : "open",
    culprits: [],
    accomplices: [],
    evidence: [],
    attempts: 0,
    reasons: failed ? [str(failed.error) ?? `run ${str(failed.status) ?? "failed"}`] : ["the run did not reach a verdict"],
  };
}

/** A case's rank in the paper, strongest first: repaired, fix ready, proven pair, then the rest. */
function strength(c: GazetteCase): number {
  if (c.verdict === "repaired") return 0;
  if (c.verdict === "verified-locally:no-gate") return 1;
  if (c.victim && c.culprits.length > 0) return 2;
  return 3;
}

/**
 * The Gazette's facts for one night: pure counts and case summaries, taken only from the
 * recorded log, case records, experiment and spend ledgers. Nothing here is written by a model.
 */
export function buildGazette(night: NightData): GazetteFacts {
  const finished = new Set(night.log.filter((line) => line.event === "case").map((line) => str(line.caseId)));
  const records = new Map(night.cases.map((record) => [record.caseId, record]));
  const cases = caseIdsOf(night.log).map((caseId) => {
    const record = records.get(caseId);
    const c = record && finished.has(caseId) ? caseFromRecord(record) : unfinishedCase(caseId, night.log);
    const log = nightLog(c, night.log, night.runs ?? [], night.repeats);
    return log.length ? { ...c, log } : c;
  });
  cases.sort((a, b) => strength(a) - strength(b));
  const count = (test: (c: GazetteCase) => boolean) => cases.filter(test).length;
  const counts: GazetteCounts = {
    experiments: night.experiments,
    cases: cases.length,
    proven: count((c) => Boolean(c.victim) && c.culprits.length > 0),
    repaired: count((c) => c.verdict === "repaired"),
    verifiedLocally: count((c) => c.verdict === "verified-locally:no-gate"),
    rejected: count((c) => c.verdict.startsWith("repair-rejected")),
    inconclusive: count((c) => c.verdict.startsWith("inconclusive")),
    brittle: count((c) => c.verdict === "brittle"),
    skippedInstalls: count((c) => c.verdict.startsWith("skipped: won't install")),
    unfinished: count((c) => c.verdict === "failed" || c.verdict === "open"),
    crashRecoveries: night.log.filter((line) => line.event === "resumed").length,
    repeated: night.repeated,
    costUsd: cents(night.spendUsd),
  };
  const reviewed = reviewedCases(night.log);
  const needsAttention = cases.flatMap((c): AttentionItem[] => {
    if (c.verdict.startsWith("repair-rejected") || c.verdict === "failed" || c.verdict === "open") return [{ caseId: c.caseId, reason: c.reasons[0] ?? c.verdict }];
    return awaitsReview(c, reviewed) && c.pr ? [{ caseId: c.caseId, reason: AWAITING_REVIEW, pr: { number: c.pr.number, url: c.pr.url } }] : [];
  });
  return {
    night: night.night,
    counts,
    cases,
    needsAttention,
    ...(night.score ? { score: night.score, ...(night.missed ? { missed: night.missed } : {}) } : {}),
  };
}

/** Every number in `text`: integers and decimals, as written. */
export function numbersIn(text: string): string[] {
  return text.match(/\d+(?:\.\d+)?/g) ?? [];
}

/** The numbers of `text` that the facts do not contain (compared by value; each listed once). */
export function unknownNumbers(text: string, facts: GazetteFacts | GazetteCase): string[] {
  // The night's log holds clock times, not facts the prose may quote.
  const known = new Set(numbersIn(JSON.stringify(facts, (key, value: unknown) => (key === "log" ? undefined : value))).map(Number));
  return [...new Set(numbersIn(text).filter((n) => !known.has(Number(n))))];
}

/** Words the case prose may not use (insider terms); the chat cards' plain-words rule. */
const INSIDER_WORDS = /culprit|victim|judge|fresh order|sonarqube|order-dependent|→|::|\bOD\b/i;

const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= max;

/**
 * Why one case's prose may not be used, or undefined when it may: it must have the expected shape,
 * use only numbers found in that case's facts, and no insider word.
 */
export function checkCaseProse(prose: CaseProse, c: GazetteCase): string | undefined {
  const story = Array.isArray(prose.story) ? prose.story : [];
  const shaped =
    isText(prose.headline, 120) &&
    isText(prose.deck, 240) &&
    story.length >= 2 &&
    story.length <= 4 &&
    story.every((p) => isText(p, 600)) &&
    (prose.fix === undefined || isText(prose.fix, 300));
  if (!shaped) return "the case prose is not a headline, a deck and 2 to 4 paragraphs";
  const text = [prose.headline, prose.deck, ...story, prose.fix ?? ""].join("\n");
  const unknown = unknownNumbers(text, c);
  if (unknown.length) return `the case prose has numbers that are not in the case: ${unknown.join(", ")}`;
  if (INSIDER_WORDS.test(text)) return "the case prose uses an insider word";
  return undefined;
}

/** The case's prose when the model wrote some for it and it passes `checkCaseProse`, else undefined. */
export function caseProseOf(prose: GazetteProse | undefined, c: GazetteCase): CaseProse | undefined {
  if (!prose || !Array.isArray(prose.cases) || !c.caseId) return undefined;
  const found = prose.cases.find((p) => p && typeof p === "object" && p.caseId === c.caseId);
  return found && !checkCaseProse(found, c) ? found : undefined;
}

/** Why the prose may not be used (it adds or changes a number), or undefined when it may. */
export function checkProse(prose: GazetteProse, facts: GazetteFacts): string | undefined {
  const unknown = unknownNumbers(`${prose.headline}\n${prose.intro}\n${prose.signoff}`, facts);
  return unknown.length ? `the prose has numbers that are not in the facts: ${unknown.join(", ")}` : undefined;
}

const code = (text: string) => `\`${text.replace(/`/g, "'")}\``;
const escapeMarkup = (text: string) => text.replace(/&/g, "&amp;amp;").replace(/</g, "&amp;lt;").replace(/>/g, "&gt;");
const money = (usd: number) => `$${usd.toFixed(2)}`;

/** The benchmark score's one-line summary (every number is in `totals`). */
export function scoreLine(totals: ScoreTotals): string {
  return (
    `Score against known answers: found ${totals.found} of ${totals.victims} known failing tests; missed: ${totals.missed}; ` +
    `blamed the wrong test: ${totals.wrongCulprit}; false alarms: ${totals.falsePositive}; outside what Mafia CI checks: ${totals.outOfScope}`
  );
}

/** One line per count, in the order the Gazette prints them, then the score line if the night was scored. */
export function totalsLines(counts: GazetteCounts, score?: ScoreTotals): string[] {
  return [
    `Test runs: ${counts.experiments} (repeated after a restart: ${counts.repeated})`,
    `Projects checked: ${counts.cases}; causes proven: ${counts.proven}`,
    `Fixed and approved by SonarQube: ${counts.repaired}; fixed, awaiting review: ${counts.verifiedLocally}`,
    `Fixes rejected: ${counts.rejected}; not proven: ${counts.inconclusive}; tests that fail on their own: ${counts.brittle}`,
    `Projects that couldn't be installed: ${counts.skippedInstalls}; runs that stopped early: ${counts.unfinished}`,
    `Restarts after a crash: ${counts.crashRecoveries}; spent on AI: ${money(counts.costUsd)}`,
    ...(score ? [scoreLine(score)] : []),
  ];
}

/** "Needs a human · 5 cases": the heading of the list of cases a person should look at. */
export function needsHuman(n: number): string {
  return `Needs a human · ${n} ${n === 1 ? "case" : "cases"}`;
}

/** The SonarQube review of a PR, in words. */
export function reviewWords(gate: string | undefined): string {
  return gate === "OK" ? "passed" : gate === "ERROR" ? "failed" : gate === "NONE" ? "no result" : "status unknown";
}

/** Accomplices shown by name before the rest are counted. */
const MAX_ACCOMPLICES = 3;

/** Every test id a case names, so short names can be widened against all of them. */
export function caseTestIds(c: GazetteCase): string[] {
  return [...(c.victim ? [c.victim] : []), ...c.culprits, ...c.accomplices, ...c.evidence.flatMap((row) => row.order)];
}

/** The case's one-line reasons: the first meaningful line of each, never a traceback. */
export function caseReasons(c: GazetteCase): string[] {
  const fallback = verdictCopy(c.verdict).label;
  return c.reasons.map((reason) => shortReason(reason, fallback)).filter(Boolean);
}

/** The lines describing one case (Markdown), shared by the Gazette and the bots. Each is a single line. */
export function caseLines(c: GazetteCase): string[] {
  const lines: string[] = c.repo ? [`Project: ${c.repo}${c.commit ? `, commit ${c.commit}` : ""}`] : [];
  const proven = Boolean(c.victim) && c.culprits.length > 0;
  if (c.aloneChecks?.alwaysFailing) lines.push(`Discovery: ${aloneChecksSentence(c.aloneChecks)}`);
  if (c.victim) lines.push(`Failing test: ${code(c.victim)}`);
  if (proven) lines.push(`${c.culprits.length === 1 ? "Test that breaks it" : "Tests that break it"}: ${c.culprits.map(code).join(", ")}`);
  if (c.accomplices.length) {
    const names = shortTestName(c.accomplices, caseTestIds(c));
    const more = names.length - MAX_ACCOMPLICES;
    const rest = more > 0 ? ` and ${more} other ${more === 1 ? "test" : "tests"}` : "";
    lines.push(`Other tests that also break it: ${names.slice(0, MAX_ACCOMPLICES).map(code).join(", ")}${rest}`);
  }
  const leak = leakCopy(c.leak, c.leakExplanation);
  if (leak) lines.push(leak);
  if (c.attempts) lines.push(`Fix attempts: ${c.attempts}`);
  if (c.checks) lines.push(`Checks passed on the last fix attempt: ${c.checks.passed} of ${c.checks.total}`);
  if (c.pr) lines.push(`Pull request: #${c.pr.number} ${c.pr.url}`);
  if (c.pr) lines.push(`SonarQube review: ${reviewWords(c.gate)}`);
  for (const reason of caseReasons(c)) lines.push(`Why: ${reason}`);
  return lines;
}

/**
 * The evidence rows as plain sentences about the failing test ("test_x passed 5 out of 5 times on its
 * own."); long orders are counted, and the full order stays in gazette.json.
 */
export function evidenceTable(
  rows: readonly EvidenceRow[],
  among: readonly string[] = rows.flatMap((row) => row.order),
  victim?: string,
): string[] {
  return rows.map((row) => rowSentence(row, among, victim));
}

/** The prose, if it still passes the number check against these facts. */
export function acceptedProse(facts: GazetteFacts, prose?: GazetteProse): GazetteProse | undefined {
  return prose && !checkProse(prose, facts) ? prose : undefined;
}

/** The headline and intro: accepted prose when there is some, otherwise the offline lead. */
export function leadOf(facts: GazetteFacts, prose?: GazetteProse): Lead {
  const accepted = acceptedProse(facts, prose);
  return accepted
    ? { headline: accepted.headline, intro: accepted.intro }
    : offlineLead(facts.counts, facts.cases?.map((c) => c.verdict));
}

/** One line per attention item: the case, its short reason and, when it waits on one, its pull request. */
export function attentionLines(facts: GazetteFacts): AttentionItem[] {
  const verdicts = new Map(facts.cases.map((c) => [c.caseId, c.verdict]));
  return facts.needsAttention.map((item) => ({
    caseId: item.caseId,
    reason: shortReason(item.reason, verdictCopy(verdicts.get(item.caseId)).label),
    ...(item.pr ? { pr: item.pr } : {}),
  }));
}

/** The Gazette as Markdown: the prose (if any) around the facts, which are printed unchanged. */
export function renderGazette(facts: GazetteFacts, prose?: GazetteProse): string {
  const lead = leadOf(facts, prose);
  const out: string[] = [`# The Night Shift Gazette: ${facts.night}`, "", ...EXPLAINER_SENTENCES.map((sentence) => `_${sentence}_`), "", `**${oneLine(lead.headline)}**`, "", oneLine(lead.intro), ""];
  out.push("## Night totals", "", ...totalsLines(facts.counts, facts.score).map((line) => `- ${line}`), "");
  if (facts.needsAttention.length) {
    const n = facts.needsAttention.length;
    out.push(`## ${needsHuman(n)}`, "");
    for (const item of attentionLines(facts)) {
      const pr = item.pr ? ` [Pull request #${item.pr.number}](${item.pr.url})` : "";
      out.push(`- **${item.caseId}**: ${item.reason}${pr}`);
    }
    out.push("");
  }
  out.push("## Every case", "");
  for (const c of facts.cases) {
    const lines = caseLines(c);
    out.push(`### ${c.caseId}: ${verdictHeading(c.verdict)}`, "", verdictCopy(c.verdict).explanation);
    if (lines.length) out.push("", ...lines.map((line) => `- ${line}`));
    if (c.evidence.length) out.push("", "What we ran:", "", ...evidenceTable(c.evidence, caseTestIds(c), c.victim).map((line) => `- ${line}`));
    out.push("", `<details><summary>Technical details</summary>Raw verdict: <code>${escapeMarkup(c.verdict || "missing")}</code></details>`, "");
  }
  const accepted = acceptedProse(facts, prose);
  if (accepted) out.push(accepted.signoff, "");
  return out.join("\n");
}

const PROSE_SCHEMA: JsonObject = {
  type: "object",
  properties: {
    headline: { type: "string", minLength: 1, maxLength: 120 },
    intro: { type: "string", minLength: 1, maxLength: 600 },
    signoff: { type: "string", minLength: 1, maxLength: 200 },
    cases: {
      type: "array",
      items: {
        type: "object",
        properties: {
          caseId: { type: "string", minLength: 1 },
          headline: { type: "string", minLength: 1, maxLength: 120 },
          deck: { type: "string", minLength: 1, maxLength: 240 },
          story: { type: "array", minItems: 2, maxItems: 4, items: { type: "string", minLength: 1, maxLength: 600 } },
          fix: { type: "string", minLength: 1, maxLength: 300 },
        },
        required: ["caseId", "headline", "deck", "story"],
        additionalProperties: false,
      },
    },
  },
  required: ["headline", "intro", "signoff"],
  additionalProperties: false,
};

export const GAZETTE_ID = "gazette";

const GAZETTE_INSTRUCTIONS = [
  "You write the Night Shift Gazette of Mafia CI, a morning report on order-dependent test cases.",
  "You only write words around facts that are printed separately. Never state a number that is not in",
  "the facts, never change one, and never claim a repair, a proof or a merge the facts do not show.",
  "Be honest about misses, rejections and failures. Keep the noir tone light.",
  "",
  "For each case with a proven pair (a victim and culprits), also write one entry in `cases` for the web",
  "newspaper: a headline, an italic deck of one or two sentences, a story of 2 to 4 short paragraphs, and",
  "`fix`, one sentence on what the fix changed when the case has one. Write like a city newspaper: short",
  "declarative sentences in the past tense, plain words a reader outside software understands. Call the",
  "tests by what they do, never by their full ids. Never use the words culprit, victim, judge, fresh order,",
  "SonarQube or order-dependent. Name Tirion as the one who wrote the fix. Use only numbers from that",
  "case's own facts (no dates, no costs).",
].join("\n");

/**
 * The night's one model call: a headline, an intro and a sign-off around the facts. Without a key
 * no model is called. Prose that adds or changes a number is dropped (the facts still print).
 */
export async function writeProse(
  facts: GazetteFacts,
  deps: ModelDeps = {},
): Promise<{ prose?: GazetteProse; costUsd: number; note?: string }> {
  const provider = resolveProvider(deps);
  if (!provider) return { costUsd: 0, note: SKIPPED_NO_KEY };
  const app = createOmega({
    providers: [provider],
    agents: [agent({ id: GAZETTE_ID, name: "Gazette", instructions: GAZETTE_INSTRUCTIONS, model: provider.id, tools: [] })],
    askAgents: false,
    spendBudget: RUN_SPEND_BUDGET,
  });
  const prompt = [
    "Write the headline, intro and sign-off for these facts, and the newspaper words for each case with a proven pair.",
    "",
    "```json",
    clip(JSON.stringify(facts, null, 2)),
    "```",
  ].join("\n");
  const meter = costMeter();
  try {
    const { value } = await app.runJson<GazetteProse>(GAZETTE_ID, prompt, {
      output: PROSE_SCHEMA,
      maxHandoffs: 0,
      onModelResponse: meter.onModelResponse,
    });
    // Case prose that fails its checks is dropped for that case only.
    const byId = new Map(facts.cases.map((c) => [c.caseId, c]));
    const cases = (Array.isArray(value.cases) ? value.cases : []).filter((p) => {
      const c = p && byId.get(p.caseId);
      return Boolean(c) && !checkCaseProse(p, c as GazetteCase);
    });
    const prose: GazetteProse = { headline: value.headline, intro: value.intro, signoff: value.signoff, ...(cases.length ? { cases } : {}) };
    const refused = checkProse(prose, facts);
    return refused ? { costUsd: meter.usd, note: refused } : { prose, costUsd: meter.usd };
  } catch (error) {
    return { costUsd: meter.usd, note: `model run failed: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** Experiments started this night (per `inflight.jsonl`) that have a recorded result. */
function experimentsRun(stateDir: string, store: ExperimentStore, from: string, to: string): number {
  const keys = new Set<string>();
  for (const line of readRecords(join(stateDir, "inflight.jsonl")) as { key: string; at: string }[]) {
    if (line.at >= from && line.at <= to && store.get(line.key)) keys.add(line.key);
  }
  return keys.size;
}

/** Reads one night from `runs/<night>.jsonl` and the state directory. */
export function loadNight(paths: NightPaths, night: string): NightData {
  const log = readRunsLog(paths.runsDir, night);
  const cases: CaseRecord[] = [];
  for (const caseId of caseIdsOf(log)) {
    const file = caseRecordPath(paths.stateDir, caseId);
    if (existsSync(file)) cases.push(JSON.parse(readFileSync(file, "utf8")) as CaseRecord);
  }
  const store = new ExperimentStore(join(paths.stateDir, "experiments.jsonl"));
  const stamps = log.map((line) => str(line.at)).filter((at): at is string => Boolean(at));
  const experiments = stamps.length ? experimentsRun(paths.stateDir, store, stamps[0] as string, stamps.at(-1) as string) : 0;
  const runIds = new Set(log.flatMap((line) => [line.runId, line.resumed_from]).filter((id): id is string => typeof id === "string"));
  const runs = readRunTimes(paths.stateDir, runIds);
  return {
    night,
    log,
    cases,
    experiments,
    repeated: store.counters().repeated,
    spendUsd: new NightBudget(join(paths.stateDir, "spend.jsonl"), night).spent(),
    ...readScoreTotals(paths.runsDir, night),
    ...(runs.length ? { runs } : {}),
    repeats: repeatsByCase(join(paths.stateDir, "experiments.jsonl")),
  };
}

/** Where `npm run score` writes the night's score. */
export function scorePaths(runsDir: string, night: string): { json: string; markdown: string } {
  return { json: join(runsDir, night, "score.json"), markdown: join(runsDir, night, "score.md") };
}

function readScoreTotals(runsDir: string, night: string): { score?: ScoreTotals; missed?: MissedTest[] } {
  const { json } = scorePaths(runsDir, night);
  if (!existsSync(json)) return {};
  const score = JSON.parse(readFileSync(json, "utf8")) as NightScore;
  const missed = (Array.isArray(score.cases) ? score.cases : []).flatMap((c) =>
    (Array.isArray(c.victims) ? c.victims : []).filter((v) => v.result === "missed").map((v) => ({ caseId: c.caseId, victim: v.victim })),
  );
  return { score: score.totals, missed };
}

/** What `runs/<night>/gazette.json` keeps: the facts, and the prose once a model wrote it (never twice). */
export interface SavedGazette {
  facts: GazetteFacts;
  prose?: GazetteProse;
  note?: string;
}

export function gazettePaths(runsDir: string, night: string): { json: string; markdown: string; html: string } {
  return { json: join(runsDir, night, "gazette.json"), markdown: join(runsDir, night, "gazette.md"), html: join(runsDir, night, "index.html") };
}

export function readSavedGazette(runsDir: string, night: string): SavedGazette | undefined {
  const { json } = gazettePaths(runsDir, night);
  return existsSync(json) ? (JSON.parse(readFileSync(json, "utf8")) as SavedGazette) : undefined;
}

function replaceFile(file: string, text: string): void {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

/**
 * Writes `runs/<night>/gazette.json`, the human-readable `gazette.md` and the front page
 * `index.html` with its shared art in `assets/`; returns the Markdown path. Write the evidence pages
 * first: the front page links a case only to a `cases/<file>.html` that exists.
 */
export function saveGazette(runsDir: string, saved: SavedGazette, opts: { assetsDir?: string } = {}): string {
  const { json, markdown, html } = gazettePaths(runsDir, saved.facts.night);
  replaceFile(json, `${JSON.stringify(saved, null, 2)}\n`);
  replaceFile(markdown, renderGazette(saved.facts, saved.prose));
  const nightDir = join(runsDir, saved.facts.night);
  const casePages = new Set(caseFileNames(saved.facts.cases.map((c) => c.caseId)).filter((name) => existsSync(join(nightDir, "cases", name))));
  copyNightAssets(nightDir, opts.assetsDir);
  // The case pages were written before the prose was saved: give them the same prose as page A1.
  refreshCasePages(nightDir, saved.prose);
  replaceFile(html, renderGazettePage(saved.facts, saved.prose, { casePages, artifacts: true }));
  return markdown;
}

/** The latest night with a runs log (`runs/YYYY-MM-DD.jsonl`), if any. */
export function latestNight(runsDir: string): string | undefined {
  if (!existsSync(runsDir)) return undefined;
  return readdirSync(runsDir)
    .map((name) => /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)?.[1])
    .filter((night): night is string => Boolean(night))
    .sort((a, b) => a.localeCompare(b))
    .at(-1);
}
