/**
 * The illustrated case page (handoff §4–§6, §8): one static document with four anchored views,
 * Office → Evidence wall → Case file → Replay. Every fact is HTML in document flow over text-free
 * plates; the small inline script only switches scenes and steps the replay. No network, no sound.
 */
import type { EvidenceRow } from "../detective/investigate.js";
import type { CaseRecord } from "../workflow/night.js";
import { LEAK_NOT_CLASSIFIED, leakCopy, orderSummary, shortReason, shortTestName, verdictCopy } from "./copy.js";
import { escapeHtml as esc, isProven, nightDate, parseResult, proofOf, repoName, safeExternalUrl, type Proof } from "./gazette-page.js";
import type { GazetteCase, GazetteCounts } from "./gazette.js";

export interface CasePageInput {
  case: GazetteCase;
  night: string;
  /** The night's counts, for the office clock (whole night). */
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
interface Spot {
  box: Box;
  label: string;
  href: string;
  lead?: boolean;
}

const pos = ([l, t, w, h]: Box) => `left:${l}%;top:${t}%;width:${w}%;height:${h}%`;
const code = (value: string) => `<code>${esc(value)}</code>`;
const joinHtml = (parts: readonly string[]) =>
  parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) as string}`;
const external = (url: string, text: string) =>
  `<a href="${esc(url)}" rel="external noopener noreferrer">${esc(text)} <span class="ext">↗ opens online</span></a>`;

/** A plate with its pins (pins duplicate the guide's links; the guide is the keyboard path). */
function plate(cls: string, src: string, alt: string, spots: readonly Spot[], overlay = "", lazy = true): string {
  const pins = spots
    .map((s) => `<a class="pin${s.lead ? " lead" : ""}" href="${esc(s.href)}" style="${pos(s.box)}" tabindex="-1" aria-hidden="true"><span>${esc(s.label)}</span></a>`)
    .join("");
  return `<div class="plate ${cls}"><img src="${src}" width="1672" height="941" alt="${esc(alt)}"${lazy ? ' loading="lazy"' : ""}>${overlay}${pins}</div>`;
}

function guide(label: string, spots: readonly Spot[]): string {
  const items = spots.map((s) => `<li><a href="${esc(s.href)}"${s.lead ? ' class="lead"' : ""}>${esc(s.label)}</a></li>`);
  return `<nav class="guide" aria-label="${esc(label)}"><ul>${items.join("")}</ul></nav>`;
}

/** Text bounds of the wall's four notes, with the characters each fits on one line. */
const NOTES = {
  left: [[10.6, 31, 12.2, 5], 14],
  right: [[67.7, 25, 11.6, 5], 13],
  centre: [[48.4, 49, 11.4, 8], 13],
  result: [[70.1, 33.6, 8.7, 4], 10],
} as const satisfies Record<string, readonly [Box, number]>;

/** A wall note, omitted when empty or too long for its paper (the legend below has it in full). */
function note(key: keyof typeof NOTES, label: string): string {
  const [box, fits] = NOTES[key];
  return label && label.length <= fits ? `<b class="note" style="${pos(box)}">${esc(label)}</b>` : "";
}

const THREAD =
  '<svg class="thread" viewBox="0 0 1672 941" preserveAspectRatio="none" aria-hidden="true" focusable="false"><polyline points="389,323 798,499 1012,505 1142,442 1194,294" fill="none" stroke="#beff46" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>';

/** "failed in f of r runs", or undefined when the result is not such a fraction. */
function runs(result: string): string | undefined {
  const parsed = parseResult(result);
  return parsed ? `failed in ${parsed.failures} of ${parsed.runs} ${parsed.runs === 1 ? "run" : "runs"}` : undefined;
}
const resultOf = (row: EvidenceRow) => row.result?.trim() || "Result unavailable";
const outcome = (who: string, row: EvidenceRow) => {
  const r = runs(row.result ?? "");
  return r ? `${who} ${r}.` : `${who}: ${esc(resultOf(row))}.`;
};

/** The row's display label: proof roles for a proof, otherwise neutral words without accusation. */
function rowLabel(row: EvidenceRow, proof: Proof | undefined, proven: boolean): string {
  if (proof) {
    if (row === proof.alone) return "Victim alone";
    if (row === proof.original) return `Original order · ${row.order.length} tests`;
    if (row === proof.reduced) return `${proof.culprits.length === 1 ? "Culprit" : "Culprits"} then victim · ${row.order.length} tests`;
    if (row === proof.reverse) return `Victim first · ${row.order.length} tests`;
  }
  if (row.label === "alone") return "Alone";
  if (row.label === "reverse") return "Control";
  if (row.label === "pair") return proven ? "Pair · another test then the victim" : "Pair";
  if (row.label === "culprit→victim") return "Recorded order";
  return "Observation";
}

const gateWords = (gate: string | undefined) =>
  gate === "OK" ? "Gate passed" : gate === "ERROR" ? "Gate failed" : gate === "NONE" ? "No result" : "Gate status unavailable";

/** The illustrated case page: a complete static HTML document. */
export function renderCasePage(input: CasePageInput): string {
  const c = input.case;
  const copy = verdictCopy(c.verdict);
  const proven = isProven(c);
  const contradictory = c.verdict === "proven" && !proven;
  const proof = proofOf(c);
  const inconclusive = c.verdict.startsWith("inconclusive");
  const stopped = c.verdict === "failed" || c.verdict === "open";
  const rows = c.evidence;
  const hasWall = rows.length > 0 && (proven || inconclusive);
  const hasReplay = rows.length > 0;
  const ids = [...(c.victim ? [c.victim] : []), ...c.culprits, ...c.accomplices, ...rows.flatMap((r) => r.order)];
  const short = (tests: readonly string[]) => shortTestName(tests, ids);
  const name = c.caseId || "Unnamed case";
  const date = nightDate(input.night);
  const reasons = c.reasons.map((r) => shortReason(r, copy.label)).filter(Boolean);
  const setup = input.record?.reason && !c.reasons.length ? shortReason(input.record.reason, copy.label) : undefined;
  const leak = leakCopy(c.leak, c.leakExplanation);
  const repo = safeExternalUrl(c.repo);
  const where = [repoName(c.repo) ?? (c.repo || undefined), c.commit ? c.commit.slice(0, 7) : undefined].filter(Boolean).join(" · ");
  const victimHtml = c.victim ? code(short([c.victim])[0] as string) : "";
  const culpritsHtml = joinHtml(short(c.culprits).map(code));
  const status = [`<strong class="${tone(c.verdict)}">${esc(copy.label)}</strong>`];
  if (contradictory) status.push("Proof reported · Pair details unavailable.");
  else if (proven && c.verdict !== "proven") status.push("Culprit proven");

  // ------------------------------------------------ office
  const cta: Spot = proven && hasWall
    ? { box: [9, 20, 26, 38], label: "Investigate the order", href: "#wall", lead: true }
    : inconclusive && hasWall
      ? { box: [9, 20, 26, 38], label: "Inspect observations", href: "#wall", lead: true }
      : { box: [38, 60, 13, 10], label: stopped || c.verdict.startsWith("skipped") ? "See why it stopped" : "Read finding", href: "#file", lead: true };
  const office: Spot[] = [cta];
  if (cta.href !== "#file") office.push({ box: [38, 60, 13, 10], label: "Open the case file", href: "#file" });
  if (reasons.length || setup) office.push({ box: [29, 58, 8, 10], label: "Reasons", href: "#file-finding" });
  const clock = input.counts && (input.counts.crashRecoveries !== undefined || input.counts.repeated !== undefined);
  if (clock) office.push({ box: [19, 3, 13, 16], label: "Night ledger", href: "#clock" });
  if (c.attempts > 0) office.push({ box: [37, 49, 10, 10], label: "Verification", href: "#file-repair" });
  office.push(
    { box: [83, 38, 12, 23], label: "The paperwork’s on the desk.", href: "#file" },
    { box: [77, 68, 22, 27], label: "Case register", href: "../index.html#cases" },
    { box: [40, 25, 31, 24], label: "Night overview", href: "../index.html" },
    { box: [2, 61, 12, 20], label: "Back to the Gazette", href: "../index.html" },
  );
  const parties = proven && hasWall ? `<p>Culprit ${culpritsHtml} · Victim ${victimHtml}</p>` : "";
  const officeHtml = [
    `<section id="office" class="view" aria-labelledby="office-title">`,
    `<p class="eyebrow">${esc([date?.long ?? input.night, name].filter(Boolean).join(" · "))}</p>`,
    `<h2 id="office-title">The office</h2>`,
    where ? `<p class="sub">${esc(where)}</p>` : "",
    `<div class="scene">${plate("office", "../assets/night-office.webp", "A black cat watches the lamp-lit desk in a rainy detective’s office.", office, "", false)}</div>`,
    `<div class="cta"><a class="primary" href="${cta.href}">${esc(cta.label)}</a>${parties}</div>`,
    guide("Office guide", office),
    clock
      ? `<dl id="clock" class="clock"><div><dt>Night</dt><dd>${esc(input.night)}</dd></div>${
          input.counts?.crashRecoveries !== undefined ? `<div><dt>Crash recoveries</dt><dd>${input.counts.crashRecoveries}</dd></div>` : ""
        }${input.counts?.repeated !== undefined ? `<div><dt>Repeated experiments</dt><dd>${input.counts.repeated}</dd></div>` : ""}</dl>`
      : "",
    `</section>`,
  ];

  // ------------------------------------------------ evidence wall
  const wallHtml: string[] = [];
  if (hasWall) {
    const reduced = proof?.reduced;
    const notes = proven
      ? [
          note("left", c.culprits.length === 1 ? "Culprit" : `${c.culprits.length} culprits`),
          note("centre", reduced ? `${reduced.order.length} tests` : "Evidence"),
          note("right", "Victim"),
          note("result", reduced?.result ?? ""),
        ]
      : [note("left", "Orders"), note("centre", "Unresolved"), note("right", "Observed")];
    const spots: Spot[] = [
      { box: [9, 28, 16, 10], label: proven ? "The culprit" : "Orders", href: proven ? "#file-parties" : "#observations" },
      { box: [66, 22, 15, 10], label: proven ? "The victim" : "Observed tests", href: proven ? "#file-parties" : "#observations" },
      { box: [47, 46, 15, 14], label: "The order", href: "#replay", lead: true },
      ...(proven && reduced ? [{ box: [68, 32, 13, 8] as Box, label: "The result", href: "#replay" }] : []),
      { box: [19, 14, 38, 15], label: "Replay the record", href: "#replay" },
      { box: [16, 60, 25, 18], label: "All orders", href: "#observations" },
      { box: [67, 56, 9, 16], label: "The finding", href: "#file-finding" },
      ...(reasons.length ? [{ box: [0, 79, 14, 14] as Box, label: "Reasons", href: "#file-finding" }] : []),
      { box: [77, 76, 21, 20], label: "Open the case file", href: "#file" },
    ];
    let legend: string;
    if (proven) {
      const result = reduced ? ` ${esc(rowLabel(reduced, proof, true))}: ${esc(resultOf(reduced))}.` : "";
      const leakLine = leak ? ` ${esc(leak === LEAK_NOT_CLASSIFIED ? "No leak classification was recorded." : `Possible mechanism: ${leak}.`)}` : "";
      legend = `${c.culprits.length === 1 ? "Culprit" : "Culprits"} ${culpritsHtml} → victim ${victimHtml}.${result}${leakLine}`;
    } else {
      const observed = [...new Set(rows.flatMap((r) => r.order))];
      legend = `Recorded orders; the cause is unresolved. Observed: ${joinHtml(short(observed.slice(0, 6)).map(code))}${observed.length > 6 ? ` and ${observed.length - 6} more` : ""}.`;
    }
    wallHtml.push(
      `<section id="wall" class="view" aria-labelledby="wall-title">`,
      `<h2 id="wall-title">Evidence wall</h2>`,
      `<div class="scene">${plate("wall", "../assets/wall.webp", "Pinned photographs and notes connected by thread.", spots, `${notes.join("")}${proven ? THREAD : ""}`)}</div>`,
      `<p class="legend">${legend}</p>`,
      guide("Evidence wall guide", spots),
      `</section>`,
    );
  }

  // ------------------------------------------------ case file
  const evidenceSummary: string[] = [];
  if (proof) {
    for (const row of [proof.alone, proof.original, proof.reduced, proof.reverse]) {
      if (row) evidenceSummary.push(`<li><span>${esc(rowLabel(row, proof, true))}</span> <code>${esc(resultOf(row))}</code></li>`);
    }
  } else {
    for (const row of rows.slice(0, 4)) evidenceSummary.push(`<li><span>${esc(rowLabel(row, undefined, proven))}</span> <code>${esc(resultOf(row))}</code></li>`);
  }
  const left: string[] = [
    `<h3>Identity</h3>`,
    `<p><b>${esc(name)}</b>${c.commit ? ` · <code>${esc(c.commit.slice(0, 7))}</code>` : ""}${repoName(c.repo) ? `<br>${esc(repoName(c.repo) as string)}` : ""}<br>Night ${esc(input.night)}</p>`,
  ];
  if (proven) {
    left.push(
      `<h3 id="file-parties">Parties</h3>`,
      `<p>${c.culprits.length === 1 ? "Culprit" : "Culprits"}: ${culpritsHtml}<br>Victim: ${victimHtml}</p>`,
      c.accomplices.length ? `<p>Other tests that also triggered the failure (${c.accomplices.length})</p>` : "",
    );
  }
  left.push(`<h3>${proof || proven ? "Evidence" : "Observations"}</h3>`);
  if (evidenceSummary.length) left.push(`<ul class="facts">${evidenceSummary.join("")}</ul>`, `<p><a href="#observations">Show all ${rows.length} observations ↓</a></p>`);
  else left.push(`<p>${proven ? "No recorded orders available." : "No test orders were recorded."}</p>`);

  const right: string[] = [`<h3 id="file-finding">Finding</h3>`, `<p><b>${esc(copy.label)}</b>. ${esc(copy.explanation)}</p>`];
  if (contradictory) right.push(`<p>Proof reported · Pair details unavailable.</p>`);
  if (reasons.length) right.push(`<ul class="facts">${reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>`);
  if (setup) right.push(`<p>${esc(setup)}</p>`);
  if (leak) right.push(`<p>${esc(leak === LEAK_NOT_CLASSIFIED ? `${leak}.` : `Possible mechanism: ${leak}`)}</p>`);
  right.push(`<h3 id="file-repair">Repair</h3>`);
  if (c.attempts === 0) right.push(`<p>No repair attempted.</p>`);
  else {
    const checks = c.checks && c.checks.total > 0 ? `${c.checks.passed} of ${c.checks.total} checks passed on the last judged attempt.` : "No checks recorded.";
    right.push(`<p>Repair attempts: ${c.attempts}. ${esc(checks)}</p>`);
  }
  if (c.pr) {
    const url = safeExternalUrl(c.pr.url);
    const prText = `Pull request #${c.pr.number}`;
    right.push(`<p>${url ? external(url, prText) : esc(prText)} · ${esc(gateWords(c.gate))}${input.sonarUrl ? ` · ${external(input.sonarUrl, "SonarQube analysis")}` : ""}</p>`);
  } else if (c.attempts > 0) right.push(`<p>No pull request.</p>`);

  const fileHtml = [
    `<section id="file" class="view" aria-labelledby="file-title">`,
    `<h2 id="file-title">Case file</h2>`,
    `<div class="scene"><div class="plate book"><img src="../assets/file.webp" width="1672" height="941" alt="An open case binder under a desk lamp." loading="lazy">`,
    `<a class="pin" href="#office" style="${pos([0, 36, 9, 29])}" tabindex="-1" aria-hidden="true"><span>Back to the office</span></a>`,
    `<div class="page left">${left.filter(Boolean).join("\n")}</div>`,
    `<div class="page right">${right.join("\n")}</div>`,
    `</div></div>`,
    fullRecord(input, { proof, proven, short, name, where, repo }),
    `</section>`,
  ];

  // ------------------------------------------------ replay
  const replayHtml: string[] = [];
  if (hasReplay) {
    const steps: string[] = [];
    if (proof) {
      const v = victimHtml;
      if (proof.alone) steps.push(`<b>${esc(rowLabel(proof.alone, proof, true))}</b> Alone, ${outcome(v, proof.alone)}`);
      if (proof.original) steps.push(`<b>${esc(rowLabel(proof.original, proof, true))}</b> In the original order of ${proof.original.order.length} tests, ${outcome(v, proof.original)}`);
      steps.push(`<b>${esc(rowLabel(proof.reduced, proof, true))}</b> After ${culpritsHtml}, ${outcome(v, proof.reduced)}`);
      steps.push(`<b>${esc(rowLabel(proof.reverse, proof, true))}</b> With ${v} first, then ${culpritsHtml}, ${outcome("the victim", proof.reverse)}`);
    } else {
      let group = 0;
      const groups = rows.filter((r, i) => r.label === "alone" && i > 0).length + 1;
      rows.forEach((row, i) => {
        if (i === 0 || (row.label === "alone" && i > 0)) group++;
        const set = groups > 1 ? `Set ${group} · ` : "";
        const body = row.order.length ? orderSummary(row.order, resultOf(row), ids) : resultOf(row);
        steps.push(`<b>${esc(set + rowLabel(row, undefined, proven))}</b> ${esc(body)}`);
      });
    }
    replayHtml.push(
      `<section id="replay" class="view" aria-labelledby="replay-title">`,
      `<h2 id="replay-title">Replay the record</h2>`,
      `<p class="eyebrow">Recorded results · No tests run here</p>`,
      `<p class="muted">Each result counts failures of the observed test in the recorded runs; it does not say every other test passed.</p>`,
      `<div id="replay-controls" class="controls" hidden><button type="button" data-step="-1">Previous</button><button type="button" data-step="1">Next</button><button type="button" data-all="1" aria-pressed="false">See all results</button></div>`,
      `<ol id="replay-steps" class="steps">${steps.map((s) => `<li>${s}</li>`).join("")}</ol>`,
      `<p id="replay-live" class="sr" aria-live="polite"></p>`,
      `<p><a href="#observations">All ${rows.length} observations ↓</a></p>`,
      `</section>`,
    );
  }

  const views = [
    `<a href="#office">Office</a>`,
    hasWall ? `<a href="#wall">Evidence wall</a>` : "",
    `<a href="#file">Case file</a>`,
    hasReplay ? `<a href="#replay">Replay</a>` : "",
  ].filter(Boolean);
  const title = `Case ${name} · ${copy.label} · The Night Shift Gazette${date ? ` · ${date.short}` : ""}`;
  return [
    `<!doctype html>`,
    `<html lang="en">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<title>${esc(title)}</title>`,
    `<style>${STYLE}</style>`,
    `</head>`,
    `<body>`,
    `<a class="skip" href="#facts">Skip to the case facts</a>`,
    `<header class="bar"><a href="../index.html#cases">← Gazette</a><span class="micro">Case ${esc(name)}</span><nav class="views" aria-label="Case views">${views.join("")}</nav></header>`,
    `<main>`,
    `<div id="facts" class="summary"><h1>${esc(name)}</h1><p class="status">${status.join(" · ")}</p><p>${esc(copy.explanation)}</p></div>`,
    ...officeHtml,
    ...wallHtml,
    ...fileHtml,
    ...replayHtml,
    `</main>`,
    `<footer class="bar"><a href="../index.html#cases">Back to the Gazette</a><a href="#facts">Back to top ↑</a></footer>`,
    `<script>${SCRIPT}</script>`,
    `</body>`,
    `</html>`,
    ``,
  ]
    .filter((part, i, all) => part !== "" || i === all.length - 1)
    .join("\n");
}

