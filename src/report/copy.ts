/**
 * The Gazette's copy desk: pure functions that turn recorded facts into short, friendly words.
 * No I/O, no model, nothing interpolated that the caller did not pass in.
 */
import type { GazetteCounts } from "./gazette.js";

export interface VerdictCopy {
  /** The short label for lists. */
  label: string;
  /** The sentence for the case file. */
  explanation: string;
}

const EXACT: Readonly<Record<string, VerdictCopy>> = {
  "verified-locally:no-gate": {
    label: "Verified locally · No gate",
    explanation: "The repair passed local checks. No quality gate verified it. Review the change by hand.",
  },
  "repair-rejected:fresh-orders": { label: "Repair rejected", explanation: "A new test order exposed a failure." },
  "repair-rejected:full-suite": { label: "Repair rejected", explanation: "The full suite still had failures beyond the allowed baseline." },
  "inconclusive:no-repro": { label: "Inconclusive", explanation: "The evidence didn't establish a reliable cause. Review the recorded orders." },
  "no victims": { label: "No victim found", explanation: "No order-dependent failure surfaced in the orders tested." },
  "skipped: fewer than two tests: no order to shuffle": {
    label: "Skipped · Too few tests",
    explanation: "Changing the order takes at least two tests.",
  },
  failed: { label: "Run failed", explanation: "The run stopped before a verdict." },
  proven: {
    label: "Culprit proven",
    explanation: "Running the identified tests first caused the victim to fail. No final repair decision was recorded.",
  },
  repaired: {
    label: "Repair passed the gate",
    explanation: "The repair passed verification and the quality gate. Check the pull request for review status.",
  },
  "repair-rejected:integrity": { label: "Repair rejected", explanation: "The patch broke a repair rule." },
  "repair-rejected:repro-before": { label: "Repair rejected", explanation: "The original failure didn't repeat consistently before the patch." },
  "repair-rejected:repro-after": { label: "Repair rejected", explanation: "The failing sequence still had a failure after the patch." },
  "repair-rejected:alone": { label: "Repair rejected", explanation: "A test failed on its own after the patch." },
  "repair-rejected:reverse": { label: "Repair rejected", explanation: "A test failed when the victim ran first after the patch." },
  "repair-rejected:gate": { label: "Repair rejected", explanation: "SonarQube rejected the change." },
  "repair-rejected:gate-none": { label: "Repair rejected", explanation: "SonarQube returned no gate result for the pull request." },
  "inconclusive:not-OD": { label: "Inconclusive", explanation: "The test sometimes failed on its own. Order alone can't explain it." },
  brittle: { label: "Fails on its own", explanation: "The test failed every time it ran alone. This falls outside the order investigation." },
  open: { label: "Unfinished", explanation: "No verdict was recorded before this report was filed." },
};

/** Prefix rows, most specific first. */
const PREFIXES: readonly (readonly [string, VerdictCopy])[] = [
  ["repair-rejected:tirion-", { label: "Repair rejected", explanation: "The repair attempt ended without a usable patch." }],
  ["repair-rejected", { label: "Repair rejected", explanation: "The proposed change didn't pass review." }],
  ["inconclusive", { label: "Inconclusive", explanation: "The investigation ended without a proven culprit." }],
  [
    "skipped: won't install",
    { label: "Installation failed", explanation: "Setup stopped before testing. Check dependencies and the install log if available." },
  ],
  [
    "skipped: won't collect",
    { label: "Collection failed", explanation: "The runner couldn't collect the tests. Check imports and test configuration." },
  ],
  ["skipped: no suspects", { label: "Skipped · No suspects", explanation: "No candidate was passed to the investigator." }],
];

/** Drops trailing `.,;:` (a linear scan, no regex). */
function trimPunctuation(text: string): string {
  let end = text.length;
  while (end > 0 && ".,;:".includes(text.charAt(end - 1))) end--;
  return text.slice(0, end);
}

