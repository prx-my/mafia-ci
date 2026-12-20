/**
 * The case page: the prototype's immersive stage (scratch/frontend/prototype), ported with its
 * markup, classes and script, and fed by this case's facts. The shared stage CSS and JS ship once
 * per night as `assets/case.css` and `assets/case.js`; each page carries its facts as one escaped
 * JSON block, the stage markup (with the case's names typeset on the wall notes and the case file),
 * and a linear record of the same facts that shows without JavaScript.
 */
import type { EvidenceRow } from "../detective/investigate.js";
import type { CaseRecord } from "../workflow/night.js";
import { EXPLAINER, checkLabel, joinWords, leakCopy, leakKind, rowSentence, shortReason, shortTestName, verdictCopy } from "./copy.js";
import { escapeHtml as esc, isProven, nightDate, parseResult, proofOf, repoName, safeExternalUrl, slipWords, type Proof } from "./gazette-page.js";
import type { GazetteCase, GazetteCounts } from "./gazette.js";

export interface CasePageInput {
  case: GazetteCase;
  night: string;
  /** The night's counts, for the clock and the window (whole night). */
  counts?: Partial<GazetteCounts>;
  /** The matching case record (same id, repo, commit and verdict), for the optional enrichments. */
  record?: CaseRecord;
  /** Suspect counts during minimisation. */
  shrink?: readonly number[];
  /** The judged attempt's patch. */
  diff?: string;
  /** The SonarQube analysis of the case's PR, when its gate repo is known. */
  sonarUrl?: string;
}

type Box = readonly [left: number, top: number, width: number, height: number];
/** A hotspot as the stage script reads it: key, label, box (%), class, and an optional pin point inside the box (%). */
export type Area = [key: string, label: string, x: number, y: number, w: number, h: number, cls?: string, px?: number, py?: number];

/** Text bounds of the wall's four notes (handoff §6), in percent of the plate. */
export const NOTE_BOUNDS = {
  left: [10.6, 31, 12.2, 5],
  right: [67.7, 25, 11.6, 5],
  centre: [48.4, 49, 11.4, 8],
  result: [70.1, 33.6, 8.7, 4],
} as const satisfies Record<string, Box>;

/** The painted thumbtack of each wall note (x%, y%), where its pin sits, clear of the note's text. */
export const NOTE_TACKS = { left: [15.8, 28.9], right: [72.5, 22.6], centre: [53.7, 46.8] } as const;

/** Plate height per unit of width; a note's height in cqw is its percent height times this. */
const RATIO = 941 / 1672;
/** Mono glyph width (em, bold, with a margin) and note line height. */
const GLYPH = 0.62;
const LINE = 1.05;
/** The design's note size, and the smallest worth printing (≈ 5.8px on a 720px plate). */
const NOTE_MAX = 1.42;
const NOTE_MIN = 0.8;

/**
 * The note's font size in cqw: the largest (≤ 1.42) at which `label` (plus `extra` characters, e.g.
 * a ✓) fits its text bounds on one line, or on two lines broken after an underscore; undefined when
 * even that needs less than the minimum (the clue's sheet still names it).
 */
export function fitNote(label: string, box: Box, extra = 0): number | undefined {
  if (!label) return undefined;
  const [, , width, height] = box;
  const room = height * RATIO;
  const one = Math.min(NOTE_MAX, width / ((label.length + extra) * GLYPH), room / LINE);
  let widest = Infinity;
  for (let i = 0; i < label.length - 1; i++) if (label[i] === "_") widest = Math.min(widest, Math.max(i + 1, label.length - i - 1 + extra));
  const two = Number.isFinite(widest) ? Math.min(NOTE_MAX, width / (widest * GLYPH), room / (2 * LINE)) : 0;
  const size = Math.floor(Math.max(one, two) * 100) / 100;
  return size >= NOTE_MIN ? size : undefined;
}

const pos = ([l, t, w, h]: Box) => `left:${l}%;top:${t}%;width:${w}%;height:${h}%`;
const wrapAtUnderscores = (text: string) => text.split("_").map(esc).join("_<wbr>");

/** A wall note: the label sized to fit its bounds, with an optional ✓ or ×; omitted when it can't fit. */
function note(key: keyof typeof NOTE_BOUNDS, label: string, mark?: "check" | "x"): string {
  const box = NOTE_BOUNDS[key];
  const size = fitNote(label, box, mark ? 2 : 0);
  if (size === undefined) return "";
  const glyph = mark === "check" ? `<i aria-hidden="true">✓</i>` : mark === "x" ? `<i class="x" aria-hidden="true">×</i>` : "";
  return `<b class="note n-${key}" style="${pos(box)};font-size:${size}cqw"><span>${wrapAtUnderscores(label)}</span>${glyph}</b>`;
}