function tone(verdict: string): string {
  if (verdict === "repaired" || verdict === "verified-locally:no-gate") return "ok";
  if (verdict.startsWith("repair-rejected") || verdict === "failed" || verdict === "brittle" || verdict.startsWith("skipped: won't")) return "fail";
  return "";
}

/** Below the book: full identity, full ids, every observation, diagnostics and optional enrichments. */
function fullRecord(
  input: CasePageInput,
  ctx: { proof: Proof | undefined; proven: boolean; short: (t: readonly string[]) => string[]; name: string; where: string; repo: string | undefined },
): string {
  const c = input.case;
  const out: string[] = [`<div class="record">`, `<h3>The full record</h3>`];
  const identity: [string, string][] = [["Case", esc(ctx.name)]];
  if (c.repo) identity.push(["Repository", ctx.repo ? external(ctx.repo, c.repo) : esc(c.repo)]);
  if (c.commit) identity.push(["Commit", `<code>${esc(c.commit)}</code>`]);
  identity.push(["Night", esc(input.night)]);
  out.push(`<dl class="identity">${identity.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join("")}</dl>`);
  if (ctx.proven) {
    const full = [
      ...c.culprits.map((t) => `<div><dt>${c.culprits.length === 1 ? "Culprit" : "Culprits"}</dt><dd><code>${esc(t)}</code></dd></div>`),
      `<div><dt>Victim</dt><dd><code>${esc(c.victim ?? "")}</code></dd></div>`,
    ];
    out.push(`<details><summary>Full test IDs</summary><dl class="identity">${full.join("")}</dl></details>`);
    if (c.accomplices.length) {
      out.push(
        `<details><summary>Other tests that also triggered the failure (${c.accomplices.length})</summary><ol class="ids">${c.accomplices.map((t) => `<li>${esc(t)}</li>`).join("")}</ol></details>`,
      );
    }
  }
  out.push(`<section id="observations" aria-labelledby="observations-title"><h3 id="observations-title">All ${c.evidence.length} observations</h3>`);
  if (!c.evidence.length) out.push(`<p>No recorded orders available.</p>`);
  else {
    const items = c.evidence.map((row, i) => {
      const label = rowLabel(row, ctx.proof, ctx.proven);
      const names = row.order.length && row.order.length <= 3 ? ` <span>${ctx.short(row.order).map(esc).join(" → ")}</span>` : "";
      const long =
        row.order.length > 3
          ? ` <span>${row.order.length} tests</span><details><summary>Show all ${row.order.length} tests</summary><ol class="ids">${row.order
              .map((t) => `<li>${t === c.victim ? `<mark>${esc(t)}</mark>` : esc(t)}</li>`)
              .join("")}</ol></details>`
          : "";
      return `<li id="obs-${i + 1}"><b>${esc(label)}</b> <code>${esc(resultOf(row))}</code>${names}${long}</li>`;
    });
    out.push(`<ol class="observations">${items.join("")}</ol>`);
  }
  out.push(`</section>`);

  const technical: string[] = [`<p>Verdict token: <code>${esc(c.verdict || "missing")}</code></p>`];
  for (const reason of c.reasons) technical.push(`<pre>${esc(reason.replace(/\r\n?/g, "\n"))}</pre>`);
  if (input.record?.reason) technical.push(`<pre>${esc(input.record.reason.replace(/\r\n?/g, "\n"))}</pre>`);
  if (input.record?.notes?.length) technical.push(`<ul>${input.record.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`);
  if (c.leak) technical.push(`<p>Leak classification: <code>${esc(c.leak)}</code></p>`);
  out.push(`<details><summary>Technical details</summary>${technical.join("\n")}</details>`);

  if (input.shrink?.length) {
    const max = Math.max(...input.shrink);
    const bars = input.shrink.map((n) => `<div class="shrink" style="width:${Math.max(4, Math.round((n / max) * 100))}%">${n}</div>`).join("");
    out.push(`<details><summary>How the suspect list shrank</summary><p>Suspects: ${input.shrink.join(" → ")}</p>${bars}</details>`);
  }
  const checks = input.record?.judgement?.attempts.at(-1)?.checks ?? [];
  if (checks.length) {
    const rows = checks.map((ch) => `<tr><td>${esc(ch.name)}</td><td class="${ch.pass ? "ok" : "fail"}">${ch.pass ? "pass" : "fail"}</td><td>${esc(ch.detail)}</td></tr>`);
    out.push(
      `<details><summary>Verification checks · ${checks.filter((ch) => ch.pass).length} of ${checks.length} passed</summary><table><tr><th>Check</th><th>Result</th><th>Detail</th></tr>${rows.join("")}</table></details>`,
    );
  }
  if (input.diff) {
    const lines = input.diff.split("\n").map((line) => {
      const cls = line.startsWith("+") && !line.startsWith("+++") ? "add" : line.startsWith("-") && !line.startsWith("---") ? "del" : "";
      return cls ? `<span class="${cls}">${esc(line)}</span>` : esc(line);
    });
    out.push(`<details><summary>The patch</summary><pre>${lines.join("\n")}</pre></details>`);
  }
  out.push(`<p><a href="../index.html#cases">← Back to the Gazette</a></p>`, `</div>`);
  return out.join("\n");
}

