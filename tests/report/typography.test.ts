import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { renderCasePage } from "../../src/report/case-page.js";
import { renderGazettePage } from "../../src/report/gazette-page.js";
import { CC_PROSE, writeCcNight } from "./cookiecutter-night.js";
import { smokeFacts } from "./smoke-fixture.js";

/**
 * The newspaper's type rules on both pages (A1 and the case pages, one stylesheet): no uppercase,
 * no tracked letter-spacing, no sans-serif, nothing smaller than the mockup's 13px or thinner than
 * 400. Container-relative sizes (cqw) scale with the sheet and are the mockup's display sizes.
 */

/** Not reading text: footnote markers (superscripts) and the hidden separator of the phone edition line. */
const ART = [/^sup$/, /^\.edition i:nth-child\(4\)$/];
const MIN_PX = 13;

interface Rule {
  selectors: string[];
  declarations: [property: string, value: string][];
}

/** The style rules of a stylesheet, those inside @media and @container included; @font-face and @keyframes skipped. */
function cssRules(css: string): Rule[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  let i = 0;
  const block = (depth: number): void => {
    while (i < source.length) {
      const open = source.indexOf("{", i);
      const close = source.indexOf("}", i);
      if (close !== -1 && (open === -1 || close < open)) {
        i = close + 1;
        if (depth > 0) return;
        continue;
      }
      if (open === -1) return;
      const prelude = source.slice(i, open).trim();
      i = open + 1;
      if (/^@(media|container|supports)\b/.test(prelude)) {
        block(depth + 1);
      } else if (prelude.startsWith("@")) {
        skip();
      } else {
        const end = source.indexOf("}", i);
        const body = source.slice(i, end);
        i = end + 1;
        rules.push({
          selectors: prelude.split(",").map((s) => s.trim().replace(/\s+/g, " ")),
          declarations: body
            .split(";")
            .map((d) => d.trim())
            .filter((d) => d.includes(":"))
            .map((d) => [d.slice(0, d.indexOf(":")).trim().toLowerCase(), d.slice(d.indexOf(":") + 1).trim()]),
        });
      }
    }
  };
  /** Skips one already-opened block, nested blocks (keyframes) included. */
  const skip = () => {
    for (let depth = 1; i < source.length && depth > 0; i++) {
      if (source[i] === "{") depth++;
      else if (source[i] === "}") depth--;
    }
  };
  block(0);
  return rules;
}

