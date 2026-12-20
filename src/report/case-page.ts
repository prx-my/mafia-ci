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
    `</section>`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** The Judge's ruling: "8 of 8 passed", one sentence and every check in a disclosure. */
function judge(c: GazetteCase): string {
  const list = c.checkList ?? [];
  const passed = list.length ? list.filter((ch) => ch.pass).length : c.checks?.passed;
  const total = list.length || c.checks?.total;
  if (!total || passed === undefined) return "";
  const failed = list.filter((ch) => !ch.pass);
  const fresh = list.find((ch) => ch.name === "fresh-orders" && ch.pass);
  const orders = fresh ? /^\s*(\d+)\s*\//.exec(fresh.detail)?.[1] : undefined;
  const sentence =
    passed === total
      ? orders
        ? `All ${orders} fresh random orders finished without new failures.`
        : "Every check of the fix passed on this machine."
      : failed.length
        ? `Failed: ${joinAnd(failed.map(checkWords))}.`
        : `${total - passed} of ${total} checks failed.`;
  const items = list.map(
    (ch) => {
      const detail = ch.detail.replace(/\s+/g, " ").trim();
      const cut = Array.from(detail).length > 120 ? `${Array.from(detail).slice(0, 119).join("")}…` : detail;
      return `<li>${ch.pass ? "✓" : "✕"} ${esc(capitalise(checkWords(ch)))}${cut ? ` <i>(${esc(cut)})</i>` : ""}</li>`;
    },
  );
  return [
    `<section class="facts" aria-labelledby="judge">`,
    `<h3 id="judge">The Judge’s ruling</h3>`,
    `<h4>${passed} of ${total} passed</h4>`,
    `<p class="role">The Judge tested Tirion’s fix on this machine before anyone saw it.</p>`,
    `<p>${esc(sentence)}</p>`,
    items.length ? `<details><summary>See all ${total} local checks</summary><ol>${items.join("")}</ol></details>` : "",
    `</section>`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** The excerpt as a printed clipping, each line coloured as added or removed. */
function clipping(excerpt: string): string {
  const lines = excerpt.split("\n").map((line) => {
    const cls = line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "";
    return `<span${cls ? ` class="${cls}"` : ""}>${esc(line) || " "}</span>`;
  });
  return `<pre class="clip" aria-label="Excerpt from the patch">${lines.join("")}</pre>`;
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
    const lines = diff.split("\n").map((line) => {
      const cls = line.startsWith("+") && !line.startsWith("+++") ? "add" : line.startsWith("-") && !line.startsWith("---") ? "del" : "";
      return cls ? `<span class="${cls}">${esc(line)}</span>` : esc(line);
    });
    out.push(`<details><summary>Read the complete patch</summary><pre class="full" tabindex="0" aria-label="The complete patch">${lines.join("\n")}</pre></details>`);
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
      `<section class="story">${reasons.length ? `<p>${esc(reasons.join(" "))}</p>` : `<p>${esc(copy.explanation)}</p>`}</section>`,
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
  html.push(
    `<div class="record">`,
    `<div>`,
    people,
    detective(c, proof, names, input.shrink ?? []),
    `</div>`,
    `<aside>`,
    photo,
    ruling,
    `</aside>`,
    `</div>`,
    doctor(c, words.fix, input.diff),
  );
  const notes = footnotes(c, names, input.runData ?? false, numbered);
  if (notes) html.push(notes);
  html.push(`</article>`, `</main>`, `</body>`, `</html>`, ``);
  return html.filter((part) => part !== "").join("\n");
}