/** Scene switching and replay stepping; without it every view is a linear section. */
const SCRIPT = `(function(){var d=document;d.documentElement.classList.add("js");
var views=[].slice.call(d.querySelectorAll(".view")),links=[].slice.call(d.querySelectorAll(".views a"));
function show(focus){var id=decodeURIComponent(location.hash.slice(1)),t=id?d.getElementById(id):null,v=t&&t.closest?t.closest(".view"):null;if(!v)v=views[0];if(!v)return;
views.forEach(function(x){x.classList.toggle("current",x===v)});links.forEach(function(a){if(a.getAttribute("href")==="#"+v.id)a.setAttribute("aria-current","true");else a.removeAttribute("aria-current")});
if(focus){var h=t&&t!==v?t:v.querySelector("h2");if(h){if(!h.hasAttribute("tabindex"))h.setAttribute("tabindex","-1");h.focus()}}}
addEventListener("hashchange",function(){show(true)});show(false);
var list=d.getElementById("replay-steps"),bar=d.getElementById("replay-controls");if(!list||!bar)return;
var steps=[].slice.call(list.children),live=d.getElementById("replay-live"),i=0,all=false,prev=bar.querySelector("[data-step='-1']"),next=bar.querySelector("[data-step='1']"),every=bar.querySelector("[data-all]");
function render(announce){steps.forEach(function(s,k){s.hidden=!all&&k!==i});prev.disabled=all||i===0;next.disabled=all||i===steps.length-1;every.setAttribute("aria-pressed",String(all));if(announce&&live)live.textContent=all?"":steps[i].textContent}
bar.hidden=false;prev.onclick=function(){i=Math.max(0,i-1);render(true)};next.onclick=function(){i=Math.min(steps.length-1,i+1);render(true)};every.onclick=function(){all=!all;render(true)};render(false)})();`;