/** A pin point inside `box` for an absolute plate point, in percent of the box. */
const tackIn = ([x, y, w, h]: Box, [tx, ty]: readonly [number, number]): [number, number] => [
  Math.round(((tx - x) / w) * 1000) / 10,
  Math.round(((ty - y) / h) * 1000) / 10,
];
const area = (key: string, label: string, box: Box, cls = "", tack?: readonly [number, number]): Area =>
  tack ? [key, label, ...box, cls, ...tackIn(box, tack)] : cls ? [key, label, ...box, cls] : [key, label, ...box];

const resultOf = (row: EvidenceRow) => row.result?.trim() || "Result unavailable";
const resultTone = (row: EvidenceRow) => {
  const parsed = parseResult(row.result ?? "");
  return parsed ? (parsed.failures > 0 ? "fail" : "pass") : "";
};
/** The row's plain label: what was run, without blaming a test unless the case proves the cause. */
function rowLabel(row: EvidenceRow, proof: Proof | undefined, proven: boolean): string {
  if (proof) {
    if (row === proof.alone) return "On its own";
    if (row === proof.original) return `Original run of ${row.order.length} tests`;
    if (row === proof.reduced) return `Right after the ${proof.culprits.length === 1 ? "test that breaks it" : "tests that break it"}`;
    if (row === proof.reverse) return "Check: failing test first";
  }
  if (row.label === "alone") return "On its own";
  if (row.label === "reverse") return "Check: order reversed";
  if (row.label === "pair") return proven ? "Another test that also breaks it" : "Two tests in a row";
  if (row.label === "culprit→victim") return "What we ran";
  return "What we ran";
}

/** The book's small labels for the three proof rows (the page names both tests above them). */
function bookLabel(row: EvidenceRow, proof: Proof | undefined, proven: boolean): string {
  if (proof) {
    const culprit = proof.culprits.length === 1 ? "Culprit" : "Culprits";
    if (row === proof.alone) return "Victim alone";
    if (row === proof.reduced) return `${culprit} → Victim`;
    if (row === proof.reverse) return `Victim → ${culprit}`;
  }
  return rowLabel(row, proof, proven);
}

const gateWords = (gate: string | undefined) =>
  gate === "OK"
    ? "SonarQube review passed"
    : gate === "ERROR"
      ? "SonarQube review failed"
      : gate === "NONE"
        ? "No SonarQube review result"
        : "SonarQube review status unknown";

function tone(verdict: string): string {
  if (verdict === "repaired" || verdict === "verified-locally:no-gate") return "ok";
  if (verdict.startsWith("repair-rejected") || verdict === "failed" || verdict === "brittle" || verdict.startsWith("skipped: won't")) return "fail";
  return "";
}

/** Everything the page shows, derived once from the case (shared by the stage data, the plates and the JS-off record). */
function factsOf(input: CasePageInput) {
  const c = input.case;
  const copy = verdictCopy(c.verdict);
  const proven = isProven(c);
  const proof = proofOf(c);
  const inconclusive = c.verdict.startsWith("inconclusive");
  const stopped = c.verdict === "failed" || c.verdict === "open";
  const rows = c.evidence;
  const ids = [...(c.victim ? [c.victim] : []), ...c.culprits, ...c.accomplices, ...rows.flatMap((r) => r.order)];
  const short = (tests: readonly string[]) => shortTestName(tests, ids);
  const name = c.caseId || "Unnamed case";
  const culprits = short(c.culprits);
  const victim = c.victim ? (short([c.victim])[0] as string) : "";
  const reasons = c.reasons.map((r) => shortReason(r, copy.label)).filter(Boolean);
  const setup = input.record?.reason && !c.reasons.length ? shortReason(input.record.reason, copy.label) : undefined;
  const leakLine = leakCopy(c.leak, c.leakExplanation);
  /** One recorded order as a sentence about the failing test. */
  const say = (row: EvidenceRow) => rowSentence(row, ids, c.victim);
  const sha = c.commit ? c.commit.slice(0, 7) : "";
  const where = [repoName(c.repo) ?? (c.repo || undefined), sha || undefined].filter(Boolean).join(" · ");
  const hasWall = rows.length > 0 && (proven || inconclusive);
  const game = proven && hasWall;
  const proofRows = proof ? [proof.alone, proof.original, proof.reduced, proof.reverse].filter((r): r is EvidenceRow => Boolean(r)) : [];
  const culpritWords = joinWords(culprits);
  let sentence = "";
  if (proof) sentence = `${victim} fails only when ${culpritWords} ${culprits.length === 1 ? "runs" : "run"} before ${victim}.`;
  else if (c.verdict === "proven" && !proven) sentence = "A cause was reported, but the test details are missing.";
  else if (proven && !rows.length) sentence = `${victim} fails after ${culpritWords}, but no test runs were recorded.`;
  const checks = (input.record?.judgement?.attempts.at(-1)?.checks ?? []).map((ch) => ({
    name: ch.name,
    label: checkLabel(ch.name),
    pass: ch.pass,
    short: ch.pass ? "Passed." : shortReason(`${ch.name}: ${ch.detail}`, "Failed."),
    detail: ch.detail,
  }));
  const checksSentence =
    c.checks && c.checks.total > 0 ? `${c.checks.passed} of ${c.checks.total} checks passed on the last attempt.` : "No checks were recorded.";
  const repairLine = c.attempts === 0 ? "No fix was attempted." : `Tirion made ${c.attempts} fix ${c.attempts === 1 ? "attempt" : "attempts"}. ${checksSentence}`;
  const pr = c.pr && safeExternalUrl(c.pr.url) ? { number: c.pr.number, url: safeExternalUrl(c.pr.url) as string } : undefined;
  const sonar = input.sonarUrl ? safeExternalUrl(input.sonarUrl) : undefined;
  return {
    c, copy, proven, proof, inconclusive, stopped, rows, ids, short, say, name, culprits, victim, reasons, setup, leakLine, sha, where,
    hasWall, game, proofRows, culpritWords, sentence, checks, repairLine, pr, sonar,
  };
}
type Facts = ReturnType<typeof factsOf>;

