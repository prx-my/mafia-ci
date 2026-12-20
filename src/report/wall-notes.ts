/**
 * The evidence wall's paper notes (handoff §6): their text bounds on wall.webp and the size at which
 * a test name fits them. Shared by the front page's wall and the case page's stage; the notes carry
 * only the test names with their ✓ (the test that breaks it) and × (the failing test) marks.
 */

export type Box = readonly [left: number, top: number, width: number, height: number];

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
  // Two lines: broken after an underscore (kept on the first line) or at a space (dropped).
  for (let i = 0; i < label.length - 1; i++) {
    if (label[i] === "_") widest = Math.min(widest, Math.max(i + 1, label.length - i - 1 + extra));
    else if (label[i] === " " && i > 0) widest = Math.min(widest, Math.max(i, label.length - i - 1 + extra));
  }
  const two = Number.isFinite(widest) ? Math.min(NOTE_MAX, width / (widest * GLYPH), room / (2 * LINE)) : 0;
  const size = Math.floor(Math.max(one, two) * 100) / 100;
  return size >= NOTE_MIN ? size : undefined;
}

/**
 * A wall note: the text sized to fit the note's bounds, breakable after underscores and at spaces,
 * with an optional ✓ or × mark; "" when it can't fit. `escape` escapes text for HTML.
 */
export function wallNote(key: keyof typeof NOTE_BOUNDS, label: string, mark: "check" | "x" | undefined, escape: (text: string) => string): string {
  const [l, t, w, h] = NOTE_BOUNDS[key];
  const size = fitNote(label, NOTE_BOUNDS[key], mark ? 2 : 0);
  if (size === undefined) return "";
  const glyph = mark === "check" ? `<i aria-hidden="true">✓</i>` : mark === "x" ? `<i class="x" aria-hidden="true">×</i>` : "";
  const text = label.split("_").map(escape).join("_<wbr>");
  return `<b class="note n-${key}" style="left:${l}%;top:${t}%;width:${w}%;height:${h}%;font-size:${size}cqw"><span>${text}</span>${glyph}</b>`;
}

/** The slip's plain result for the proving order: "failed every time" or "failed 2 of 5 times"; "" when unknown. */
export function slipResult(result: { failures: number; runs: number } | undefined): string {
  if (!result || result.runs <= 0) return "";
  return result.failures === result.runs ? "failed every time" : `failed ${result.failures} of ${result.runs} ${result.runs === 1 ? "time" : "times"}`;
}

/**
 * The two evidence notes of a proven case: the centre note names the leak in plain words when it was
 * classified ("changed working folder") and fits, else the proving order's length ("2 tests"); the slip
 * under the failing test's note carries that order's result.
 */
export function evidenceNotes(
  proving: { tests: number; result: { failures: number; runs: number } | undefined },
  leakKind: string | undefined,
  escape: (text: string) => string,
): string {
  const kind = leakKind?.replace(/^(?:a|an|the) /i, "") ?? "";
  const centre = (kind && fitNote(kind, NOTE_BOUNDS.centre) ? kind : "") || `${proving.tests} ${proving.tests === 1 ? "test" : "tests"}`;
  const slip = slipResult(proving.result);
  return wallNote("centre", centre, undefined, escape) + (slip ? wallNote("result", slip, undefined, escape) : "");
}
