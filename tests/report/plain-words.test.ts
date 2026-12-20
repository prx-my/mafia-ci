import { describe, expect, it } from "vitest";
import { caseData, renderCasePage } from "../../src/report/case-page.js";
import { caseFileNames, renderGazettePage } from "../../src/report/gazette-page.js";
import { renderGazette } from "../../src/report/gazette.js";
import { smokeFacts } from "./smoke-fixture.js";

/** Drops scripts, styles and every "Technical details" disclosure: what a reader sees without opening the raw record. */
function visibleHtml(html: string): string {
  let out = html.replace(/<script\b[^>]*>[^]*?<\/script>/gi, "\n").replace(/<style\b[^>]*>[^]*?<\/style>/gi, "\n");
  const marker = "<details><summary>Technical details</summary>";
  for (let at = out.indexOf(marker); at >= 0; at = out.indexOf(marker)) {
    const end = out.indexOf("</details>", at);
    out = `${out.slice(0, at)}\n${out.slice(end < 0 ? out.length : end + "</details>".length)}`;
  }
  return out;
}

const decode = (text: string) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");

/** Text runs between tags, split further into sentences. */
function sentencesOf(html: string): string[] {
  // Inline tags join their text to the sentence around them; every other tag ends a run of text.
  const inline = /<\/?(?:a|b|code|em|i|mark|samp|small|span|strong|wbr)\b[^>]*>/gi;
  const runs = decode(visibleHtml(html).replace(inline, "").replace(/<[^<>]*>/g, "\n")).split("\n");
  // A run that opens with ". " is kept whole, so a stray full stop before a sentence is caught.
  return runs.flatMap((run) => (/^\s*\.\s/.test(run) ? [run] : run.split(/(?<=[.!?])\s+(?=\S)/))).map((s) => s.replace(/\s+/g, " ").replace(/^ /, "")).filter((s) => s.trim());
}

/** The words the stage script puts on screen, taken from a case page's data block. */
function stageWords(data: Record<string, unknown>): string[] {
  const words: string[] = [];
  const take = (value: unknown) => {
    if (typeof value === "string") words.push(value);
    else if (Array.isArray(value)) value.forEach(take);
    else if (value && typeof value === "object") Object.values(value).forEach(take);
  };
  const rows = data.rows as { label: string; result: string; say: string }[];
  const steps = data.steps as { label: string; say: string }[];
  take([data.explainer, data.label, data.explanation, data.sentence, data.reasons, data.leak, data.text, data.ledger, data.overview, data.shrinkLine]);
  take(rows.map((r) => [r.label, r.result, r.say]));
  take(steps.map((s) => [s.label, s.say]));
  take(Object.values(data.areas as Record<string, unknown[][]>).flatMap((areas) => areas.map((a) => a[1])));
  take((data.repair as { line: string }).line);
  return words.flatMap((w) => w.split(/(?<=[.!?])\s+(?=\S)/));
}

const BAD_OPENINGS = /^(It|They|Them|This) |^Two were/;
/** "0/1", "5 / 5": a bare count ratio (not "Pyro5 / 2ef859e", where the digits belong to names). */
const RATIO = /(?<![\w/])\d+\s*\/\s*\d+(?![\w/])/;

function problems(sentences: readonly string[]): string[] {
  return sentences.filter((s) => BAD_OPENINGS.test(s) || RATIO.test(s) || /^\.\s/.test(s));
}

describe("plain words on the rendered smoke pages", () => {
  const facts = smokeFacts();
  const pages = new Set(caseFileNames(facts.cases.map((c) => c.caseId)));

  it("the front page has no vague openings, ratios or stray full stops", () => {
    expect(problems(sentencesOf(renderGazettePage(facts, undefined, { casePages: pages, artifacts: true })))).toEqual([]);
    // In-page reports (no case pages) show the same words.
    expect(problems(sentencesOf(renderGazettePage(facts)))).toEqual([]);
  });

  it("every case page has none either, in its markup and in what its script shows", () => {
    for (const c of facts.cases) {
      const input = { case: c, night: facts.night, counts: facts.counts };
      expect(problems(sentencesOf(renderCasePage(input))), c.caseId).toEqual([]);
      expect(problems(stageWords(caseData(input))), c.caseId).toEqual([]);
    }
  });

  it("the Markdown Gazette has none either, outside its technical details", () => {
    const lines = renderGazette(facts)
      .split("\n")
      .filter((line) => !line.startsWith("<details>"));
    expect(problems(lines.flatMap((line) => line.replace(/^[-#*_ ]+/, "").split(/(?<=[.!?])\s+(?=\S)/)))).toEqual([]);
  });

  it("catches the patterns it looks for", () => {
    expect(problems(["irmen/Pyro5 · 2ef859e", "Pyro5 / 2ef859e", "Step 1 / 4"])).toEqual(["Step 1 / 4"]);
    expect(problems(sentencesOf("<p>It failed. Two were rejected. They ran.</p><p><b></b>. Then</p><code>0/1 failed</code>"))).toEqual([
      "It failed.",
      "Two were rejected.",
      "They ran.",
      ". Then",
      "0/1 failed",
    ]);
    expect(sentencesOf("<details><summary>Technical details</summary><pre>5/5 failed</pre></details><script>x = '1/1'</script>")).toEqual([]);
  });
});