// ---------------------------------------------------------------- stage data

/** The case's facts as the stage script reads them (plain strings only; the script escapes them). */
export function caseData(input: CasePageInput): Record<string, unknown> {
  const f = factsOf(input);
  const { c, proof, rows } = f;
  const date = nightDate(input.night);
  const rowData = rows.map((row) => ({
    label: rowLabel(row, proof, f.proven),
    result: slipWords(resultOf(row)),
    say: f.say(row),
    tone: resultTone(row),
    names: f.short(row.order),
    full: row.order,
    victimAt: c.victim ? row.order.lastIndexOf(c.victim) : -1,
  }));
  const index = (row: EvidenceRow | undefined) => (row ? rows.indexOf(row) : -1);
  const steps: { row: number; label: string; say: string }[] = [];
  if (proof) {
    for (const row of f.proofRows) steps.push({ row: index(row), label: rowLabel(row, proof, true), say: f.say(row) });
  } else {
    let group = 0;
    const groups = rows.filter((r, i) => r.label === "alone" && i > 0).length + 1;
    rows.forEach((row, i) => {
      if (i === 0 || row.label === "alone") group++;
      const label = `${groups > 1 ? `Round ${group} · ` : ""}${rowLabel(row, undefined, f.proven)}`;
      steps.push({ row: i, label, say: f.say(row) });
    });
  }
  const reduced = proof?.reduced;
  const alone = proof?.alone;
  const kind = leakKind(c.leak);
  const breaks = f.culprits.length === 1 ? "is the test that breaks" : "are the tests that break";
  const text = f.proven
    ? {
        suspect: [`${f.culpritWords} ${breaks} ${f.victim}.`, reduced ? f.say(reduced) : "No short run of the two tests was recorded."].join(" "),
        victim: [`${f.victim} is the failing test.`, alone ? f.say(alone) : `No run of ${f.victim} on its own was recorded.`].join(" "),
        orderTitle: kind ? `Likely cause: ${kind}` : "The order matters",
        order: "These are the recorded runs. No tests run on this page.",
        ask: `${f.victim} fails only after another test runs first. Which test breaks ${f.victim}?`,
        wrong: `${f.victim} is the failing test, not the cause. Which test ran before ${f.victim}?`,
        solved: [reduced ? f.say(reduced) : "", proof ? f.say(proof.reverse) : ""].filter(Boolean).join(" "),
      }
    : { unresolved: "No single test was proven to cause the failure. These are the recorded runs only." };
  const n = input.counts ?? {};
  const ledger: [string, string][] = [["Night of", input.night]];
  if (n.crashRecoveries !== undefined) ledger.push(["Restarts after a crash", String(n.crashRecoveries)]);
  if (n.repeated !== undefined) ledger.push(["Test runs repeated after a restart", String(n.repeated)]);
  const overview: [string, string][] = (
    [
      ["Test runs", n.experiments],
      ["Projects checked", n.cases],
      ["Causes proven", n.proven],
      ["Fixed and approved by SonarQube", n.repaired],
      ["Fixed, awaiting review", n.verifiedLocally],
      ["Fixes rejected", n.rejected],
      ["Runs that stopped early", n.unfinished],
    ] as [string, number | undefined][]
  )
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => [k, String(v)]);
  const raw = [...c.reasons, ...(input.record?.reason ? [input.record.reason] : [])].map((r) => r.replace(/\r\n?/g, "\n"));
  return {
    v: 1,
    explainer: EXPLAINER,
    name: f.name,
    night: input.night,
    nightLong: date?.long ?? input.night,
    trail: [f.name, f.copy.label].join(" · "),
    label: f.copy.label,
    explanation: f.copy.explanation,
    token: c.verdict,
    tone: tone(c.verdict),
    proven: f.proven,
    stopped: f.stopped,
    wall: f.hasWall,
    sentence: f.sentence,
    culprits: f.proven ? c.culprits.map((full, i) => ({ short: f.culprits[i], full })) : [],
    victim: f.proven && c.victim ? { short: f.victim, full: c.victim } : null,
    accomplices: f.proven ? c.accomplices.length : 0,
    clues: f.game ? ["victim", "suspect", "order"] : [],
    rows: rowData,
    proofRows: f.proofRows.map(index),
    swap: proof ? [index(proof.reduced), index(proof.reverse)] : null,
    steps,
    observed: f.proven ? [] : [...new Set(rows.flatMap((r) => f.short(r.order)))],
    reasons: [...f.reasons, ...(f.setup ? [f.setup] : [])],
    raw,
    notes: input.record?.notes ?? [],
    leak: f.leakLine ?? null,
    leakToken: c.leak ?? null,
    repair: { attempts: c.attempts, line: f.repairLine, checks: f.checks.map(({ name, label, pass, short }) => ({ name, label, pass, short })) },
    pr: f.pr ?? null,
    gate: f.pr ? gateWords(c.gate) : null,
    sonar: f.sonar ?? null,
    patch: input.diff ?? null,
    shrink: input.shrink ?? [],
    shrinkLine: input.shrink?.length ? shrinkSentence(input.shrink) : null,
    ledger,
    overview,
    text,
    areas: areasOf(f, input),
    links: { gazette: "../index.html", register: "../index.html#cases" },
    dossier: dossierHtml(f, input),
  };
}