const UNKNOWN: VerdictCopy = { label: "Verdict unavailable", explanation: "Review the available record." };

const sentence = (text: string) => {
  const t = trimPunctuation(collapse(text));
  return t ? `${t.charAt(0).toUpperCase()}${t.slice(1)}.` : "";
};

/** The friendly label and explanation of a verdict token (exact match first, then prefixes). */
export function verdictCopy(verdict: string | undefined): VerdictCopy {
  if (!verdict) return UNKNOWN;
  const exact = EXACT[verdict];
  if (exact && Object.hasOwn(EXACT, verdict)) return exact;
  for (const [prefix, copy] of PREFIXES) if (verdict.startsWith(prefix)) return copy;
  if (verdict.startsWith("skipped:")) {
    const supplied = sentence(stripControls(verdict.slice("skipped:".length)));
    return { label: "Investigation skipped", explanation: supplied ? cap(supplied, MAX_REASON) : "The investigation didn't run." };
  }
  return UNKNOWN;
}

/** "Label (token)" for headings, or the label alone when the token is missing. */
export function verdictHeading(verdict: string | undefined): string {
  const { label } = verdictCopy(verdict);
  return verdict ? `${label} (${verdict})` : label;
}

// ---------------------------------------------------------------- offline lead

const WORDS = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
/** A count that opens a sentence: One through Nine as words, digits otherwise. */
const opening = (n: number) => WORDS[n] ?? String(n);
const noun = (n: number, singular: string, plural = `${singular}s`) => (n === 1 ? singular : plural);
const known = (n: number | undefined): n is number => typeof n === "number" && Number.isFinite(n);

/** Most outcome sentences the lead carries; the full ledger is printed below it. */
const MAX_OUTCOMES = 3;

export interface Lead {
  headline: string;
  intro: string;
}

/**
 * The offline headline and intro (handoff §3, rules 1–6), chosen without a model. `verdicts`, when
 * given, lets the intro say that every case had no victim.
 */
export function offlineLead(counts: Partial<GazetteCounts> | undefined, verdicts?: readonly string[]): Lead {
  const n = counts ?? {};
  if (n.cases === 0) return { headline: "A quiet desk at dawn.", intro: "No cases were recorded overnight." };
  return { headline: headlineOf(n), intro: introOf(n, verdicts) };
}

function headlineOf(n: Partial<GazetteCounts>): string {
  if (known(n.proven) && n.proven > 0) return `By dawn, ${n.proven} ${noun(n.proven, "case", "cases")} had a culprit.`;
  if (known(n.cases) && n.cases > 0) {
    if (n.unfinished === n.cases) return "Dawn came before a verdict.";
    if (n.skippedInstalls === n.cases) return "The night ended before the tests could tell their story.";
  }
  return n.proven === 0 ? "Daybreak, and no culprit proven." : "The night shift files its report.";
}

function openingOf(n: Partial<GazetteCounts>): string {
  const experiments = known(n.experiments) ? `${n.experiments} ${noun(n.experiments, "experiment")}` : undefined;
  const cases = known(n.cases) ? `${n.cases} ${noun(n.cases, "case")}` : undefined;
  if (experiments && cases) return `The night shift ran ${experiments} across ${cases}.`;
  if (cases) return `The night shift logged ${cases}.`;
  if (experiments) return `The night shift ran ${experiments}.`;
  return "Here's what the night shift recorded.";
}