const STYLE = `
:root{color-scheme:dark;--ground:#04091c;--scene:#02061a;--status:#050b20;--panel:#071536;--ink:#050d27;--paper:#c1e2fa;--ice:#d1efff;--sky:#8bc7ff;--muted:#a7c3ef;--rule:#2a467a;--lime:#beff46;--pass:#bdff56;--fail:#ff9f97;--paper-action:#092761;--paper-focus:#1944b2;--mono:"SFMono-Regular",Consolas,"Liberation Mono",monospace}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--ground);color:var(--ice);font:15px/1.43 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;overflow-wrap:anywhere}
a{color:inherit;text-underline-offset:.2em}a:hover{color:var(--lime)}
a:focus-visible,button:focus-visible,summary:focus-visible,[tabindex="-1"]:focus-visible{outline:3px solid var(--lime);outline-offset:3px}
.skip{position:absolute;top:-100px;left:8px;padding:12px;background:var(--ground)}.skip:focus{top:8px;z-index:5}
.bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 24px;padding:0 max(4%,16px);background:var(--status);border-bottom:1px solid var(--rule);min-height:54px}
footer.bar{border:0;border-top:1px solid var(--rule)}
.bar a{display:inline-flex;align-items:center;min-height:44px;font:600 14px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.views{display:flex;flex-wrap:wrap;gap:0 16px}.views a[aria-current]{color:var(--lime)}
main{width:min(1280px,100%);margin:0 auto}
.summary,.view{padding:24px max(4%,16px)}
.view{border-top:1px solid var(--rule)}
h1,h2{margin:0 0 8px;font:750 clamp(22px,3.1vw,30px)/1.1 "Avenir Next",-apple-system,Arial,sans-serif;letter-spacing:-.04em}
h1{font-size:clamp(26px,4vw,40px)}
h3{font:700 12px/1.4 var(--mono);letter-spacing:.1em;text-transform:uppercase;margin:16px 0 6px}
p{margin:0 0 10px}
.eyebrow,.micro,dt{font:700 12px/1.4 var(--mono);letter-spacing:.1em;text-transform:uppercase;color:var(--sky)}
.sub,.muted,.ext{color:var(--muted)}.ext{font:400 12px/1.2 var(--mono)}
.ok{color:var(--pass)}.fail{color:var(--fail)}
code,.ids,.observations code{font:14px/1.5 var(--mono)}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.55 var(--mono);color:var(--muted)}
mark{background:var(--lime);color:var(--ink)}
.primary{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;background:var(--lime);color:var(--ink);font:600 14px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;text-decoration:none}
.primary:hover{background:var(--ice);color:var(--ink)}
.cta{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin:12px 0}.cta p{margin:0}
.scene{container:scene/inline-size;margin:16px 0}
.plate{position:relative;width:100%;aspect-ratio:1672/941;background:var(--scene);container-type:inline-size}
.plate img{position:absolute;inset:0;width:100%;height:100%;display:block}
.pin,.note,.thread{display:none}
.pin{position:absolute;text-decoration:none;min-width:44px;min-height:44px}
.pin:before{content:"";position:absolute;left:50%;top:50%;width:15px;height:15px;margin:-7.5px 0 0 -7.5px;border-radius:50%;background:var(--sky);border:1px solid #e3f8ff}
.pin.lead:before{background:var(--lime)}
.pin span{position:absolute;left:50%;top:calc(50% + 14px);transform:translateX(-50%);padding:5px 9px;background:#06102b;color:var(--ice);font:600 13px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;white-space:nowrap;opacity:0}
.pin:hover span{opacity:1}
.note{position:absolute;place-items:center;white-space:nowrap;overflow:hidden;color:var(--ink);font:700 1.42cqw/1 var(--mono)}
.thread{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.guide ul{display:flex;flex-wrap:wrap;gap:0 16px;list-style:none;padding:0;margin:8px 0}
.guide a{display:inline-flex;align-items:center;min-height:44px}.guide a.lead{color:var(--lime)}
.clock{display:flex;flex-wrap:wrap;gap:8px 24px;margin:8px 0}.clock dd{margin:0;font:700 14px/1.5 var(--mono)}
.legend{max-width:80ch}
.book{aspect-ratio:auto;background:none}
.book img{display:none}
.book .page{background:var(--paper);color:var(--ink);padding:16px 20px;margin-top:12px}
.book .page a{color:var(--paper-action)}.book .page a:focus-visible{outline-color:var(--paper-focus)}
.book .page h3{color:var(--paper-action)}
.facts{padding-left:18px;margin:0 0 10px}
@container scene (min-width:980px){
.pin{display:block}.note{display:grid}.thread{display:block}
.book{aspect-ratio:1672/941;background:var(--scene)}.book img{display:block}
.book .page{position:absolute;margin:0;background:none;padding:4px 8px;overflow:auto;font-size:14px}
.book .left{left:13%;top:15%;width:36%;height:71%}.book .right{left:54%;top:15%;width:34%;height:71%}
}
.record{margin-top:24px}
.identity{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px 24px;margin:0 0 12px}.identity dd{margin:0}
details{border-top:1px solid var(--rule)}
summary{min-height:44px;display:flex;align-items:center;cursor:pointer;color:var(--sky);font-weight:600}
.observations,.steps{list-style:none;padding:0;margin:0}
.observations>li,.steps>li{border-top:1px solid var(--rule);padding:10px 0}
.steps b,.observations b{display:block;font:700 12px/1.4 var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--sky)}
.ids{padding-left:3.5em}
.controls{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}
button{min-height:44px;padding:0 16px;font:600 14px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:var(--panel);color:var(--ice);border:1px solid var(--rule)}
button[aria-pressed=true]{border-color:var(--lime)}button:disabled{opacity:.5}
table{border-collapse:collapse;width:100%}td,th{border-top:1px solid var(--rule);padding:6px 8px;text-align:left;vertical-align:top}
.shrink{background:var(--fail);color:var(--ink);font:700 12px/1.6 var(--mono);padding-left:6px;margin:2px 0}
.add{color:var(--pass)}.del{color:var(--fail)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.js .view:not(.current){display:none}
@media (prefers-reduced-motion:no-preference){.js .view.current{animation:reveal .42s ease}.pin span{transition:opacity .18s}@keyframes reveal{from{opacity:0}to{opacity:1}}}
`;