/** The hotspots of each scene, in Tab order; only those with real data behind them (handoff §4). */
function areasOf(f: Facts, input: CasePageInput): Record<string, Area[]> {
  const hasReasons = f.reasons.length > 0 || Boolean(f.setup);
  const office: Area[] = [
    ...(f.hasWall ? [area("wall", f.proven ? "Evidence wall" : "What we ran", [9, 20, 26, 38])] : []),
    area("desk", "Open the case file", [38, 58, 13, 11]),
    ...(hasReasons ? [area("phone", "Reasons", [29, 56, 8, 11])] : []),
    area("clock", "Night totals", [19, 3, 13, 16], "low"),
    area("cat", "Pet the cat", [83, 38, 12, 23], "right"),
    area("archive", "All cases", [77, 68, 22, 27], "right"),
    area("window", "Night overview", [40, 23, 31, 27]),
    ...(f.c.attempts > 0 ? [area("lamp", "The fix", [37, 49, 10, 10])] : []),
    area("coffee", "Coffee", [51, 59, 6, 9]),
    area("door", "Back to the Gazette", [2, 61, 12, 20]),
  ];
  const wall: Area[] = [];
  if (f.hasWall && f.proven) {
    wall.push(
      area("victim", "The failing test", [64, 18, 19, 26], "", NOTE_TACKS.right),
      area("suspect", f.culprits.length > 1 ? "The tests that break it" : "The test that breaks it", [5, 22, 23, 27], "", NOTE_TACKS.left),
      area("order", "The order", [41, 42, 23, 23], "", NOTE_TACKS.centre),
      area("replay", "Replay what we ran", [14, 5, 45, 17], "low"),
      area("rows", "Everything we ran", [64, 45, 19, 18]),
      area("solve", "Name the cause", [62, 58, 20, 15]),
      ...(input.shrink?.length ? [area("min", "How the suspects were narrowed", [11, 53, 28, 31])] : []),
      ...(hasReasons ? [area("phone", "Reasons", [0, 76, 14, 14])] : []),
      area("desk", "Open the case file", [77, 76, 21, 20], "right"),
    );
  } else if (f.hasWall) {
    wall.push(
      area("rows", "What we ran", [5, 22, 23, 27], "", NOTE_TACKS.left),
      area("observed", "Tests we watched", [64, 18, 19, 26], "", NOTE_TACKS.right),
      area("unresolved", "Not proven", [41, 42, 23, 23], "", NOTE_TACKS.centre),
      area("replay", "Replay what we ran", [14, 5, 45, 17], "low"),
      ...(hasReasons ? [area("phone", "Reasons", [0, 76, 14, 14])] : []),
      area("desk", "Open the case file", [77, 76, 21, 20], "right"),
    );
  }
  const desk: Area[] = [
    ...(f.proven ? [area("suspect", "The two tests", [10, 22, 39, 15], "", [11.8, 29.5])] : []),
    ...(f.rows.length ? [area("replay", "Replay what we ran", [11, 36, 39, 29])] : []),
    ...(f.rows.length ? [area("rows", "Everything we ran", [13, 67, 34, 14], "", [11.8, 74])] : []),
    area("finding", "The finding", [52, 15, 36, 42], "", [87.6, 16]),
    area("repair", f.c.attempts ? "The fix" : "No fix attempted", [53, 61, 37, 13], "", [88, 62.5]),
    ...(input.diff ? [area("patch", "View the patch", [52, 76, 11, 11], "", [53.6, 80.8])] : []),
    ...(f.sonar ? [area("gate", "SonarQube review", [64, 76, 12, 11], "", [66.2, 80.8])] : []),
    f.pr ? area("review", `Pull request #${f.pr.number}`, [76, 75, 14, 13], "right", [83.5, 75.3]) : area("verdict", "The result", [76, 75, 14, 13], "right", [83.5, 75.3]),
    area("office", "Office", [0, 35, 9, 28]),
  ];
  return { office, ...(wall.length ? { wall } : {}), desk };
}

