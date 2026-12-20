import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MDUTILS_TARGET, type PrTarget } from "../judge/github.js";
import type { ExperimentResult, ExperimentSpec } from "../store/experiments.js";
import { readRecords } from "../store/records.js";
import type { CaseRecord, NightPaths } from "../workflow/night.js";

/** One recorded experiment, as `state/experiments.jsonl` holds it. */
export interface ExperimentFact {
  spec: ExperimentSpec;
  result: ExperimentResult;
}

export interface EvidencePageInput {
  record: CaseRecord;
  night: string;
  /** Suspect counts during minimisation, from the full failing prefix down to the culprits. */
  shrink: number[];
  /** The patch of the judged repair attempt. */
  diff?: string;
  /** The gate repo, for the SonarQube link. */
  target?: PrTarget;
}

const SONAR_URL = "https://sonarcloud.io";

/** The SonarQube Cloud page of the PR's analysis. */
export function sonarLink(target: PrTarget, prNumber: number): string {
  const query = new URLSearchParams({ id: target.sonarProjectKey, pullRequest: String(prNumber) });
  return `${SONAR_URL}/summary/new_code?${query.toString()}`;
}

export function evidencePagePath(runsDir: string, night: string, caseId: string): string {
  return join(runsDir, night, "cases", `${caseId}.html`);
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

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const link = (url: string, text: string) => `<a href="${escape(url)}">${escape(text)}</a>`;

const STYLE = `
body{font:15px/1.5 -apple-system,system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1d1c1d;background:#faf8f3}
h1{font-family:Georgia,serif;border-bottom:3px double #1d1c1d}
code,pre{font:13px/1.4 ui-monospace,Menlo,monospace}
pre{background:#fff;border:1px solid #ddd;padding:.75rem;overflow:auto}
table{border-collapse:collapse;width:100%;background:#fff}
td,th{border:1px solid #ddd;padding:.35rem .5rem;text-align:left;vertical-align:top}
.bar{height:1.1rem;background:#8b1e1e;color:#fff;font-size:12px;padding-left:.3rem;min-width:1.5rem}
.add{color:#116329}.del{color:#82071e}`;

function shrinkSection(shrink: readonly number[]): string {
  if (!shrink.length) return "<p>No minimisation: no culprit was proven.</p>";
  const max = Math.max(...shrink);
  const bars = shrink
    .map((n) => `<div class="bar" style="width:${Math.max(4, Math.round((n / max) * 100))}%">${n}</div>`)
    .join("\n");
  return `<p>Suspects: ${shrink.join(" → ")}</p>\n${bars}`;
}

function diffSection(diff: string | undefined): string {
  if (!diff) return "<p>No patch.</p>";
  const lines = diff.split("\n").map((line) => {
    const cls = line.startsWith("+") && !line.startsWith("+++") ? "add" : line.startsWith("-") && !line.startsWith("---") ? "del" : "";
    return cls ? `<span class="${cls}">${escape(line)}</span>` : escape(line);
  });
  return `<pre>${lines.join("\n")}</pre>`;
}

function links(record: CaseRecord, target: PrTarget | undefined): string {
  const judged = [...(record.judgement?.attempts ?? [])].reverse().find((attempt) => attempt.pr);
  if (!judged?.pr) {
    const why = record.verdict === "verified-locally:no-gate" ? "no gate configured for this repo; drafted for a human" : record.verdict;
    return `<p>No pull request (${escape(why)}).</p>`;
  }
  const items = [`<li>Pull request: ${link(judged.pr.url, `#${judged.pr.number}`)}</li>`];
  const gate = judged.gate ?? "NONE";
  items.push(`<li>SonarQube gate: ${escape(gate)}${target ? ` (${link(sonarLink(target, judged.pr.number), "analysis")})` : ""}</li>`);
  return `<ul>\n${items.join("\n")}\n</ul>`;
}

/** The static evidence page of one case (no scripts, everything escaped). */
export function renderEvidencePage(input: EvidencePageInput): string {
  const { record } = input;
  const facts: [string, string][] = [
    ["Verdict", record.verdict],
    ["Repo", `${record.repo} @ ${record.commit}`],
  ];
  if (record.victim) facts.push(["Victim", record.victim]);
  if (record.culprits.length) facts.push(["Culprit", record.culprits.join(", ")]);
  if (record.accomplices.length) facts.push(["Accomplices", record.accomplices.join(", ")]);
  if (record.leak) facts.push(["Leak", `${record.leak.leak}: ${record.leak.explanation}`]);
  const checks = record.judgement?.attempts.at(-1)?.checks ?? [];
  const rows = record.evidence
    .map((row) => `<tr><td>${escape(row.label)}</td><td>${escape(row.result)}</td><td><code>${row.order.map(escape).join(" → ")}</code></td></tr>`)
    .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mafia CI case ${escape(record.caseId)} (${escape(input.night)})</title>
<style>${STYLE}</style>
</head>
<body>
<h1>Case ${escape(record.caseId)}</h1>
<p>Night of ${escape(input.night)}. The test that failed was innocent. The guilty one passed.</p>
<table>
${facts.map(([k, v]) => `<tr><th>${escape(k)}</th><td>${escape(v)}</td></tr>`).join("\n")}
</table>
${record.reason ? `<h2>Why</h2>\n<pre>${escape(record.reason)}</pre>\n` : ""}${record.notes?.length ? `<h2>Notes</h2>\n<ul>\n${record.notes.map((note) => `<li>${escape(note)}</li>`).join("\n")}\n</ul>\n` : ""}<h2>The suspect list shrinking</h2>
${shrinkSection(input.shrink)}
<h2>Evidence</h2>
<table>
<tr><th>experiment</th><th>victim</th><th>order</th></tr>
${rows}
</table>
${checks.length ? `<h2>Verification</h2>\n<table>\n<tr><th>check</th><th>result</th><th>detail</th></tr>\n${checks.map((c) => `<tr><td>${escape(c.name)}</td><td>${c.pass ? "pass" : "fail"}</td><td>${escape(c.detail)}</td></tr>`).join("\n")}\n</table>` : ""}
<h2>Repair</h2>
${diffSection(input.diff)}
<h2>Pull request and gate</h2>
${links(record, input.target)}
</body>
</html>
`;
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

/**
 * Writes `runs/<night>/cases/<id>.html` for each case record; returns the paths written. `fileNames`
 * (caseId → file name, the Gazette's safe-id map) names each page; without it the id is the name.
 */
export function writeEvidencePages(
  paths: NightPaths,
  night: string,
  records: readonly CaseRecord[],
  targets: Readonly<Record<string, PrTarget>> = DEFAULT_TARGETS,
  fileNames?: ReadonlyMap<string, string>,
): string[] {
  const experiments = readRecords(join(paths.stateDir, "experiments.jsonl")) as ExperimentFact[];
  return records.map((record) => {
    const name = fileNames?.get(record.caseId);
    const file = name ? join(paths.runsDir, night, "cases", name) : evidencePagePath(paths.runsDir, night, record.caseId);
    const diff = judgedDiff(record);
    const html = renderEvidencePage({
      record,
      night,
      shrink: suspectShrink(record, experiments),
      ...(diff === undefined ? {} : { diff }),
      ...(targets[record.caseId] ? { target: targets[record.caseId] } : {}),
    });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, html);
    renameSync(`${file}.tmp`, file);
    return file;
  });
}