function introOf(n: Partial<GazetteCounts>, verdicts?: readonly string[]): string {
  type Outcome = { key: keyof GazetteCounts; one: string; many: string };
  const rows: Outcome[] = [
    { key: "repaired", one: "repair passed the quality gate.", many: "repairs passed the quality gate." },
    { key: "verifiedLocally", one: "repair passed locally without a quality gate.", many: "repairs passed locally without a quality gate." },
    { key: "rejected", one: "repair was rejected.", many: "repairs were rejected." },
    { key: "unfinished", one: "run ended without a verdict.", many: "runs ended without a verdict." },
    { key: "skippedInstalls", one: "installation failed.", many: "installations failed." },
    { key: "inconclusive", one: "investigation was inconclusive.", many: "investigations were inconclusive." },
  ];
  const outcomes: string[] = [];
  let previous: keyof GazetteCounts | undefined;
  for (const row of rows) {
    const value = n[row.key];
    if (!known(value) || value <= 0) continue;
    const shortened = row.key === "rejected" && previous === "verifiedLocally";
    const rest = shortened ? (value === 1 ? "was rejected." : "were rejected.") : value === 1 ? row.one : row.many;
    outcomes.push(`${opening(value)} ${rest}`);
    previous = row.key;
  }
  const parts = [openingOf(n), ...outcomes.slice(0, MAX_OUTCOMES)];
  if (verdicts?.length && verdicts.every((v) => v === "no victims")) parts.push("No order-dependent failures surfaced in the orders tested.");
  return parts.join(" ");
}

// ---------------------------------------------------------------- test names and orders

/**
 * Short names for test ids: the final `::` segment, widened (class, then path) only until no other
 * distinct id in `among` shares it. Parameters are kept. Returns one name per id, in order.
 */
export function shortTestName(ids: readonly string[], among: readonly string[] = ids): string[] {
  const universe = [...new Set([...among, ...ids])];
  const parts = new Map(universe.map((id) => [id, id.split("::")]));
  const suffix = (id: string, k: number) => (parts.get(id) ?? [id]).slice(-k).join("::");
  const cache = new Map<number, Map<string, number>>();
  const holders = (k: number) => {
    let counts = cache.get(k);
    if (!counts) {
      counts = new Map();
      for (const id of universe) counts.set(suffix(id, k), (counts.get(suffix(id, k)) ?? 0) + 1);
      cache.set(k, counts);
    }
    return counts;
  };
  return ids.map((id) => {
    const segments = parts.get(id)?.length ?? 1;
    for (let k = 1; k < segments; k++) {
      const name = suffix(id, k);
      if (name && holders(k).get(name) === 1) return name;
    }
    return id;
  });
}

/**
 * One line for a recorded order: short names for up to three tests, otherwise
 * "Original order · N tests · <result>". `among` widens short names against other ids of the case.
 */
export function orderSummary(order: readonly string[], result: string, among: readonly string[] = order): string {
  if (order.length > 3) return `Original order · ${order.length} tests · ${result}`;
  if (!order.length) return `No tests recorded · ${result}`;
  return `${shortTestName(order, among).join(" → ")} · ${result}`;
}

// ---------------------------------------------------------------- reasons

export const MAX_REASON = 120;

const collapse = (text: string) => text.split(/\s+/).filter(Boolean).join(" ");
const cap = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

/** Drops ANSI escape sequences and other control characters (newlines and tabs survive). */
function stripControls(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 27) {
      const next = text[i + 1];
      if (next === "[") {
        // CSI: parameters and intermediates, then one final byte in @–~.
        i += 2;
        while (i < text.length && !(text.charCodeAt(i) >= 0x40 && text.charCodeAt(i) <= 0x7e)) i++;
      } else if (next === "]") {
        // OSC: up to BEL or ESC \.
        i += 2;
        while (i < text.length && text.charCodeAt(i) !== 7 && !(text.charCodeAt(i) === 27 && text[i + 1] === "\\")) i++;
        if (text.charCodeAt(i) === 27) i++;
      } else {
        i++;
      }
      continue;
    }
    if (code === 9) out += " ";
    else if (code === 10 || code >= 32) out += text.charAt(i);
  }
  return out;
}

/** Trimmed, non-empty lines, without pytest's leading `E` marker. */
function linesOf(text: string): string[] {
  return stripControls(text.replace(/\r\n?/g, "\n"))
    .split("\n")
    .map((line) => {
      const t = line.trim();
      return t === "E" ? "" : t.startsWith("E ") ? t.slice(2).trim() : t;
    })
    .filter(Boolean);
}