// ---------------------------------------------------------------- plates

const FOLDER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 6h8l2 2h10v12H2zM2 6V4h7l2 2"/></svg>';
const THREAD =
  '<svg class="web" hidden viewBox="0 0 1672 941" fill="none" aria-hidden="true"><path pathLength="1" d="M389 323L798 499L1012 505L1142 442L1194 294" stroke="#befb39" stroke-width="3"/></svg>';

/** The wall's notes: the culprit ✓, the victim ×, the short failure on the slip, the order or the leak in the centre. */
function wallType(f: Facts): string {
  if (!f.hasWall) return "";
  let notes: string[];
  if (f.proven) {
    const reduced = f.proof?.reduced;
    const kind = leakKind(f.c.leak);
    const centre = (kind && fitNote(kind, NOTE_BOUNDS.centre) ? kind : "") || (reduced ? `${reduced.order.length} tests` : "");
    notes = [
      f.culprits.length === 1 ? note("left", f.culprits[0] as string, "check") : note("left", `${f.culprits.length} culprits`, "check"),
      note("right", f.victim, "x"),
      note("result", reduced ? slipWords(resultOf(reduced)) : ""),
      note("centre", centre),
    ];
  } else {
    notes = [note("left", "What we ran"), note("right", "Tests"), note("centre", "Not proven")];
  }
  return `<div class="type wall" data-view="wall" hidden>${notes.join("")}</div>`;
}

/** The case file's two pages, laid out as book.png has them. */
function bookType(f: Facts, input: CasePageInput): string {
  const { c, proof } = f;
  const parties = f.proven
    ? [
        [f.culprits.length > 1 ? "Culprits" : "Culprit", f.culprits.join(" + ")],
        ["Victim", f.victim],
      ]
    : [
        ["Result", f.copy.label],
        ["Night of", input.night],
      ];
  const shownRows: [string, EvidenceRow][] = proof
    ? [proof.alone, proof.reduced, proof.reverse].filter((r): r is EvidenceRow => Boolean(r)).map((r) => [bookLabel(r, proof, true), r])
    : f.rows.slice(0, 3).map((r) => [bookLabel(r, undefined, f.proven), r]);
  const rowsHtml = shownRows.length
    ? shownRows
        .map(([label, r]) => `<div><span>${esc(label)}</span><b${proof && r === proof.reduced ? ' class="circled"' : ""}>${esc(slipWords(resultOf(r)))}</b></div>`)
        .join("")
    : `<div><span>No test runs were recorded.</span></div>`;
  const foot = f.reasons[0] ?? f.setup ?? (f.rows.length ? `Mafia CI recorded ${f.rows.length} test ${f.rows.length === 1 ? "run" : "runs"}.` : "");
  const title = `Case ${f.name}`;
  // Luckiest Guy runs about 0.66em per glyph; fit the title into the left page's header.
  const titleSize = Math.min(2.8, Math.floor((26 / (title.length * 0.66)) * 100) / 100);
  const notes = [...f.reasons.slice(f.reasons[0] === foot ? 1 : 0, 2), ...(f.leakLine ? [f.leakLine] : [])];
  const links = [
    input.diff ? `<span class="bk-link l-patch">View the patch ↗</span>` : "",
    f.sonar ? `<span class="bk-link l-gate">SonarQube review ↗</span>` : "",
  ].join("");
  return [
    `<div class="type book" data-view="desk" hidden>`,
    `<div class="bk-head">${FOLDER}<span class="bk-title" style="font-size:${titleSize}cqw">${esc(title)}</span>${f.where ? `<span class="bk-where">${esc(f.where)}</span>` : ""}</div>`,
    `<div class="rule r1"></div>`,
    `<div class="bk-parties">${parties.map(([k, v]) => `<span>${esc(k)}</span><span>${esc(v)}</span>`).join("")}</div>`,
    `<div class="rule r2"></div>`,
    `<div class="bk-h h-repro">${proof || f.proven ? "Reproduction" : "What we ran"}</div>`,
    `<div class="bk-rows">${rowsHtml}</div>`,
    foot ? `<div class="bk-foot">${esc(foot)}</div>` : "",
    `<div class="bk-headline">${esc(proof ? "One test breaks another." : f.copy.label)}</div>`,
    `<div class="bk-say">${esc(f.sentence || f.copy.explanation)}</div>`,
    notes.length ? `<div class="bk-notes">${notes.map(esc).join("<br>")}</div>` : "",
    `<div class="bk-h h-repair">The fix</div>`,
    `<div class="bk-repair">${esc(f.repairLine)}</div>`,
    `<div class="rule r3"></div>`,
    links,
    `<div class="bk-stamp ${tone(c.verdict)}">${esc(f.copy.label)}</div>`,
    f.pr ? `<div class="bk-pr">PR #${esc(f.pr.number)} ↗</div>` : "",
    `</div>`,
  ]
    .filter(Boolean)
    .join("");
}

