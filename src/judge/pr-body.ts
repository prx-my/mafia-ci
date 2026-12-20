import { caseFileNames, nightDate } from "../report/gazette-page.js";
import { GAZETTE_PAGES_URL } from "./github.js";
import { diffStats, isTestPath } from "./integrity.js";
import type { GateStatus } from "./sonar.js";
import type { Check, CheckData, CheckName, JudgeCase } from "./verify.js";

/** GitHub rejects PR bodies over 65,536 characters; stay well under it. */
export const MAX_BODY_CHARS = 60_000;
const MAFIA_CI_URL = "https://github.com/prx-my/mafia-ci";
const AVATAR_URL = "https://raw.githubusercontent.com/prx-my/mafia-ci/main/assets/report/cat-avatar.png";

export interface PrBodyInput {
  c: JudgeCase;
  attempt: number;
  checks: Check[];
  /** The patch file's text: the changed-file count and +/− come from it. */
  patch: string;
  patchHash: string;
  /** The PR branch. */
  branch: string;
  /** The gate result when already known (a re-run refreshing the body). */
  gate?: GateStatus;
  /** Tirion's final text for the attempt, verbatim. */
  explanation?: string;
}

/** The last part of a pytest node id: `a.py::T::test_x[p]` → `test_x[p]`. */
export function shortName(test: string): string {
  return test.split("::").at(-1) ?? test;
}

/** Whether every path the patch changes is test code. */
export function isTestsOnly(patch: string): boolean {
  const { paths } = diffStats(patch);
  return paths.length > 0 && paths.every(isTestPath);
}

const code = (text: string): string => `\`${text.replace(/`/g, "'")}\``;
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const cell = (text: string): string => text.replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
const mermaidLabel = (text: string): string => `"${text.replace(/"/g, "#quot;")}"`;
const shellArg = (text: string): string => `"${text.replace(/["\\$`]/g, "\\$&")}"`;
const failedMark = (check: Check, text: string): string => (check.pass ? text : `${text} (**check failed**)`);