/** A traceback frame or decoration rather than a message. */
function isFrame(line: string): boolean {
  if (line.startsWith("Traceback (most recent call last)") || line.startsWith('File "')) return true;
  if (/^[\w./\\-]+:\d+: in /.test(line)) return true;
  return [...line].every((ch) => ch === "^" || ch === "~" || ch === " ");
}

const EXCEPTION_SUFFIXES = ["Error", "Exception", "Failure"];
function namesException(line: string): boolean {
  return line
    .split(/[^\w.]+/)
    .some((token) => EXCEPTION_SUFFIXES.some((suffix) => token.endsWith(suffix) && token.split(".").at(-1) !== suffix));
}

/** The module of "No module named 'x'" anywhere in the line, if any. */
function missingModule(line: string): string | undefined {
  const marker = "No module named ";
  const at = line.indexOf(marker);
  if (at < 0) return undefined;
  const rest = line.slice(at + marker.length).trim();
  const quote = rest.charAt(0);
  const name = quote === "'" || quote === '"' ? rest.slice(1, rest.indexOf(quote, 1) > 0 ? rest.indexOf(quote, 1) : undefined) : rest.split(" ")[0];
  const clean = trimPunctuation(name ?? "");
  return clean || undefined;
}

/** The first meaningful line of a free-text failure (traceback-aware), or "". */
function messageOf(text: string): { module?: string; line: string } {
  const lines = linesOf(text);
  for (let i = lines.length - 1; i >= 0; i--) {
    const module = missingModule(lines[i] as string);
    if (module) return { module, line: lines[i] as string };
  }
  for (let i = lines.length - 1; i >= 0; i--) if (namesException(lines[i] as string)) return { line: lines[i] as string };
  for (let i = lines.length - 1; i >= 0; i--) if (!isFrame(lines[i] as string)) return { line: lines[i] as string };
  return { line: "" };
}

/** Stage prefixes written by the runner (`test collection failed (exit 4): …`). */
const STAGES: readonly (readonly [string, string])[] = [
  ["test collection failed", "Collection stopped."],
  ["install failed", "Installation failed."],
];

/** Check names the judge writes as `<check>: <detail>`. */
const CHECKS: Readonly<Record<string, string>> = {
  "fresh-orders": "Fresh orders",
  "full-suite": "Full suite",
  integrity: "Integrity",
  alone: "Alone",
  reverse: "Reverse order",
  "repro-before": "Before the patch",
  "repro-after": "After the patch",
  gate: "Quality gate",
  tirion: "Repair attempt",
};

const afterColon = (text: string) => {
  const at = text.indexOf(": ");
  return at < 0 ? "" : text.slice(at + 2);
};

function listNames(ids: readonly string[], max = 3): string {
  const names = shortTestName(ids);
  return names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : names.join(", ");
}

function freshOrders(detail: string): string | undefined {
  const line = collapse(detail);
  if (!line.startsWith("seed ")) return undefined;
  const seed = line.slice(5, line.indexOf(":") > 0 ? line.indexOf(":") : undefined).trim();
  let tests = afterColon(line);
  if (tests.endsWith(" failed")) tests = tests.slice(0, -" failed".length);
  const ids = tests.split(", ").map((t) => t.trim()).filter(Boolean);
  if (!seed || !ids.length) return undefined;
  return `Fresh orders, seed ${seed}: ${listNames(ids)} failed.`;
}

function fullSuite(detail: string): string | undefined {
  const entries = collapse(detail).split("; ").map((e) => e.trim());
  const take = (prefix: string) => entries.filter((e) => e.startsWith(prefix)).map((e) => e.slice(prefix.length).trim());
  const fresh = take("new failure: ");
  const still = take("still failing: ");
  if (!fresh.length && !still.length) return undefined;
  const parts: string[] = [];
  if (fresh.length) parts.push(`${fresh.length} new ${noun(fresh.length, "failure")} (${listNames(fresh)})`);
  if (still.length) parts.push(`${still.length} still failing (${listNames(still)})`);
  return `Full suite: ${parts.join("; ")}.`;
}