/** The case file as one sheet (narrow screens): the same facts as the two pages. */
function dossierHtml(f: Facts, input: CasePageInput): string {
  const entry = (a: string, b: string) => `<div class="entry"><strong>${esc(a)}</strong><span>${b}</span></div>`;
  const out: string[] = [`<small>${esc([f.where, input.night].filter(Boolean).join(" · "))}</small>`];
  if (f.proven && f.victim && f.culprits.length) {
    out.push(entry("Failing test", `<code>${esc(f.victim)}</code>`));
    out.push(entry(f.culprits.length > 1 ? "Tests that break it" : "Test that breaks it", f.culprits.map((t) => `<code>${esc(t)}</code>`).join(" ")));
  }
  out.push(`<p><strong>${esc(f.copy.label)}.</strong> ${esc(f.sentence || f.copy.explanation)}</p>`);
  const shown = f.proof ? f.proofRows : f.rows.slice(0, 4);
  if (shown.length) out.push(`<ul class="facts">${shown.map((row) => `<li class="${resultTone(row)}">${esc(f.say(row))}</li>`).join("")}</ul>`);
  for (const reason of [...f.reasons, ...(f.setup ? [f.setup] : [])]) out.push(`<p>${esc(reason)}</p>`);
  if (f.leakLine) out.push(`<p>${esc(f.leakLine)}</p>`);
  out.push(entry("The fix", esc(f.repairLine)));
  const actions = [
    f.rows.length ? `<button type="button" data-do="replay">Replay what we ran</button>` : "",
    input.diff ? `<button type="button" data-do="patch">View the patch</button>` : "",
    f.sonar ? `<button type="button" data-do="gate">SonarQube review</button>` : "",
    f.pr ? `<button type="button" data-do="review">Pull request #${esc(f.pr.number)}</button>` : "",
  ].filter(Boolean);
  if (actions.length) out.push(`<div class="row">${actions.join("")}</div>`);
  return out.join("");
}

