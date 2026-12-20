import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultAssetsDir, renderGazettePage } from "../../src/report/gazette-page.js";
import { smokeFacts } from "./smoke-fixture.js";

/**
 * No eyebrows and no hairline text on the report pages: the two stylesheets (the front page's inline
 * CSS and assets/report/case.css) never uppercase or letter-space text, and print nothing smaller
 * than 15px or thinner than 400, except the text typeset on the art, which scales with the plate.
 */

/** Text typeset on the art: the case file's pages and stamp, the wall's notes, the ✓ in a found pin. */
const ART = [/^#mc014 \.book(?:[\s.>:]|$)/, /^#mc014 \.note(?:[\s.>:]|$)/, /^\.wall \.note(?:[\s.>:]|$)/, /^#mc014 \.found \.pin:before$/];
const MIN_PX = 15;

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
          const small = unit === "px" ? n < MIN_PX : unit === "em" || unit === "rem" || unit === "%" ? n < (unit === "%" ? 94 : 0.94) : true;
          if (small) problems.push(`size: ${where}`);
        }
      }
      const weight = weightOf(property, value);
      if (weight !== undefined && weight < 400 && !art) problems.push(`weight: ${where}`);
    }
  }
  return problems;
}

const gazetteCss = () => {
  const html = renderGazettePage(smokeFacts());
  return html.slice(html.indexOf("<style>") + "<style>".length, html.indexOf("</style>"));
};
const caseCss = () => readFileSync(join(defaultAssetsDir(), "case.css"), "utf8");

describe("report typography: no eyebrows, no hairline text", () => {
  it("finds the problems it guards against", () => {
    const css = `
      .a{text-transform:uppercase}
      .b{letter-spacing:.06em}
      .c{font:500 13px/1.4 var(--mono)}
      @media(max-width:440px){.d{font-size:11px}}
      @container (max-width:580px){.e{font-size:1.2cqw}}
      .f{font-weight:300}
      .g{font:bold 11px/13px sans-serif}
      #mc014 .book .bk-say{font:1.3cqw/1.45 var(--mono)}
      .h{font:400 16px/1.5 var(--sans);letter-spacing:.01em}
      @keyframes k{from{opacity:0}to{opacity:1}}`;
    expect(typographyProblems(css).map((p) => p.slice(0, p.indexOf(" {")))).toEqual([
      "uppercase: .a",
      "letter-spacing: .b",
      "size: .c",
      "size: .d",
      "size: .e",
      "weight: .f",
      "size: .g",
    ]);
  });

  it("reads every rule of both stylesheets", () => {
    expect(cssRules(gazetteCss()).length).toBeGreaterThan(60);
    expect(cssRules(caseCss()).length).toBeGreaterThan(150);
  });

  it("the front page's CSS has no uppercase, no letter-spacing and no text under 15px", () => {
    expect(typographyProblems(gazetteCss())).toEqual([]);
  });

  it("the case page's CSS has none either, outside the text typeset on the art", () => {
    expect(typographyProblems(caseCss())).toEqual([]);
  });
});
