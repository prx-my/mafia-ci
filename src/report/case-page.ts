/**
 * Pages A2, A3, … of the web Gazette: one case per page, numbered in the night's case order, set as a
 * newspaper page (docs/design/gazette-newspaper). A proven case gets the full page: who did it and
 * who got hurt, the Detective's case, the Judge's ruling, the Doctor's save and the footnotes; any
 * other case a short page. Static and escaped: no script, no network, assets from `../assets/`.
 */
import type { EvidenceRow } from "../detective/investigate.js";
import { checkWords } from "../notify/cards.js";
import type { CaseRecord } from "../workflow/night.js";
import { shortReason, verdictCopy } from "./copy.js";
import { escapeHtml as esc, isProven, nightDate, parseResult, proofOf, repoName, safeExternalUrl, type Proof } from "./gazette-page.js";
import type { GazetteCase, GazetteCounts, GazetteProse } from "./gazette.js";
import { clockTime } from "./night-log.js";
import {
  CREASE_FILTER,
  asSentence,
  capitalise,
  caseNames,
  caseWords,
  counted,
  fixAccepted,
  fixSizeSentence,
  joinAnd,
  longDate,
  numberWord,
  paperStyle,
  repoTitle,
  statusSentence,
  theTests,
  whoSentences,
} from "./newspaper.js";

export interface CasePageInput {
  case: GazetteCase;
  night: string;
  /** The night's counts (not shown on the case page; kept for callers). */
  counts?: Partial<GazetteCounts>;
  /** The matching case record (same id, repo, commit and verdict), for the setup reason. */
  record?: CaseRecord;
  /** Suspect counts during minimisation, from the full failing prefix down to the culprits. */
  shrink?: readonly number[];
  /** The judged attempt's patch. */
  diff?: string;
  /** The SonarQube analysis of the case's PR, when its gate repo is known. */
  sonarUrl?: string;
  /** The page number: 2 for the night's first case (A2). */
  page?: number;
  /** The night's prose; the case's part is used when it passed its checks. */
  prose?: GazetteProse;
  /** Link the night's gazette.json as the run data. */
  runData?: boolean;
}

const SHA = /^[0-9a-f]{7,40}$/i;
const FRONT = "../index.html";

/** A full node id that breaks only after `/`, `::` and `_`. */
export function breakableId(id: string): string {
  return esc(id).replace(/(\/|::|_)/g, "$1<wbr>");
}

/** "✓ 5/5 passed" / "✕ 5/5 failed" for a result, with its cell class. */
function resultCell(result: string): string {
  const parsed = parseResult(result);
  if (!parsed) return `<td class="fail">${esc(result.trim() || "No result")}</td>`;
  return parsed.failures > 0
    ? `<td class="fail"><i>✕</i>${parsed.failures}/${parsed.runs} failed</td>`
    : `<td><i>✓</i>${parsed.runs}/${parsed.runs} passed</td>`;
}

/** The plain label of an evidence row, naming the tests by their plain names. */
function rowLabel(row: EvidenceRow, c: GazetteCase, names: Map<string, string>): string {
  const name = (id: string | undefined) => (id && names.get(id) ? capitalise(names.get(id) as string) : "The test");
  const victim = c.victim;
  if (row.label === "alone") return `${name(row.order[0] ?? victim)} alone`;
  if (row.label === "reverse") return `${name(row.order[0] ?? victim)} first`;
  if (row.label === "pair") return `${name(row.order[0])} first, the two alone`;
  const at = victim ? row.order.lastIndexOf(victim) : row.order.length - 1;
  const before = at >= 0 ? at : Math.max(0, row.order.length - 1);
  const named = row.order.slice(0, before).filter((id) => c.culprits.includes(id));
  const lead = named.length ? joinAnd(named.map((id) => names.get(id) as string)) : "other tests";
  if (before === named.length) return `${capitalise(lead)} first`;
  return `${capitalise(lead)} earlier, in a run of ${counted(row.order.length, "test")}`;
}