function joinAnd(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function shortList(tests: string[]): string {
  return joinAnd(tests.map((t) => code(shortName(t))));
}

/** Markdown list lines, at most `limit`, then "and N more". */
function bullets(items: string[], limit: number, line: (item: string) => string): string[] {
  const shown = items.slice(0, limit).map(line);
  if (items.length > limit) shown.push(`- and ${items.length - limit} more`);
  return shown;
}

function details(summary: string, lines: string[]): string[] {
  return ["<details>", `<summary>${summary}</summary>`, "", ...lines, "", "</details>", ""];
}

interface Limits {
  list: number;
  text: number;
}

/**
 * The repair PR's body: plain words first, every number from the checks and the patch file.
 * Long lists and Tirion's text are cut ("and N more") until the body fits MAX_BODY_CHARS.
 */
export function prBody(input: PrBodyInput): string {
  for (const limits of [
    { list: 100, text: 20_000 },
    { list: 20, text: 5_000 },
    { list: 5, text: 1_000 },
  ]) {
    const body = render(input, limits);
    if (body.length <= MAX_BODY_CHARS) return body;
  }
  const note = "\n\n… the rest of this description was cut to fit GitHub's limit.";
  return render(input, { list: 5, text: 1_000 }).slice(0, MAX_BODY_CHARS - note.length) + note;
}

function render(input: PrBodyInput, limits: Limits): string {
  const { c } = input;
  const byName = new Map<CheckName, Check>(input.checks.map((check) => [check.name, check]));
  const baseline = byName.get("baseline")?.data;
  return [
    "## What was wrong",
    whatWasWrong(c, baseline, byName.get("alone")?.data),
    "",
    "## The fix",
    theFix(input.patch),
    "",
    ...diagram(c),
    "",
    "## How we know it works",
    ...evidenceTable(byName, input.gate),
    "",
    "## Try it yourself",
    ...tryIt(c, input.branch),
    "",
    ...failingBlock(baseline, limits),
    ...accompliceBlock(c, limits),
    ...explanationBlock(input.explanation, limits),
    "---",
    footer(input),
  ].join("\n");
}

function whatWasWrong(c: JudgeCase, baseline: CheckData | undefined, alone: CheckData | undefined): string {
  const victim = code(shortName(c.victim));
  const culprits = c.culprits.length ? shortList(c.culprits) : "another test";
  const verb = c.culprits.length > 1 ? "run" : "runs";
  const others = (baseline?.orderDependent ?? []).filter((t) => t !== c.victim).length;
  const first =
    others > 0
      ? `${victim} and ${plural(others, "other test")} fail whenever ${culprits} ${verb} before them.`
      : `${victim} fails whenever ${culprits} ${verb} before it.`;
  if (alone?.victimFailedAloneBefore === undefined) return first;
  if (alone.victimFailedAloneBefore) return `${first} ${victim} also fails on its own.`;
  return `${first} ${others > 0 ? "Each passes" : "It passes"} on its own.`;
}

function theFix(patch: string): string {
  const stats = diffStats(patch);
  const scope = isTestsOnly(patch) ? "test code only" : "includes code outside the tests";
  return (
    `${plural(stats.paths.length, "file")} changed, +${stats.added} \u2212${stats.removed}, ${scope}. ` +
    "Written by Tirion, checked by Mafia CI. A human decides whether to merge."
  );
}

function diagram(c: JudgeCase): string[] {
  const lines = ["```mermaid", "flowchart LR"];
  const victim = `V[${mermaidLabel(`${shortName(c.victim)} (victim)`)}]`;
  c.culprits.forEach((culprit, i) => {
    const id = i === 0 ? "C" : `C${i + 1}`;
    lines.push(`  ${id}[${mermaidLabel(`${shortName(culprit)} (culprit)`)}] -->|"leaves state behind"| ${i === 0 ? victim : "V"}`);
  });
  if (c.culprits.length === 0) lines.push(`  ${victim}`);
  const n = c.accomplices.length;
  if (n > 0) {
    const label = n === 1 ? "1 more test (accomplice)" : `${n} more tests (accomplices)`;
    lines.push(`  A[${mermaidLabel(label)}] -.->|"same leak"| V`);
  }
  lines.push("```");
  return lines;
}

function evidenceTable(byName: Map<CheckName, Check>, gate: GateStatus | undefined): string[] {
  const notRun = "not run";
  const rows: [string, string, string][] = [];

  const reproBefore = byName.get("repro-before");
  const reproAfter = byName.get("repro-after");
  const runs = reproBefore?.data?.runs ?? reproAfter?.data?.runs;
  const ratio = (check: Check | undefined) => {
    if (!check) return notRun;
    const d = check.data;
    return failedMark(check, d?.failed !== undefined && d.runs !== undefined ? `${d.failed}/${d.runs} failed` : check.detail);
  };
  rows.push([`Culprit, then victim${runs !== undefined ? ` (${runs} runs)` : ""}`, ratio(reproBefore), ratio(reproAfter)]);

  const alone = byName.get("alone");
  const aloneBefore = alone?.data?.victimFailedAloneBefore;
  const aloneFailing = alone?.data?.failing ?? [];
  rows.push([
    "Victim alone",
    aloneBefore === undefined ? notRun : aloneBefore ? "failed" : "passed",
    !alone ? notRun : alone.pass ? "passed" : failedMark(alone, `${shortList(aloneFailing)} failed alone`),
  ]);

  const reverse = byName.get("reverse");
  rows.push([
    "Victim, then culprit (reverse)",
    "",
    !reverse ? notRun : reverse.pass ? "passed" : failedMark(reverse, `${shortList(reverse.data?.failing ?? [])} failed`),
  ]);

  const baseline = byName.get("baseline")?.data;
  const full = byName.get("full-suite");
  const basePre = baseline?.preExisting?.length ?? 0;
  const fullPre = full?.data?.preExisting?.length ?? 0;
  const fullBad = (full?.data?.failing?.length ?? 0) - fullPre;
  const preNote = (n: number) => (n > 0 ? ` (${n} of them pre-existing, not ours)` : "");
  rows.push([
    "Whole suite, default order",
    baseline?.failing ? `${baseline.failing.length} failing${preNote(basePre)}` : notRun,
    !full ? notRun : failedMark(full, `${fullBad} failing${fullPre > 0 ? ` (plus ${fullPre} pre-existing, not ours)` : ""}`),
  ]);

  const fresh = byName.get("fresh-orders");
  const freshRuns = fresh?.data?.runs;
  let freshCell = notRun;
  if (fresh) {
    const d = fresh.data ?? {};
    const tally = d.passed !== undefined && d.runs !== undefined ? `${d.passed}/${d.runs} passed` : fresh.detail;
    freshCell = fresh.pass
      ? tally
      : failedMark(fresh, `${tally}; the order from seed ${d.failedSeed ?? "?"} broke ${shortList(d.failing ?? [])}`);
  }
  rows.push([`${freshRuns ?? "Fresh"} new random orders, never used while hunting`, "", freshCell]);

  const integrity = byName.get("integrity");
  rows.push([
    "Cheat check: no deleted or skipped tests, no weakened asserts, no forced order, no sleeps",
    "",
    !integrity ? notRun : integrity.pass ? "clean" : failedMark(integrity, (integrity.data?.violations ?? [integrity.detail]).join("; ")),
  ]);

  const gateCell =
    gate === "OK" ? "passed" : gate === "ERROR" ? "**failed**" : "shown below, then as a comment once it reports";
  rows.push(["SonarQube quality gate", "", gateCell]);

  return [
    "| Check | Before the fix | After the fix |",
    "|---|---|---|",
    ...rows.map(([what, before, after]) => `| ${cell(what)} | ${cell(before)} | ${cell(after)} |`),
  ];
}

function tryIt(c: JudgeCase, branch: string): string[] {
  const pytest = `pytest ${[...c.culprits, c.victim].map(shellArg).join(" ")}`;
  const commands: [string, string][] = [
    [`git checkout ${c.commit}`, "before"],
    [pytest, "fails"],
    [`git checkout ${branch}`, "after"],
    [pytest, "passes"],
  ];
  return ["```sh", ...commands.map(([command, note]) => `${command}  # ${note}`), "```"];
}

function failingBlock(baseline: CheckData | undefined, limits: Limits): string[] {
  const failing = baseline?.failing ?? [];
  if (failing.length === 0) return [];
  const pre = new Set(baseline?.preExisting ?? []);
  const summary = failing.length === 1 ? "The 1 test that failed in default order" : `The ${failing.length} tests that failed in default order`;
  return details(
    summary,
    bullets(failing, limits.list, (t) => `- ${code(t)}${pre.has(t) ? " (also fails on its own: pre-existing, not ours)" : ""}`),
  );
}

function accompliceBlock(c: JudgeCase, limits: Limits): string[] {
  if (c.accomplices.length === 0) return [];
  return details("Accomplices: other tests that leave the same state behind", [
    `These tests leave behind the same state as ${c.culprits.length ? shortList(c.culprits) : "the culprit"}, so they cause the same failure; the one fix covers them.`,
    "",
    ...bullets(c.accomplices, limits.list, (t) => `- ${code(t)}`),
  ]);
}

function explanationBlock(explanation: string | undefined, limits: Limits): string[] {
  if (!explanation?.trim()) return [];
  const text =
    explanation.length > limits.text
      ? `${explanation.slice(0, limits.text)}\n\n… and ${explanation.length - limits.text} more characters`
      : explanation;
  return details("Tirion's explanation", [text]);
}

function footer(input: PrBodyInput): string {
  const night = nightDate(input.c.night)?.long ?? input.c.night;
  return [
    `<img src="${AVATAR_URL}" width="20"> Found and verified overnight by [Mafia CI](${MAFIA_CI_URL})`,
    ...(night ? [`night ${night}`] : []),
    `case ${code(input.c.caseId)}`,
    `attempt ${input.attempt}`,
    `patch ${code(input.patchHash.slice(0, 7))}`,
  ].join(" · ") + caseFileLink(input.c);
}

/** "[Full case file](…/<night>/cases/<caseId>.html), published with the morning Gazette", for a case with a night. */
function caseFileLink(c: JudgeCase): string {
  if (!c.night || !/^\d{4}-\d{2}-\d{2}$/.test(c.night)) return "";
  const file = encodeURIComponent(caseFileNames([c.caseId])[0] as string);
  return `\n\n[Full case file](${GAZETTE_PAGES_URL}/${c.night}/cases/${file}), published with the morning Gazette`;
}
