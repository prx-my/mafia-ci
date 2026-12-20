import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { MDUTILS_TARGET, type PrTarget } from "../judge/github.js";
import type { ExperimentResult, ExperimentSpec } from "../store/experiments.js";
import { readRecords } from "../store/records.js";
import type { CaseRecord, NightPaths } from "../workflow/night.js";
import { renderCasePage } from "./case-page.js";
import { caseFileMap, caseFileNames, copyNightAssets } from "./gazette-page.js";
import { caseFromRecord, readSavedGazette, type GazetteCase, type GazetteCounts, type GazetteFacts, type GazetteProse } from "./gazette.js";

/** One recorded experiment, as `state/experiments.jsonl` holds it. */
export interface ExperimentFact {
  spec: ExperimentSpec;
  result: ExperimentResult;
}

export interface EvidencePageInput {
  /** The Gazette's case (default: summarised from `record`). */
  case?: GazetteCase;
  /** The matching case record, for the enrichments (reason, notes, checks). */
  record?: CaseRecord;
  night: string;
  counts?: Partial<GazetteCounts>;
  /** Suspect counts during minimisation, from the full failing prefix down to the culprits. */
  shrink: number[];
  /** The patch of the judged repair attempt. */
  diff?: string;
  /** The gate repo, for the SonarQube link. */
  target?: PrTarget;
  /** The page number: 2 (A2) for the night's first case. */
  page?: number;
  /** The night's prose; the case page uses the case's part when it passed its checks. */
  prose?: GazetteProse;
  /** Link the night's gazette.json as the run data. */
  runData?: boolean;
}

const SONAR_URL = "https://sonarcloud.io";

/** The SonarQube Cloud page of the PR's analysis. */
export function sonarLink(target: PrTarget, prNumber: number): string {
  const query = new URLSearchParams({ id: target.sonarProjectKey, pullRequest: String(prNumber) });
  return `${SONAR_URL}/summary/new_code?${query.toString()}`;
}

/**
 * A case's page, `runs/<night>/cases/<file>`, named through the Gazette's safe-id map (the saved
 * gazette.json's case list), so the bots and the front page agree on the file.
 */
export function evidencePagePath(runsDir: string, night: string, caseId: string): string {
  const cases = readSavedGazette(runsDir, night)?.facts?.cases;
  const name = (Array.isArray(cases) ? caseFileMap(cases).get(caseId) : undefined) ?? (caseFileNames([caseId])[0] as string);
  return join(runsDir, night, "cases", name);
}

/** The failing order the minimiser started from: the longest culprit→victim row. */
function failingOrder(record: CaseRecord): string[] {
  let longest: string[] = [];
  for (const row of record.evidence) if (row.label === "culprit→victim" && row.order.length > longest.length) longest = row.order;
  return longest;
}

const failed = (outcome: string | undefined) => outcome === "failed" || outcome === "error";

/**
 * How the suspect list shrank: the failing prefix's size, then each smaller failing subset the
 * minimiser tried (unpatched, replicate 0, victim last, only prefix tests), until the culprits.
 */
export function suspectShrink(record: CaseRecord, experiments: readonly ExperimentFact[]): number[] {
  const victim = record.victim;
  const order = failingOrder(record);
  if (!victim || !record.culprits.length || order.length < 2) return [];
  const prefix = new Set(order.slice(0, -1));
  const sizes = [prefix.size];
  for (const { spec, result } of experiments) {
    if ((sizes.at(-1) as number) <= record.culprits.length) break;
    if (spec.repo !== record.repo || spec.commit !== record.commit || spec.patchHash !== "none" || spec.replicate !== 0) continue;
    const tests = spec.order.slice(0, -1);
    if (spec.order.at(-1) !== victim || !tests.length || !tests.every((test) => prefix.has(test))) continue;
    if (failed(result.outcomes[victim]) && tests.length < (sizes.at(-1) as number)) sizes.push(tests.length);
  }
  return sizes;
}

/** The newspaper page of one case (see case-page.ts); the record adds optional enrichments. */
export function renderEvidencePage(input: EvidencePageInput): string {
  const c = input.case ?? (input.record ? caseFromRecord(input.record) : undefined);
  if (!c) throw new Error("renderEvidencePage needs a case or a record");
  return renderCasePage({
    case: c,
    night: input.night,
    ...(input.counts ? { counts: input.counts } : {}),
    ...(input.record ? { record: input.record } : {}),
    shrink: input.shrink,
    ...(input.diff === undefined ? {} : { diff: input.diff }),
    ...(input.target && c.pr ? { sonarUrl: sonarLink(input.target, c.pr.number) } : {}),
    ...(input.page ? { page: input.page } : {}),
    ...(input.prose ? { prose: input.prose } : {}),
    ...(input.runData ? { runData: true } : {}),
  });
}