/** The check that reran the failing order after the fix, as an evidence-style result. */
function afterFix(c: GazetteCase): string | undefined {
  const check = c.checkList?.find((ch) => ch.name === "repro-after");
  const match = check ? /^\s*(\d+)\/(\d+) failed/.exec(check.detail) : null;
  return match ? `${match[1]}/${match[2]} failed` : undefined;
}

/** "Continued from Page A1." + status + one sentence about the gate and the pull request. */
function gateSentence(c: GazetteCase, sonar: string | undefined): string {
  const url = c.pr ? safeExternalUrl(c.pr.url) : undefined;
  const pr = c.pr ? (url ? `<a href="${esc(url)}" rel="external noopener noreferrer">pull request #${esc(c.pr.number)}</a>` : `pull request #${esc(c.pr.number)}`) : "";
  const review = sonar ? ` <a href="${esc(sonar)}" rel="external noopener noreferrer">Read the SonarQube review.</a>` : "";
  if (c.pr) {
    if (c.gate === "OK") return `SonarQube approved ${pr}.${review}`;
    if (c.gate === "ERROR") return `SonarQube rejected ${pr}.${review}`;
    return `${capitalise(pr)} is waiting for SonarQube.${review}`;
  }
  if (c.fix || c.verdict === "verified-locally:no-gate") return "No SonarQube gate applies here, and no pull request was sent upstream.";
  return "";
}

function folio(night: string, page: number): string {
  const date = nightDate(night);
  const line = longDate(night) ?? "The front page";
  return [
    `<div class="folio">`,
    `<span><a href="${FRONT}">${date ? `<time datetime="${esc(date.iso)}">${esc(line)}</time>` : esc(line)}</a></span>`,
    `<span class="smallplate">The Night Shift Gazette</span>`,
    `<span><b style="font-weight:400">Mafia CI Edition &nbsp; </b><strong>A${page}</strong></span>`,
    `</div>`,
  ].join("");
}

/** The footnotes: the full ids, the accomplices and the run data. */
function footnotes(c: GazetteCase, names: Map<string, string>, runData: boolean, numbered: readonly string[]): string {
  const out: string[] = [];
  const repo = repoName(c.repo);
  const sha = c.commit ? c.commit.slice(0, 7) : "";
  if (numbered.length) {
    const where = repo && SHA.test(c.commit)
      ? `<a href="https://github.com/${esc(repo)}/tree/${esc(c.commit)}" rel="external noopener noreferrer">${esc(repoTitle(c))} at ${esc(sha)}</a>`
      : esc([repoTitle(c), sha ? `at ${sha}` : ""].filter(Boolean).join(" "));
    out.push(`<p>Full test names from ${where}</p>`, `<dl>`);
    numbered.forEach((id, i) => {
      out.push(`<dt id="note-${i + 1}">${i + 1}. ${esc(capitalise(names.get(id) ?? "Test"))}</dt><dd><code>${breakableId(id)}</code></dd>`);
    });
    out.push(`</dl>`);
  }
  const tail: string[] = [];
  if (c.accomplices.length) {
    const funcs = c.accomplices.slice(0, 3).map((id) => `<code>${esc(id.split("::").at(-1) ?? id)}</code>`);
    const more = c.accomplices.length - funcs.length;
    const listed = joinAnd([...funcs, ...(more > 0 ? [`${counted(more, "other test")}`] : [])]);
    tail.push(c.accomplices.length === 1 ? `Another test, ${listed}, also triggered the failure.` : `${capitalise(counted(c.accomplices.length, "other test"))} also triggered the failure: ${listed}.`);
  }
  if (runData) tail.push(`<a href="../gazette.json">See the run data.</a>`);
  if (tail.length) out.push(`<p>${tail.join(" ")}</p>`);
  return out.length ? `<section class="names" aria-label="Footnotes">\n${out.join("\n")}\n</section>` : "";
}

/**
 * Discovery's alone runs as one plain sentence for the Detective's case ("The Detective ran three tests
 * that failed in every order on their own; one passed alone, so it became a suspect."), or "".
 */