/** The stage markup (stage.part), with the case's plates, typeset notes and pages. */
function stageHtml(f: Facts, input: CasePageInput): string {
  return [
    `<div id="mc014" aria-label="${esc(`Mafia CI case ${f.name}`)}" hidden>`,
    `<div class="mcview">`,
    `<div class="scene">`,
    `<img class="plate" data-view="office" alt="A black cat watches the lamp-lit desk in a rainy detective’s office." src="../assets/night-office.webp">`,
    f.hasWall ? `<img class="plate" data-view="wall" hidden alt="Pinned photographs and notes connected by thread." src="../assets/wall.webp">` : "",
    `<img class="plate" data-view="desk" hidden alt="An open case binder under a desk lamp." src="../assets/file.webp">`,
    wallType(f),
    bookType(f, input),
    `<div class="vfx" aria-hidden="true"><div class="rain"></div><div class="blink"></div><div class="steam"></div><div class="steam" style="animation-delay:-1.6s"></div></div>`,
    f.hasWall && f.proven ? THREAD : "",
    `<p class="explain" data-view="office">${esc(EXPLAINER)}</p>`,
    `<div class="points"></div>`,
    `<div class="say" hidden role="status"></div>`,
    `<div class="under"></div>`,
    `</div>`,
    `<div class="overlay" hidden><section class="file" role="dialog" aria-modal="true" aria-labelledby="mcTopic"></section></div>`,
    `</div>`,
    `<div class="status">`,
    `<button class="logo" aria-label="Mafia CI · Office" data-do="office"><img alt="Mafia CI" src="../assets/title.webp"></button>`,
    `<span class="trail">${esc([f.name, f.copy.label].join(" · "))}</span>`,
    `<button class="push" data-do="guide"></button>`,
    `<span class="divider"></span>`,
    `<button data-do="marks" aria-pressed="true" aria-label="Toggle hotspots"></button>`,
    `<button data-do="audio" aria-pressed="false" aria-label="Toggle sound"></button>`,
    `</div>`,
    `</div>`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** "Narrowed 97 suspects to 1 in 7 rounds." from the recorded suspect counts. */
export function shrinkSentence(shrink: readonly number[]): string {
  const first = shrink[0] ?? 0;
  const last = shrink.at(-1) ?? 0;
  const rounds = shrink.length - 1;
  if (rounds <= 0) return `Mafia CI started with ${first} ${first === 1 ? "suspect" : "suspects"}.`;
  return `Narrowed ${first} ${first === 1 ? "suspect" : "suspects"} to ${last} in ${rounds} ${rounds === 1 ? "round" : "rounds"}.`;
}

/** JSON that cannot end its <script> element or open markup: `<`, `>`, `&` and line separators are escaped. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

// ---------------------------------------------------------------- the JS-off record

const external = (url: string, text: string) =>
  `<a href="${esc(url)}" rel="external noopener noreferrer">${esc(text)} <span class="ext">↗ opens online</span></a>`;

/** An order as chips: short names, the victim highlighted, the middle of a long order counted. */
function chips(order: readonly string[], names: readonly string[], victim: string | undefined): string {
  if (!order.length) return "";
  const chip = (i: number) => `<li${order[i] === victim ? ' class="victim"' : ""}>${esc(names[i] ?? order[i] ?? "")}</li>`;
  const shown =
    order.length <= 5
      ? order.map((_, i) => chip(i))
      : [chip(0), chip(1), chip(2), `<li class="more">… ${order.length - 4} more</li>`, chip(order.length - 1)];
  return `<ol class="chips" aria-label="Order, ${order.length} ${order.length === 1 ? "test" : "tests"}">${shown.join("")}</ol>`;
}

/** The same facts as linear sections with native disclosures, shown when the stage script doesn't run. */
function linearHtml(f: Facts, input: CasePageInput, steps: readonly { row: number; label: string; say: string }[]): string {
  const { c, proof } = f;
  const status = [`<strong class="${tone(c.verdict)}">${esc(f.copy.label)}</strong>`];
  if (f.proven && c.verdict !== "proven") status.push("Cause proven");
  const hasRows = f.rows.length > 0;
  const out: string[] = [
    `<div class="linear" id="facts">`,
    `<nav class="bar" aria-label="Case"><a href="../index.html#cases">← Gazette</a><a href="#file">Case file</a>${steps.length ? `<a href="#replay">Replay</a>` : ""}${hasRows ? `<a href="#observations">Everything we ran</a>` : ""}</nav>`,
    `<p class="explain">${esc(EXPLAINER)}</p>`,
    `<p>${status.join(" · ")}</p>`,
    `<p>${esc(f.copy.explanation)}</p>`,
  ];
  const left: string[] = [`<h3>The case</h3>`, `<p><b>${esc(f.name)}</b>${f.where ? ` · ${esc(f.where)}` : ""}<br>Night of ${esc(input.night)}</p>`];
  if (f.proven && f.victim && f.culprits.length) {
    left.push(
      `<h3>The two tests</h3>`,
      `<p>Failing test: <code>${esc(f.victim)}</code><br>${f.culprits.length === 1 ? "Test that breaks it" : "Tests that break it"}: ${f.culprits.map((t) => `<code>${esc(t)}</code>`).join(", ")}</p>`,
    );
  }
  const summary = (proof ? f.proofRows : f.rows.slice(0, 4)).map((row) => `<li>${esc(f.say(row))}</li>`);
  left.push(`<h3>What we ran</h3>`, summary.length ? `<ul class="facts">${summary.join("")}</ul>` : `<p>No test runs were recorded.</p>`);
  const right: string[] = [`<h3>Finding</h3>`, `<p><strong>${esc(f.copy.label)}.</strong> ${esc(f.sentence || f.copy.explanation)}</p>`];
  if (f.reasons.length) right.push(`<ul class="facts">${f.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>`);
  if (f.setup) right.push(`<p>${esc(f.setup)}</p>`);
  if (f.leakLine) right.push(`<p>${esc(f.leakLine)}</p>`);
  right.push(`<h3>The fix</h3>`, `<p>${esc(f.repairLine)}</p>`);
  if (f.pr) right.push(`<p>${external(f.pr.url, `Pull request #${f.pr.number}`)} · ${esc(gateWords(c.gate))}${f.sonar ? ` · ${external(f.sonar, "SonarQube review")}` : ""}</p>`);
  out.push(`<section id="file" aria-labelledby="file-title"><h2 id="file-title">Case file</h2><div class="paper">${left.join("")}</div><div class="paper">${right.join("")}</div></section>`);

  if (steps.length) {
    const items = steps.map((st) => {
      const row = f.rows[st.row] as EvidenceRow;
      return `<li><b>${esc(st.label)}</b><p>${esc(st.say)}</p>${chips(row.order, f.short(row.order), c.victim)}<p class="result ${resultTone(row) === "pass" ? "ok" : resultTone(row)}">${esc(slipWords(resultOf(row)))}</p></li>`;
    });
    out.push(
      `<section id="replay" aria-labelledby="replay-title"><h2 id="replay-title">Replay what we ran</h2><p>These are recorded results. No tests run on this page.</p><ol class="steps">${items.join("")}</ol></section>`,
    );
  }

  if (hasRows) {
    out.push(`<section id="observations" aria-labelledby="observations-title"><h2 id="observations-title">Everything we ran (${f.rows.length} ${f.rows.length === 1 ? "run" : "runs"})</h2>`);
    const items = f.rows.map((row) => {
      const long =
        row.order.length > 3
          ? `<details><summary>Show all ${row.order.length} tests</summary><ol class="ids">${row.order.map((t) => `<li>${t === c.victim ? `<mark>${esc(t)}</mark>` : esc(t)}</li>`).join("")}</ol></details>`
          : "";
      return `<li><b>${esc(rowLabel(row, proof, f.proven))}</b> ${esc(f.say(row))}${long}</li>`;
    });
    out.push(`<ol class="observations">${items.join("")}</ol>`, `</section>`);
  }

  const identity: [string, string][] = [["Case", esc(f.name)]];
  const repoUrl = safeExternalUrl(c.repo);
  if (c.repo) identity.push(["Repository", repoUrl ? external(repoUrl, c.repo) : esc(c.repo)]);
  if (c.commit) identity.push(["Commit", `<code>${esc(c.commit)}</code>`]);
  identity.push(["Night of", esc(input.night)]);
  out.push(`<h2>The full record</h2><dl class="identity">${identity.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join("")}</dl>`);
  if (f.proven && c.victim && c.culprits.length) {
    const full = [`<li>Failing test: <code>${esc(c.victim)}</code></li>`, ...c.culprits.map((t) => `<li>Test that breaks it: <code>${esc(t)}</code></li>`)];
    out.push(`<details><summary>Full test names</summary><ul class="facts">${full.join("")}</ul></details>`);
    if (c.accomplices.length) {
      out.push(`<details><summary>Other tests that also break it (${c.accomplices.length})</summary><ol class="ids">${c.accomplices.map((t) => `<li>${esc(t)}</li>`).join("")}</ol></details>`);
    }
  }
  if (input.shrink?.length) {
    const max = Math.max(...input.shrink);
    const bars = input.shrink.map((n) => `<div class="shrink" style="width:${Math.max(4, Math.round((n / max) * 100))}%">${n}</div>`).join("");
    out.push(`<details><summary>How the suspects were narrowed</summary><p>${esc(shrinkSentence(input.shrink))}</p>${bars}</details>`);
  }
  if (f.checks.length) {
    const rows = f.checks.map(
      (ch) => `<tr><td>${esc(ch.label)} <small><code>${esc(ch.name)}</code></small></td><td class="${ch.pass ? "ok" : "fail"}">${ch.pass ? "Passed" : "Failed"}</td><td>${esc(ch.short)}</td></tr>`,
    );
    out.push(`<details><summary>Checks of the fix: ${f.checks.filter((ch) => ch.pass).length} of ${f.checks.length} passed</summary><table><tr><th>Check</th><th>Result</th><th>Why</th></tr>${rows.join("")}</table></details>`);
  }
  if (input.diff) {
    const lines = input.diff.split("\n").map((line) => {
      const cls = line.startsWith("+") && !line.startsWith("+++") ? "add" : line.startsWith("-") && !line.startsWith("---") ? "del" : "";
      return cls ? `<span class="${cls}">${esc(line)}</span>` : esc(line);
    });
    out.push(`<details><summary>The fix as a patch</summary><pre>${lines.join("\n")}</pre></details>`);
  }
  const technical: string[] = [`<p>Raw verdict: <code>${esc(c.verdict || "missing")}</code></p>`];
  for (const reason of c.reasons) technical.push(`<pre>${esc(reason.replace(/\r\n?/g, "\n"))}</pre>`);
  if (input.record?.reason) technical.push(`<pre>${esc(input.record.reason.replace(/\r\n?/g, "\n"))}</pre>`);
  if (input.record?.notes?.length) technical.push(`<ul class="facts">${input.record.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`);
  if (c.leak) technical.push(`<p>Raw leak classification: <code>${esc(c.leak)}</code></p>`);
  if (f.rows.length) technical.push(`<ul class="facts">${f.rows.map((r) => `<li>${esc(r.label)}: <code>${esc(resultOf(r))}</code></li>`).join("")}</ul>`);
  for (const ch of f.checks) technical.push(`<p><code>${esc(ch.name)}</code>: ${esc(ch.detail)}</p>`);
  out.push(`<details><summary>Technical details</summary>${technical.join("\n")}</details>`);
  out.push(`<p><a href="../index.html#cases">← Back to the Gazette</a></p>`, `</div>`);
  return out.join("\n");
}

// ---------------------------------------------------------------- page

/** The case page: the stage markup, its data block and the JS-off record; CSS and JS come from ../assets/. */
export function renderCasePage(input: CasePageInput): string {
  const f = factsOf(input);
  const data = caseData(input);
  const date = nightDate(input.night);
  const title = `Case ${f.name} · ${f.copy.label} · The Night Shift Gazette${date ? ` · ${date.short}` : ""}`;
  return [
    `<!doctype html>`,
    `<html lang="en">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<title>${esc(title)}</title>`,
    `<link rel="stylesheet" href="../assets/case.css">`,
    `</head>`,
    `<body>`,
    `<a class="skip" href="#facts">Skip to the case facts</a>`,
    `<h1 class="page-title">${esc(`Case ${f.name}`)}</h1>`,
    stageHtml(f, input),
    linearHtml(f, input, data.steps as { row: number; label: string; say: string }[]),
    `<script type="application/json" id="mc-data">${scriptJson(data)}</script>`,
    `<script src="../assets/case.js" defer></script>`,
    `</body>`,
    `</html>`,
    ``,
  ].join("\n");
}