/** The font size a `font-size` or `font` value sets, as [number, unit]; clamp() counts its minimum. */
function sizeOf(property: string, value: string): [number, string] | undefined {
  const v = value.replace(/!important/, "").trim();
  if (property === "font-size") {
    const m = /^(?:clamp\(\s*)?((?:\d+(?:\.\d+)?|\.\d+))(px|cqw|cqi|em|rem|vw|%)/.exec(v);
    return m ? [Number(m[1]), m[2] as string] : undefined;
  }
  // `font` shorthand: the first length, before an optional /line-height.
  const m = /(?:^|\s)(?:clamp\(\s*)?((?:\d+(?:\.\d+)?|\.\d+))(px|cqw|cqi|em|rem|vw|%)(?=[\s/,]|$)/.exec(v);
  return m ? [Number(m[1]), m[2] as string] : undefined;
}

/** The weight a `font-weight` or `font` value sets, when it names one. */
function weightOf(property: string, value: string): number | undefined {
  const words = value.replace(/!important/, "").trim().split(/\s+/);
  const named: Record<string, number> = { normal: 400, bold: 700, lighter: 300, bolder: 700 };
  const read = (word: string) => (/^\d+$/.test(word) ? Number(word) : named[word]);
  if (property === "font-weight") return read(words[0] as string);
  if (property !== "font") return undefined;
  for (const word of words) {
    if (/^(?:\d+(?:\.\d+)?|\.\d+)(px|cqw|cqi|em|rem|vw|%)/.test(word) || word.startsWith("clamp(")) return undefined;
    const weight = read(word);
    if (weight !== undefined) return weight;
  }
  return undefined;
}

/** Every eyebrow or hairline declaration of a stylesheet, as "selector { property: value }". */
function typographyProblems(css: string): string[] {
  const problems: string[] = [];
  for (const rule of cssRules(css)) {
    const art = rule.selectors.every((s) => ART.some((pattern) => pattern.test(s)));
    for (const [property, value] of rule.declarations) {
      const where = `${rule.selectors.join(",")} { ${property}: ${value} }`;
      if (property === "text-transform" && /uppercase/i.test(value)) problems.push(`uppercase: ${where}`);
      if (property === "letter-spacing") {
        const m = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(em|px|rem)?/.exec(value);
        const amount = m ? Number(m[1]) * (m[2] === "px" || m[2] === undefined ? 1 / 16 : 1) : 0;
        if (amount > 0.01) problems.push(`letter-spacing: ${where}`);
      }
      if (property === "font" || property === "font-size") {
        const size = sizeOf(property, value);
        if (size && !art) {
          const [n, unit] = size;
          const small = unit === "px" ? n < MIN_PX : unit === "em" || unit === "rem" || unit === "%" ? n < (unit === "%" ? 94 : 0.94) : unit !== "cqw" && unit !== "cqi";
          if (small) problems.push(`size: ${where}`);
        }
      }
      const weight = weightOf(property, value);
      if (weight !== undefined && weight < 400 && !art) problems.push(`weight: ${where}`);
    }
  }
  return problems;
}

const ROOT = mkdtempSync(join(tmpdir(), "typography-"));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const styleOf = (html: string) => html.slice(html.indexOf("<style>") + "<style>".length, html.indexOf("</style>"));
/** Both cookiecutter pages, with and without prose, and every smoke page. */
const pages = (() => {
  const out: string[] = [];
  for (const [name, prose] of [["offline", undefined], ["prose", CC_PROSE]] as const) {
    const night = writeCcNight(join(ROOT, name), prose);
    out.push(readFileSync(join(night, "index.html"), "utf8"), readFileSync(join(night, "cases", "cookiecutter.html"), "utf8"));
  }
  const facts = smokeFacts();
  out.push(renderGazettePage(facts), ...facts.cases.map((c) => renderCasePage({ case: c, night: facts.night })));
  return out;
})();

/** The text of elements that read as all-caps labels ("FRONT PAGE", "CASE #1"); acronyms alone are fine. */
function capsLabels(html: string): string[] {
  // Text between tags, outside code and the patch (code keeps its own case).
  const texts: string[] = [];
  let skip = 0;
  for (const part of html.slice(html.indexOf("<body>")).split("<")) {
    const close = part.indexOf(">");
    const tag = close < 0 ? "" : part.slice(0, close);
    if (/^(?:pre|code)\b/.test(tag)) skip++;
    if (/^\/(?:pre|code)\b/.test(tag)) skip--;
    const text = part.slice(close + 1).trim();
    if (!skip && text) texts.push(text);
  }
  const ACRONYMS = new Set(["JSON", "PR", "CI", "AI"]);
  return texts.filter((t) => {
    const letters = t.replace(/[^A-Za-z]/g, "");
    return letters.length >= 4 && !/[a-z]/.test(t) && !ACRONYMS.has(t);
  });
}

describe("report typography: a newspaper, not a poster", () => {
  it("finds the problems it guards against", () => {
    const css = `
      .a{text-transform:uppercase}
      .b{letter-spacing:.06em}
      .c{font:500 12px/1.4 var(--mono)}
      @media(max-width:440px){.d{font-size:11px}}
      @container (max-width:580px){.e{font-size:5.8cqw}}
      .f{font-weight:300}
      .g{font:bold 11px/13px serif}
      sup{font:500 .52em var(--body)}
      .h{font:400 16px/1.5 var(--body);letter-spacing:-.008em}
      @keyframes k{from{opacity:0}to{opacity:1}}`;
    expect(typographyProblems(css).map((p) => p.slice(0, p.indexOf(" {")))).toEqual([
      "uppercase: .a",
      "letter-spacing: .b",
      "size: .c",
      "size: .d",
      "weight: .f",
      "size: .g",
    ]);
    expect(capsLabels("<body><b>CASE #1</b><a>JSON</a><span>FRONT PAGE</span><p>Mafia CI Edition</p></body>")).toEqual(["CASE #1", "FRONT PAGE"]);
  });

  it("reads every rule of the stylesheet", () => {
    expect(cssRules(styleOf(pages[0] as string)).length).toBeGreaterThan(100);
  });

  it("has no uppercase, no tracked letters and no text under 13px", () => {
    for (const html of pages) expect(typographyProblems(styleOf(html))).toEqual([]);
  });

  it("sets every family in a serif or Courier Prime: no sans-serif anywhere", () => {
    for (const html of pages) {
      const css = styleOf(html);
      expect(css).not.toMatch(/sans-serif|system-ui|Helvetica|Arial|Plex|Luckiest/i);
      for (const [, family] of css.matchAll(/font-family:([^;}]+)/g)) expect(family).toMatch(/Chomsky|Newsreader|Source Serif 4|Courier Prime/);
      expect(css).toContain("--body:\"Source Serif 4\",Georgia,serif");
      expect(css).toContain("--display:Newsreader,Georgia,serif");
      expect(css).toContain("font:400 9.55cqw/1.06 Chomsky,serif");
    }
  });

  it("has no all-caps label element", () => {
    for (const html of pages) expect(capsLabels(html)).toEqual([]);
  });

  it("prints photos in black and white on the paper, with no duotone, halftone or tilted stamp", () => {
    const css = styleOf(pages[0] as string);
    expect(css).toContain(".photo img,.cat img{display:block;width:100%;height:auto;filter:grayscale(1) contrast(1.15) brightness(1.05);mix-blend-mode:multiply}");
    expect(css).not.toMatch(/rotate\(|duotone|halftone/i);
  });
});
