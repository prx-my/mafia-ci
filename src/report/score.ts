import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { evaluate, type EvaluateResult, type Evaluator } from "@future-agi/omega-sdk";
import { nightIsOpen } from "../notify/review.js";
import { byCodeUnits } from "../strings.js";
import type { CaseRecord, NightPaths } from "../workflow/night.js";
import { loadNight, scoreLine, scorePaths } from "./gazette.js";

/** How a labelled victim is scored (benchmark/ground-truth/README.md). */
export type LabelKind = "victim" | "self-polluting" | "brittle" | "not-order-dependent" | "async/thread-timing";
const KINDS: readonly LabelKind[] = ["victim", "self-polluting", "brittle", "not-order-dependent", "async/thread-timing"];
const OUT_OF_SCOPE: readonly LabelKind[] = ["self-polluting", "brittle"];
/** Kinds whose victim must have no proven pair. */
const NO_PAIR: readonly LabelKind[] = ["not-order-dependent", "async/thread-timing"];

/** The heading (score.md) and key (score.json) of the proven pairs no label names. */
export const UNLABELLED_HEADING = "unlabelled proven pairs, to check by hand";

export interface LabelledVictim {
  victim: string;
  culprits: string[];
  kind: LabelKind;
}

/** One `benchmark/ground-truth/<id>.json`. */
export interface GroundTruth {
  id: string;
  repo: string;
  commit: string;
  /** The labels apply to this (pre-fix) commit; at `commit` the expected answer is no proven pair. */
  prefix_commit?: string;
  /** A clean control: no victims, any proven pair is a false positive. */
  control?: boolean;
  victims: LabelledVictim[];
  notes?: string;
}

/** A proven culprit→victim pair as recorded. */
export interface ProvenPair {
  victim: string;
  culprits: string[];
  accomplices: string[];
}

export type VictimResult = "found" | "wrong culprit" | "missed" | "out of scope";

export interface CaseScore {
  caseId: string;
  /** What the labels expect at the commit that ran. */
  expected: "victims" | "no proven pair" | "no proven pair (clean control)" | "not scored";
  /** The recorded verdict, `unfinished`, `not run`, or why the case is not scored. */
  verdict: string;
  found: number;
  wrongCulprit: number;
  missed: number;
  falsePositive: number;
  outOfScope: number;
  victims: { victim: string; kind: LabelKind; result: VictimResult }[];
  falsePositives: { victim: string; culprits: string[] }[];
  /** Proven pairs on a victim the labels do not name, outside a false-positive case (not scored). */
  unlabelled: { victim: string; culprits: string[] }[];
}

/** One unlabelled proven pair of the night, by node id, to check by hand. */
export interface UnlabelledPair {
  caseId: string;
  victim: string;
  culprits: string[];
}

export interface ScoreTotals {
  /** Cases scored (run at a labelled commit). */
  cases: number;
  notRun: number;
  /** Labelled `victim`-kind victims of the scored cases. */
  victims: number;
  found: number;
  wrongCulprit: number;
  missed: number;
  falsePositive: number;
  outOfScope: number;
  /** Proven pairs on victims the labels do not name (not scored). */
  unlabelled: number;
}