/**
 * What each case page written in this process was rendered from, by file. `saveGazette` writes the
 * prose after the pages; it re-renders them from here so they carry the same prose as page A1.
 */
const rendered = new Map<string, EvidencePageInput>();

function writePage(file: string, input: EvidencePageInput): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, renderEvidencePage(input));
  renameSync(`${file}.tmp`, file);
}

/**
 * Re-renders the night's case pages written in this process with `prose`, where it changes their
 * words; returns the pages rewritten. Pages written by another process are left as they are.
 */
export function refreshCasePages(nightDir: string, prose: GazetteProse | undefined): string[] {
  const done: string[] = [];
  for (const [file, input] of rendered) {
    if (dirname(dirname(file)) !== resolve(nightDir) || JSON.stringify(input.prose) === JSON.stringify(prose) || !existsSync(file)) continue;
    const next: EvidencePageInput = { ...input };
    delete next.prose;
    if (prose) next.prose = prose;
    rendered.set(file, next);
    writePage(file, next);
    done.push(file);
  }
  return done;
}

/** The patch of the judged attempt (the last one with a patch hash), if its file is still there. */
function judgedDiff(record: CaseRecord): string | undefined {
  if (record.repair?.status !== "attempted") return undefined;
  const hash = [...(record.judgement?.attempts ?? [])].reverse().find((attempt) => attempt.patchHash)?.patchHash;
  const attempt = [...record.repair.attempts].reverse().find((a) => a.patchPath && (!hash || a.patchHash === hash));
  return attempt?.patchPath && existsSync(attempt.patchPath) ? readFileSync(attempt.patchPath, "utf8") : undefined;
}

/** The PR targets an evidence page links to when the caller names none. */
const DEFAULT_TARGETS: Readonly<Record<string, PrTarget>> = Object.freeze({ mdutils: MDUTILS_TARGET });

/** The record of this run for a case: same id, repo, commit and verdict, else none (never an older run). */
function matchingRecord(c: GazetteCase, records: readonly CaseRecord[]): CaseRecord | undefined {
  return records.find((r) => r.caseId === c.caseId && r.repo === c.repo && r.commit === c.commit && r.verdict === c.verdict);
}

/**
 * Writes `runs/<night>/cases/<file>` for EVERY case of the facts (log-only cases too), named by the
 * Gazette's safe-id map and numbered A2, A3, … in the night's order, and the night's shared
 * `assets/` (art and fonts); a matching record adds its shrink, patch and setup reason. The prose
 * defaults to the one saved in gazette.json. Returns the page paths.
 */
export function writeEvidencePages(
  paths: NightPaths,
  night: string,
  facts: Pick<GazetteFacts, "cases"> & { counts?: Partial<GazetteCounts> },
  records: readonly CaseRecord[] = [],
  targets: Readonly<Record<string, PrTarget>> = DEFAULT_TARGETS,
  prose: GazetteProse | undefined = savedProse(paths.runsDir, night),
): string[] {
  const experiments = readRecords(join(paths.stateDir, "experiments.jsonl")) as ExperimentFact[];
  const names = caseFileNames(facts.cases.map((c) => c.caseId));
  // The shared art and fonts, once per night (unchanged files are not rewritten).
  if (facts.cases.length) copyNightAssets(join(paths.runsDir, night));
  return facts.cases.map((c, i) => {
    const file = join(paths.runsDir, night, "cases", names[i] as string);
    const record = matchingRecord(c, records);
    const diff = record ? judgedDiff(record) : undefined;
    const input: EvidencePageInput = {
      case: c,
      night,
      ...(facts.counts ? { counts: facts.counts } : {}),
      ...(record ? { record } : {}),
      shrink: record ? suspectShrink(record, experiments) : [],
      ...(diff === undefined ? {} : { diff }),
      ...(targets[c.caseId] ? { target: targets[c.caseId] } : {}),
      page: i + 2,
      ...(prose ? { prose } : {}),
      runData: true,
    };
    writePage(file, input);
    rendered.set(resolve(file), input);
    return file;
  });
}

function savedProse(runsDir: string, night: string): GazetteProse | undefined {
  try {
    return readSavedGazette(runsDir, night)?.prose;
  } catch {
    return undefined;
  }
}