export function aloneSentence(a: GazetteCase["aloneChecks"]): string {
  if (!a?.alwaysFailing) return "";
  if (a.checked === 0) return `${capitalise(counted(a.alwaysFailing, "test"))} failed in every order; none was run on its own.`;
  const ran = a.checked === a.alwaysFailing ? counted(a.checked, "test") : `${numberWord(a.checked)} of the ${counted(a.alwaysFailing, "test")}`;
  const parts = [`The Detective ran ${ran} that failed in every order on ${a.checked === 1 ? "its" : "their"} own`];
  const p = a.promoted.length;
  const f = a.failedAlone.length;
  if (p > 0) parts.push(`${numberWord(p)} passed alone, so ${p === 1 ? "it became a suspect" : "they became suspects"}`);
  if (f > 0) parts.push(`${numberWord(f)} failed alone too, so ${f === 1 ? "it is" : "they are"} broken whatever the order`);
  if (a.unchecked > 0) parts.push(`${numberWord(a.unchecked)} more ${a.unchecked === 1 ? "was" : "were"} over the limit and not run`);
  return `${parts.join("; ")}.`;
}

/** The Detective's case: the results table and its conclusion. */
function detective(c: GazetteCase, proof: Proof | undefined, names: Map<string, string>, shrink: readonly number[]): string {
  const repo = repoTitle(c);
  const rows = c.evidence.map((row) => `<tr><th scope="row">${esc(rowLabel(row, c, names))}</th>${resultCell(row.result)}</tr>`);
  const after = afterFix(c);
  if (after && proof) rows.push(`<tr><th scope="row"><em>After the fix</em> · ${esc(rowLabel(proof.reduced, c, names))}</th>${resultCell(after)}</tr>`);
  const reduced = proof ? parseResult(proof.reduced.result) : undefined;
  const role =
    reduced && reduced.failures === reduced.runs
      ? "The Detective reran the tests in different orders until one order always failed."
      : "The Detective reran the tests in different orders to find which one breaks the other.";
  const narrowed =
    shrink.length > 1 && (shrink[0] as number) > (shrink.at(-1) as number) ? ` It narrowed ${counted(shrink[0] as number, "suspect")} down to ${numberWord(shrink.at(-1) as number)}.` : "";
  const conclusion: string[] = [];
  const reverse = proof ? parseResult(proof.reverse.result) : undefined;
  if (reverse) conclusion.push(reverse.failures === 0 ? "Reversing the order let both tests pass." : "The failure stayed with the order reversed.");
  const fixed = after ? parseResult(after) : undefined;
  if (fixed) conclusion.push(fixed.failures === 0 ? "After the fix, both passed in the original order too." : "After the fix, the failing order still failed.");
  return [
    `<section class="evidence" aria-labelledby="detective">`,
    `<h3 id="detective">The Detective’s case</h3>`,
    `<p class="role">${esc(role + narrowed)}</p>`,
    rows.length ? `<table aria-label="${esc(`Order experiments on the ${repo} tests`)}"><tbody>${rows.join("\n")}</tbody></table>` : `<p>No test runs were recorded.</p>`,
    conclusion.length ? `<p>${esc(conclusion.join(" "))}</p>` : "",
    aloneSentence(c.aloneChecks) ? `<p>${esc(aloneSentence(c.aloneChecks))}</p>` : "",
    `</section>`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** "5/5" in a check's detail, as numbers. */
function fraction(detail: string): { n: number; of: number } | undefined {
  const match = /(?<!\d)(\d+)\s*\/\s*(\d+)/.exec(detail);
  return match ? { n: Number(match[1]), of: Number(match[2]) } : undefined;
}

/** "all 5 times", "3 of 5 times", "the one time it ran". */
const allTimes = (n: number, of: number) => (of === 1 ? "the one time it ran" : n === of ? `all ${of} times` : `${n} of ${of} times`);

/**
 * One plain sentence for a check of the fix, from its name, result and numbers: no node ids, no
 * seeds, no lists ("The pair failed all 5 times before the fix.").
 */
export function checkSentence(check: { name: string; pass: boolean; detail: string }, c?: Pick<GazetteCase, "culprits">): string {
  const pair = !c || c.culprits.length <= 1 ? "The pair" : "The failing order";
  const counts = fraction(check.detail);
  switch (check.name) {
    case "integrity":
      return check.pass ? "The patch didn’t skip or weaken any tests." : "The patch skipped or weakened a test.";
    case "repro-before":
      if (check.pass && counts && counts.of > 0) return `${pair} failed ${allTimes(counts.n, counts.of)} before the fix.`;
      return check.pass ? `${pair} failed before the fix.` : `${pair} didn’t fail reliably before the fix.`;
    case "baseline": {
      const n = /(?<!\d)(\d+)\s+failures?/.exec(check.detail)?.[1];
      if (n === undefined) return check.pass ? "The usual order was recorded before the fix." : "The usual order couldn’t be run before the fix.";
      const k = Number(n);
      return k === 0 ? "No test failed in the usual order before the fix." : `${k === 1 ? "One test" : `${k} tests`} already failed in the usual order before the fix.`;
    }
    case "repro-after": {
      const same = pair === "The pair" ? "The same pair" : "The same order";
      if (counts && counts.of > 0) {
        return counts.n === 0 ? `${same} passed ${allTimes(counts.of, counts.of)} after the fix.` : `${same} still failed ${allTimes(counts.n, counts.of)} after the fix.`;
      }
      return check.pass ? `${same} passed after the fix.` : `${same} still failed after the fix.`;
    }
    case "alone":
      return check.pass ? "The affected test passed on its own." : "A test failed on its own after the fix.";
    case "reverse":
      return check.pass ? "Both tests passed in reverse order." : "A test failed in reverse order after the fix.";
    case "full-suite":
      return check.pass ? "The full suite had no new failures." : "The full suite had new failures after the fix.";
    case "fresh-orders":
      if (counts && counts.of > 0) return `${check.pass ? "" : "Only "}${counts.n} of ${counts.of} fresh orders had no new failures.`;
      return check.pass ? "Fresh random orders had no new failures." : "Fresh random orders had new failures.";
    case "gate":
      return check.pass ? "SonarQube approved the pull request." : "SonarQube didn’t approve the pull request.";
    default:
      return `The ${checkWords(check)} check ${check.pass ? "passed" : "failed"}.`;
  }
}

/** The Judge's ruling: "8 of 8 passed", one sentence and every check, in plain sentences, in a disclosure. */
function judge(c: GazetteCase): string {
  const list = c.checkList ?? [];
  const passed = list.length ? list.filter((ch) => ch.pass).length : c.checks?.passed;
  const total = list.length || c.checks?.total;
  if (!total || passed === undefined) return "";
  const failed = list.filter((ch) => !ch.pass);
  const fresh = list.find((ch) => ch.name === "fresh-orders" && ch.pass);
  const orders = fresh ? fraction(fresh.detail)?.of : undefined;
  const base = list.find((ch) => ch.name === "baseline");
  const already = base ? Number(/(?<!\d)(\d+)\s+failures?/.exec(base.detail)?.[1] ?? 0) : 0;
  const sentence =
    passed === total
      ? orders
        ? `No new failures in ${orders} fresh random orders.${already > 0 ? ` There ${already === 1 ? "was already one failing test" : `were already ${already} failing tests`}.` : ""}`
        : "Every check of the fix passed on this machine."
      : failed.length
        ? `Failed: ${joinAnd(failed.map(checkWords))}.`
        : `${total - passed} of ${total} checks failed.`;
  const items = list.map((ch) => `<li${ch.pass ? "" : ' class="fail"'}>${esc(checkSentence(ch, c))}</li>`);
  return [
    `<section class="facts" aria-labelledby="judge">`,
    `<h3 id="judge">The Judge’s ruling</h3>`,
    `<h4>${passed} of ${total} passed</h4>`,
    `<p class="role">The Judge checked Tirion’s fix on this machine.</p>`,
    `<p>${esc(sentence)}</p>`,
    items.length ? `<details><summary>See all ${total} local checks</summary><ol role="list">${items.join("")}</ol></details>` : "",
    `</section>`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** A diff line's class: `add` for an added line, `del` for a removed one, none for context and headers. */
export function diffClass(line: string): "add" | "del" | "" {
  if (line.startsWith("+++ ") || line.startsWith("--- ")) return "";
  return line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "";
}

/** Diff lines as whole spans (long lines wrap with a hanging indent in CSS; none is cut). */
const diffSpans = (lines: readonly string[]) =>
  lines.map((line) => {
    const cls = diffClass(line);
    return `<span${cls ? ` class="${cls}"` : ""}>${esc(line) || " "}</span>`;
  });

/** The excerpt as a printed clipping, each line coloured as added or removed. */
function clipping(excerpt: string): string {
  return `<pre class="clip" aria-label="Excerpt from the patch">${diffSpans(excerpt.split("\n")).join("")}</pre>`;
}

/** The night's log: one timed line per step that ran (the machine's clock); empty without one. */
function nightLogSection(c: GazetteCase): string {
  const lines = (c.log ?? []).flatMap((line) => {
    const time = clockTime(line.at);
    return time ? [`<li><time datetime="${esc(line.at)}">${time}</time><i aria-hidden="true">·</i><span>${esc(line.text)}</span></li>`] : [];
  });
  if (!lines.length) return "";
  return [`<section class="nightlog" aria-labelledby="log">`, `<h3 id="log">The night’s log</h3>`, `<div class="plain"><ol>`, ...lines, `</ol></div>`, `</section>`].join("\n");
}

/** The Doctor's save (or why the Doctor couldn't save it). */
function doctor(c: GazetteCase, fixWords: string | undefined, diff: string | undefined): string {
  const accepted = fixAccepted(c);
  const out = [
    `<section class="repair" id="fix" aria-labelledby="doctor">`,
    `<h3 id="doctor">${accepted ? "The Doctor’s save" : "The Doctor couldn’t save it"}</h3>`,
    `<p class="role">The Doctor is Tirion, an AI coding agent that writes the fix.</p>`,
  ];
  const size = fixSizeSentence(c);
  const reason = c.reasons.map((r) => shortReason(r, "")).find(Boolean);
  const why = !accepted ? (reason ? asSentence(reason) : verdictCopy(c.verdict).explanation) : "";
  if (size && accepted) out.push(`<p>${esc([size, fixWords].filter(Boolean).join(" "))}</p>`);
  else if (c.attempts === 0 && !c.fix) out.push(`<p>No fix was attempted.</p>`);
  else out.push(`<p>${esc([size, why].filter(Boolean).join(" "))}</p>`);
  if (c.fix?.excerpt) out.push(clipping(c.fix.excerpt));
  if (diff) {
    const lines = diff.replace(/\n$/, "").split("\n");
    out.push(`<details><summary>Read the complete patch</summary><pre class="full" tabindex="0" aria-label="The complete patch">${diffSpans(lines).join("\n")}</pre></details>`);
  }
  out.push(`</section>`);
  return out.join("\n");
}

function documentHead(title: string): string[] {
  return [
    `<!doctype html>`,
    `<html lang="en">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width,initial-scale=1">`,
    `<title>${esc(title)}</title>`,
    `<style>${paperStyle("../assets/fonts/")}</style>`,
    `</head>`,
    `<body>`,
    CREASE_FILTER,
    `<main>`,
  ];
}

/** Page A<n>: one case of the night as a newspaper page; a complete static HTML document. */
export function renderCasePage(input: CasePageInput): string {
  const c = input.case;
  const page = input.page ?? 2;
  const repo = repoTitle(c);
  const date = nightDate(input.night);
  const proof = proofOf(c);
  const names = caseNames(c);
  const words = caseWords(c, input.prose);
  const title = `${words.headline} · The Night Shift Gazette${date ? ` · ${date.long}` : ""} · A${page}`;
  const html = documentHead(title);
  html.push(`<article class="sheet case" aria-label="${esc(`Page A${page}, ${repo} case file`)}">`, `<header>`, folio(input.night, page));

  if (!isProven(c) || c.verdict.startsWith("skipped")) {
    // The short page: the verdict, the reasons and the footnotes.
    const copy = verdictCopy(c.verdict);
    const reasons = [...c.reasons, ...(input.record?.reason && !c.reasons.length ? [input.record.reason] : [])]
      .map((r) => shortReason(r, copy.label))
      .filter(Boolean)
      .map(asSentence);
    html.push(
      `<div class="case-title">`,
      `<h2>${esc(`${repo}: ${copy.label.toLowerCase()}`)}</h2>`,
      `<p class="deck">${esc(copy.explanation)}</p>`,
      `<p class="continued"><a href="${FRONT}"><em>Continued from Page A1.</em></a> <strong>${esc(statusSentence(c, repo))}</strong></p>`,
      `</div>`,
      `</header>`,
      `<div class="short">`,
      `<section class="story">${reasons.length ? `<p>${esc(reasons.join(" "))}</p>` : `<p>${esc(copy.explanation)}</p>`}${aloneSentence(c.aloneChecks) ? `<p>${esc(aloneSentence(c.aloneChecks))}</p>` : ""}</section>`,
      `<figure><div class="photo"><img src="../assets/file.webp" width="1672" height="941" style="height:auto" alt="An open case binder under a desk lamp."></div><figcaption><strong>The case file.</strong> ${esc(`${repo}, ${copy.label.toLowerCase()}.`)}</figcaption></figure>`,
      `</div>`,
    );
    const ids = [...(c.victim ? [c.victim] : []), ...c.culprits];
    const notes = footnotes(c, names, input.runData ?? false, ids);
    if (notes) html.push(notes);
    html.push(`</article>`, `</main>`, `</body>`, `</html>`, ``);
    return html.join("\n");
  }

  const victim = c.victim as string;
  const sonar = input.sonarUrl ? safeExternalUrl(input.sonarUrl) : undefined;
  const gate = gateSentence(c, sonar);
  html.push(
    `<div class="case-title">`,
    `<h2>${esc(words.headline)}</h2>`,
    `<p class="deck">${esc(words.deck)}</p>`,
    `<p class="continued"><a href="${FRONT}"><em>Continued from Page A1.</em></a> <strong>${esc(statusSentence(c))}</strong>${gate ? ` ${gate}` : ""}</p>`,
    `</div>`,
    `</header>`,
  );

  // Who did it and who got hurt, footnoted to their full ids.
  const numbered = [...c.culprits, victim];
  const [didIt, gotHurt] = whoSentences(c);
  const culpritNotes = c.culprits.map((_, i) => `<a href="#note-${i + 1}">${i + 1}</a>`).join(", ");
  const victimNote = `<a href="#note-${numbered.length}">${numbered.length}</a>`;
  const people = [
    `<div class="people">`,
    `<section><h3>Who did it <sup>${culpritNotes}</sup></h3>`,
    `<span class="alias">${esc(theTests(c.culprits.map((id) => names.get(id) as string)))}</span>`,
    `<p>${esc(didIt)}</p></section>`,
    `<section><h3>Who got hurt <sup>${victimNote}</sup></h3>`,
    `<span class="alias">${esc(theTests([names.get(victim) as string]))}</span>`,
    `<p>${esc(gotHurt)}</p></section>`,
    `</div>`,
  ].join("\n");
  const culpritWords = theTests(c.culprits.map((id) => names.get(id) as string)).replace(/^The/, "the");
  const photo = `<figure><div class="photo"><img src="../assets/wall.webp" width="1672" height="941" style="height:auto" alt="A detective’s wall of photographs and notes connected by string."></div><figcaption><strong>The link.</strong> ${esc(
    `When ${culpritWords} ran first, the ${names.get(victim) as string} test failed.`,
  )}</figcaption></figure>`;
  const ruling = judge(c);
  // The sidebar floats right; the Detective's case, the night's log and the Doctor's save flow beside
  // it and take back the full width below it (one column under the 825px container breakpoint).
  html.push(
    `<div class="record">`,
    `<aside>`,
    photo,
    ruling,
    `</aside>`,
    `<div class="investigation">`,
    people,
    detective(c, proof, names, input.shrink ?? []),
    `</div>`,
    nightLogSection(c),
    doctor(c, words.fix, input.diff),
    `</div>`,
  );
  const notes = footnotes(c, names, input.runData ?? false, numbered);
  if (notes) html.push(notes);
  html.push(`</article>`, `</main>`, `</body>`, `</html>`, ``);
  return html.filter((part) => part !== "").join("\n");
}