export interface NightScore {
  night: string;
  totals: ScoreTotals;
  cases: CaseScore[];
  [UNLABELLED_HEADING]: UnlabelledPair[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === "string");

function parseGroundTruth(file: string, raw: unknown): GroundTruth {
  const fail = (why: string) => new Error(`${file}: ${why}`);
  if (!isRecord(raw)) throw fail("expected a JSON object");
  for (const key of ["id", "repo", "commit"] as const) if (typeof raw[key] !== "string") throw fail(`"${key}" must be a string`);
  if (!Array.isArray(raw.victims)) throw fail(`"victims" must be an array`);
  const victims = raw.victims.map((v: unknown, i): LabelledVictim => {
    if (!isRecord(v) || typeof v.victim !== "string") throw fail(`victims[${i}]: "victim" must be a string`);
    const culprits = v.culprits ?? [];
    if (!strings(culprits)) throw fail(`victims[${i}]: "culprits" must be an array of strings`);
    if (!KINDS.includes(v.kind as LabelKind)) throw fail(`victims[${i}]: unknown kind ${JSON.stringify(v.kind)}`);
    return { victim: v.victim, culprits, kind: v.kind as LabelKind };
  });
  return {
    id: raw.id as string,
    repo: raw.repo as string,
    commit: raw.commit as string,
    ...(typeof raw.prefix_commit === "string" ? { prefix_commit: raw.prefix_commit } : {}),
    ...(raw.control === true ? { control: true } : {}),
    victims,
    ...(typeof raw.notes === "string" ? { notes: raw.notes } : {}),
  };
}

/** Every `*.json` in the ground-truth directory, sorted by file name. */
export function readGroundTruth(dir: string): GroundTruth[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort(byCodeUnits)
    .map((name) => parseGroundTruth(name, JSON.parse(readFileSync(join(dir, name), "utf8"))));
}

/** The proven pairs of a case record: every proven suspect, or the record's own pair. */
export function provenPairs(record: CaseRecord): ProvenPair[] {
  const pairs = record.investigations
    .filter((inv) => inv.verdict === "proven" && inv.culprits.length > 0)
    .map((inv) => ({ victim: inv.victim, culprits: inv.culprits, accomplices: inv.accomplices }));
  if (!pairs.length && record.victim && record.culprits.length) {
    pairs.push({ victim: record.victim, culprits: record.culprits, accomplices: record.accomplices });
  }
  return pairs;
}

/** Whether two commits name the same one (either may be abbreviated). */
const sameCommit = (a: string, b: string) => {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return x.length > 0 && y.length > 0 && (x.startsWith(y) || y.startsWith(x));
};

const emptyCase = (caseId: string, expected: CaseScore["expected"], verdict: string): CaseScore => ({
  caseId,
  expected,
  verdict,
  found: 0,
  wrongCulprit: 0,
  missed: 0,
  falsePositive: 0,
  outOfScope: 0,
  victims: [],
  falsePositives: [],
  unlabelled: [],
});

const brief = (pair: ProvenPair) => ({ victim: pair.victim, culprits: pair.culprits });

/** A label that expects no proven pair: not order-dependent, thread timing, or a victim with no culprit. */
const negative = (label: LabelledVictim) => NO_PAIR.includes(label.kind) || (label.kind === "victim" && label.culprits.length === 0);

/**
 * Scores one labelled case from its proven pairs (the case ran at `commit`). A proven pair is a
 * false positive only on a control, on a victim with a negative label, or when every label of the
 * case is negative (none at a fixed commit); on a victim no label names it is unlabelled.
 */
function scoreCase(gt: GroundTruth, verdict: string, commit: string, pairs: readonly ProvenPair[]): CaseScore {
  const labelled = sameCommit(commit, gt.prefix_commit ?? gt.commit);
  const fixed = !labelled && gt.prefix_commit !== undefined && sameCommit(commit, gt.commit);
  if (!labelled && !fixed) return emptyCase(gt.id, "not scored", `commit not labelled (${commit})`);

  const labels = labelled ? gt.victims : [];
  const hasVictims = labels.some((label) => label.kind === "victim" && !negative(label));
  const expected: CaseScore["expected"] = hasVictims ? "victims" : gt.control ? "no proven pair (clean control)" : "no proven pair";
  const score = emptyCase(gt.id, expected, verdict);
  const allNegative = gt.control === true || labels.every(negative);

  for (const label of labels) {
    if (OUT_OF_SCOPE.includes(label.kind)) {
      score.outOfScope++;
      score.victims.push({ victim: label.victim, kind: label.kind, result: "out of scope" });
    } else if (label.kind === "victim" && !negative(label)) {
      const mine = pairs.filter((pair) => pair.victim === label.victim);
      const right = mine.some((pair) => [...pair.culprits, ...pair.accomplices].some((test) => label.culprits.includes(test)));
      const result: VictimResult = right ? "found" : mine.length ? "wrong culprit" : "missed";
      if (result === "found") score.found++;
      else if (result === "wrong culprit") score.wrongCulprit++;
      else score.missed++;
      score.victims.push({ victim: label.victim, kind: label.kind, result });
    }
  }
  for (const pair of pairs) {
    const label = labels.find((l) => l.victim === pair.victim);
    if (allNegative || (label && negative(label))) score.falsePositives.push(brief(pair));
    else if (!label) score.unlabelled.push(brief(pair));
    // A pair on a `victim` label is scored above; one on an out-of-scope label is not scored.
  }
  score.falsePositive = score.falsePositives.length;
  return score;
}

/**
 * The benchmark score of one night: each labelled case, from the case records that finished this
 * night (`records`) and the cases the log names without a verdict (`unfinished`).
 */
export function scoreRecords(
  night: string,
  records: readonly CaseRecord[],
  groundTruth: readonly GroundTruth[],
  unfinished: ReadonlySet<string> = new Set(),
): NightScore {
  const byId = new Map(records.map((record) => [record.caseId, record]));
  const cases = groundTruth.map((gt) => {
    const record = byId.get(gt.id);
    if (record) return scoreCase(gt, record.verdict, record.commit, provenPairs(record));
    if (unfinished.has(gt.id)) return scoreCase(gt, "unfinished", gt.prefix_commit ?? gt.commit, []);
    return emptyCase(gt.id, "not scored", "not run");
  });
  const scored = cases.filter((c) => c.expected !== "not scored");
  const sum = (key: "found" | "wrongCulprit" | "missed" | "falsePositive" | "outOfScope") => scored.reduce((n, c) => n + c[key], 0);
  return {
    night,
    totals: {
      cases: scored.length,
      notRun: cases.filter((c) => c.verdict === "not run").length,
      victims: scored.reduce((n, c) => n + c.victims.filter((v) => v.kind === "victim").length, 0),
      found: sum("found"),
      wrongCulprit: sum("wrongCulprit"),
      missed: sum("missed"),
      falsePositive: sum("falsePositive"),
      outOfScope: sum("outOfScope"),
      unlabelled: scored.reduce((n, c) => n + c.unlabelled.length, 0),
    },
    cases,
    [UNLABELLED_HEADING]: scored.flatMap((c) => c.unlabelled.map((p) => ({ caseId: c.caseId, victim: p.victim, culprits: p.culprits }))),
  };
}

const cell = (text: string) => text.replace(/\|/g, "\\|");
const HEADER = ["case", "expected", "verdict", "found", "wrong culprit", "missed", "false positive", "out of scope", "unlabelled"];

/** The score as Markdown: the per-case table with totals, then the details. */
export function renderScore(score: NightScore): string {
  const t = score.totals;
  const row = (cells: readonly (string | number)[]) => `| ${cells.map((c) => cell(String(c))).join(" | ")} |`;
  const out = [
    `# Benchmark score: ${score.night}`,
    "",
    scoreLine(t),
    "",
    row(HEADER),
    row(HEADER.map(() => "---")),
    ...score.cases.map((c) => row([c.caseId, c.expected, c.verdict, c.found, c.wrongCulprit, c.missed, c.falsePositive, c.outOfScope, c.unlabelled.length])),
    row(["**total**", `${t.cases} scored`, `${t.notRun} not run`, t.found, t.wrongCulprit, t.missed, t.falsePositive, t.outOfScope, t.unlabelled]),
    "",
  ];
  const unlabelled = score[UNLABELLED_HEADING];
  if (unlabelled.length) {
    out.push(`## ${UNLABELLED_HEADING}`, "");
    for (const p of unlabelled) out.push(`- ${p.caseId}: \`${p.victim}\` after ${p.culprits.map((x) => `\`${x}\``).join(", ")}`);
    out.push("");
  }
  const details = score.cases.filter((c) => c.victims.length || c.falsePositives.length || c.unlabelled.length);
  if (details.length) out.push("## Details", "");
  for (const c of details) {
    out.push(`### ${c.caseId}`, "");
    for (const v of c.victims) out.push(`- ${v.result}: \`${v.victim}\` (${v.kind})`);
    for (const p of c.falsePositives) out.push(`- false positive: \`${p.victim}\` after ${p.culprits.map((x) => `\`${x}\``).join(", ")}`);
    for (const p of c.unlabelled) out.push(`- unlabelled (not scored): \`${p.victim}\` after ${p.culprits.map((x) => `\`${x}\``).join(", ")}`);
    out.push("");
  }
  return out.join("\n");
}

/** The score as a plain table for the terminal. */
export function scoreTable(score: NightScore): string {
  const head = ["case", "verdict", "found", "wrong", "missed", "fp", "oos", "unlabelled"];
  const rows = score.cases.map((c) =>
    [c.caseId, c.verdict, c.found, c.wrongCulprit, c.missed, c.falsePositive, c.outOfScope, c.unlabelled.length].map(String),
  );
  const t = score.totals;
  rows.push(["total", `${t.cases} scored, ${t.notRun} not run`, t.found, t.wrongCulprit, t.missed, t.falsePositive, t.outOfScope, t.unlabelled].map(String));
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] as string).length)));
  const line = (cells: readonly string[]) => cells.map((c, i) => (i < 2 ? c.padEnd(widths[i] as number) : c.padStart(widths[i] as number))).join("  ");
  return [line(head), ...rows.map(line), "", scoreLine(t)].join("\n");
}

export const NIGHT_OPEN = "the score reads the ground truth only after the night ends";

export interface ScoreDeps {
  /** Whether the night's run is still open (default: `nightIsOpen`). */
  isNightOpen?: (night: string) => Promise<boolean>;
  readGroundTruth?: (dir: string) => GroundTruth[];
}

/** What `evaluate()`'s target returns for one case: the night's record, looked up, never re-run. */
export interface CaseOutcome {
  verdict: string;
  commit: string;
  provenPairs: ProvenPair[];
}

/** The case's outcome this night, as `scoreRecords` reads it; undefined when the case did not run. */
function caseOutcome(gt: GroundTruth, byId: ReadonlyMap<string, CaseRecord>, unfinished: ReadonlySet<string>): CaseOutcome | undefined {
  const record = byId.get(gt.id);
  if (record) return { verdict: record.verdict, commit: record.commit, provenPairs: provenPairs(record) };
  if (unfinished.has(gt.id)) return { verdict: "unfinished", commit: gt.prefix_commit ?? gt.commit, provenPairs: [] };
  return undefined;
}

/** `scoreCase` on an evaluator's arguments, so the evaluation counts exactly what `npm run score` counts. */
const caseScoreOf = (reference: unknown, output: unknown): CaseScore | undefined => {
  const outcome = output as CaseOutcome | null;
  if (!outcome) return undefined;
  const score = scoreCase(reference as GroundTruth, outcome.verdict, outcome.commit, outcome.provenPairs);
  return score.expected === "not scored" ? undefined : score;
};

/** Per labelled `victim`: 1 found, 0 wrong culprit or missed. Out-of-scope victims add no score. */
const culpritFound: Evaluator = ({ reference, output }) =>
  (caseScoreOf(reference, output)?.victims ?? [])
    .filter((v) => v.kind === "victim")
    .map((v) => ({ key: "culpritFound", score: v.result === "found" ? 1 : 0, comment: `${v.victim}: ${v.result}` }));

/** 1 when the scored case has no false-positive pair, else 0. */
const noFalsePositive: Evaluator = ({ reference, output }) => {
  const score = caseScoreOf(reference, output);
  return score ? [{ key: "noFalsePositive", score: score.falsePositive === 0 ? 1 : 0 }] : [];
};

/**
 * The night's scoring as an Omega evaluation (omega-sdk `evaluate()`, local examples, no client):
 * one example per ground-truth file, the target reads the case's record of the night. Leak class is
 * not scored: the ground truth has no leak-class labels.
 */
export function evaluateNight(
  night: string,
  records: readonly CaseRecord[],
  groundTruth: readonly GroundTruth[],
  unfinished: ReadonlySet<string> = new Set(),
): Promise<EvaluateResult> {
  const byId = new Map(records.map((record) => [record.caseId, record]));
  const truth = new Map(groundTruth.map((gt) => [gt.id, gt]));
  return evaluate({
    name: `score-${night}`,
    data: groundTruth.map((gt) => ({ id: gt.id, input: gt.id, reference: gt })),
    target: (caseId: string) => caseOutcome(truth.get(caseId) as GroundTruth, byId, unfinished) ?? null,
    evaluators: [culpritFound, noFalsePositive],
  });
}

function replaceFile(file: string, text: string): void {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

/**
 * Scores an ended night against `groundTruthDir` and writes `runs/<night>/score.{json,md}`, and
 * the same scoring as an Omega evaluation to `runs/<night>/eval.json`. Refuses while the night is open: the ground truth is not read before the night has ended.
 */
export async function scoreNight(
  paths: NightPaths,
  night: string,
  groundTruthDir: string,
  deps: ScoreDeps = {},
): Promise<{ score: NightScore; json: string; markdown: string; evaluation: EvaluateResult; evalFile: string }> {
  const isOpen = deps.isNightOpen ?? ((n: string) => nightIsOpen(paths, n));
  if (await isOpen(night)) throw new Error(`The night ${night} is still open; ${NIGHT_OPEN}.`);
  const data = loadNight(paths, night);
  const finished = new Set(data.log.filter((line) => line.event === "case").map((line) => line.caseId));
  const records = data.cases.filter((record) => finished.has(record.caseId));
  const named = new Set(data.log.filter((line) => line.event !== "review" && typeof line.caseId === "string").map((line) => line.caseId as string));
  const unfinished = new Set([...named].filter((id) => !finished.has(id)));
  const groundTruth = (deps.readGroundTruth ?? readGroundTruth)(groundTruthDir);
  const score = scoreRecords(night, records, groundTruth, unfinished);
  const evaluation = await evaluateNight(night, records, groundTruth, unfinished);
  const { json, markdown } = scorePaths(paths.runsDir, night);
  const evalFile = join(dirname(json), "eval.json");
  replaceFile(json, `${JSON.stringify(score, null, 2)}\n`);
  replaceFile(markdown, renderScore(score));
  replaceFile(evalFile, `${JSON.stringify(evaluation, null, 2)}\n`);
  return { score, json, markdown, evaluation, evalFile };
}