function generic(text: string, stage?: string): string {
  const { module, line } = messageOf(text);
  if (module) return [stage, `Python couldn't find ${module}.`].filter(Boolean).join(" ");
  const message = collapse(line);
  return [stage, stage ? capitalise(message) : message].filter(Boolean).join(" ");
}

const capitalise = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** One plain sentence: a capital first letter and closing punctuation. */
function asSentence(text: string): string {
  const t = collapse(text);
  if (!t) return t;
  return capitalise(".!?…".includes(t.charAt(t.length - 1)) ? t : `${t}.`);
}

/** `target repo <owner/repo> does not exist: …` (the judge's missing PR target), as a sentence. */
function missingTarget(text: string): string | undefined {
  const prefix = "target repo ";
  const marker = " does not exist";
  if (!text.startsWith(prefix)) return undefined;
  const end = text.indexOf(marker);
  const repo = end > prefix.length ? text.slice(prefix.length, end).trim() : "";
  return repo && !repo.includes(" ") ? `No pull request: the target repo ${repo} doesn't exist.` : undefined;
}

/**
 * One readable line (≤ 120 characters) for a recorded reason: known check and stage prefixes first,
 * then the most specific message of a traceback ("No module named …", an exception line, the last
 * substantive line). `fallback` (e.g. the friendly verdict) is used when nothing meaningful is left.
 */
export function shortReason(text: string | undefined, fallback = ""): string {
  const clean = linesOf(text ?? "").join("\n");
  if (!clean) return cap(collapse(fallback), MAX_REASON);
  const lower = clean.toLowerCase();
  let short = missingTarget(clean);
  for (const [prefix, stage] of short === undefined ? STAGES : []) {
    if (lower.startsWith(prefix)) {
      short = generic(afterColon(clean), stage);
      break;
    }
  }
  if (short === undefined) {
    const colon = clean.indexOf(": ");
    const check = colon > 0 ? clean.slice(0, colon) : "";
    const label = Object.hasOwn(CHECKS, check) ? CHECKS[check] : undefined;
    if (label) {
      const detail = clean.slice(colon + 2);
      short =
        (check === "fresh-orders" ? freshOrders(detail) : check === "full-suite" ? fullSuite(detail) : undefined) ??
        `${label}: ${generic(detail)}`;
    }
  }
  short ??= generic(clean);
  return cap(asSentence(short) || collapse(fallback), MAX_REASON);
}

// ---------------------------------------------------------------- leaks

export const LEAK_NOT_CLASSIFIED = "Leak not classified";

const LEAK_KINDS: Readonly<Record<string, string>> = {
  cwd: "working directory",
  env: "environment",
  mock: "mock",
  global: "global state",
  time: "clock",
  file: "file",
  other: "other state",
};

/**
 * The leak as a possible mechanism (handoff §4): the kind in words plus its explanation, or
 * "Leak not classified" when classification was skipped (its configuration note is dropped).
 */
export function leakCopy(leak: string | undefined, explanation?: string): string | undefined {
  if (!leak) return undefined;
  if (leak.startsWith("skipped")) return LEAK_NOT_CLASSIFIED;
  const kind = Object.hasOwn(LEAK_KINDS, leak) ? (LEAK_KINDS[leak] as string) : leak;
  return oneLine(`${kind}${explanation ? `: ${explanation}` : ""}`);
}

/** The leak's kind in plain words ("working directory"), or undefined when none was classified. */
export function leakKind(leak: string | undefined): string | undefined {
  if (!leak || leak.startsWith("skipped")) return undefined;
  return Object.hasOwn(LEAK_KINDS, leak) ? (LEAK_KINDS[leak] as string) : oneLine(leak);
}

/** Collapses any text to one line (no list item may hold multi-line text). */
export function oneLine(text: string): string {
  return collapse(stripControls(text));
}
