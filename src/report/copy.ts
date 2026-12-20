/**
 * The Gazette's copy desk: pure functions that turn recorded facts into short, friendly words.
 * No I/O, no model, nothing interpolated that the caller did not pass in.
 */
import type { AloneChecks } from "../workflow/steps.js";
import type { GazetteCounts } from "./gazette.js";

/**
 * Discovery's alone runs in plain words, e.g. "4 tests failed in every order; 4 passed alone, so
 * they were investigated."
 */
export function aloneChecksSentence(a: Pick<AloneChecks, "alwaysFailing" | "checked" | "promoted" | "failedAlone" | "unchecked">): string {
  const parts = [`${a.alwaysFailing} ${a.alwaysFailing === 1 ? "test" : "tests"} failed in every order`];
  if (a.unchecked > 0) {
    parts.push(`${a.checked} ran alone; ${a.unchecked} more ${a.unchecked === 1 ? "was" : "were"} not checked (over the limit of ${a.checked} per project)`);
  }
  const promoted = a.promoted.length;
  const failed = a.failedAlone.length;
  if (promoted > 0) parts.push(`${promoted} passed alone, so ${promoted === 1 ? "it was" : "they were"} investigated`);
  if (failed > 0) {
    parts.push(`${failed} failed alone too, so ${failed === 1 ? "it is broken on its" : "they are broken on their"} own, not because of the order`);
  }
  return `${parts.join("; ")}.`;
}

export interface VerdictCopy {
  /** The short label for lists. */
  label: string;
  /** The sentence for the case file. */
  explanation: string;
}

const fix = (explanation: string): VerdictCopy => ({ label: "Fix rejected", explanation });
const notProven = (explanation: string): VerdictCopy => ({ label: "Not proven", explanation });

const EXACT: Readonly<Record<string, VerdictCopy>> = {
  "verified-locally:no-gate": {
    label: "Fixed, awaiting review",
    explanation: "Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.",
  },
  "repair-rejected:fresh-orders": fix("The fix made a test fail when the tests ran in a new random order."),
  "repair-rejected:full-suite": fix("The fix made other tests fail when the whole test suite ran."),
  "inconclusive:no-repro": notProven("The failure came and went, so no single test could be blamed."),
  "no victims": { label: "No failing test found", explanation: "Every test passed in every order we tried." },
  "skipped: fewer than two tests: no order to shuffle": {
    label: "Skipped: only one test",
    explanation: "The project has only one test, so there's no order to change.",
  },
  failed: { label: "Run failed", explanation: "The run stopped before Mafia CI reached a result." },
  proven: {
    label: "Cause proven",
    explanation: "Running one test first made the failing test fail. No decision about a fix was recorded.",
  },
  repaired: {
    label: "Fixed and approved by SonarQube",
    explanation: "The fix passed every check and the SonarQube review. Read the pull request before merging.",
  },
  "repair-rejected:integrity": fix("The fix broke one of the repair rules."),
  "repair-rejected:repro-before": fix("The failure didn't happen reliably before the fix, so the fix couldn't be tested."),
  "repair-rejected:repro-after": fix("The failing test still failed after the fix."),
  "repair-rejected:alone": fix("After the fix, a test failed when it ran on its own."),
  "repair-rejected:reverse": fix("After the fix, a test failed when the failing test ran first."),
  "repair-rejected:gate": fix("The SonarQube review rejected the fix."),
  "repair-rejected:gate-none": fix("SonarQube didn't return a review for the pull request."),
  "inconclusive:not-OD": notProven("The failing test sometimes failed on its own, so test order alone doesn't explain the failure."),
  brittle: { label: "Fails on its own", explanation: "The test failed every time it ran alone, so test order isn't the cause." },
  open: { label: "Unfinished", explanation: "The run hadn't finished when this report was written." },
};

/** Prefix rows, most specific first. */
const PREFIXES: readonly (readonly [string, VerdictCopy])[] = [
  ["repair-rejected:tirion-", fix("Tirion didn't produce a usable fix.")],
  ["repair-rejected", fix("The fix didn't pass its checks.")],
  ["inconclusive", notProven("The investigation ended without proving which test causes the failure.")],
  ["skipped: won't install", { label: "Install failed", explanation: "The project's dependencies couldn't be installed, so no tests ran." }],
  [
    "skipped: won't collect",
    { label: "Tests couldn't start", explanation: "The test runner couldn't load the tests. Check the imports and the test settings." },
  ],
  ["skipped: no suspects", { label: "Skipped: nothing to check", explanation: "No other test ran before the failing test, so there was nothing to check." }],
];

/** Drops trailing `.,;:` (a linear scan, no regex). */
function trimPunctuation(text: string): string {
  let end = text.length;
  while (end > 0 && ".,;:".includes(text.charAt(end - 1))) end--;
  return text.slice(0, end);
}

const UNKNOWN: VerdictCopy = { label: "Result unavailable", explanation: "Mafia CI has no readable result for this case." };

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
    return { label: "Skipped", explanation: supplied ? cap(`Skipped: ${supplied.charAt(0).toLowerCase()}${supplied.slice(1)}`, MAX_REASON) : "The investigation didn't run." };
  }
  return UNKNOWN;
}

/** The friendly label for headings (the raw token belongs in technical details only). */
export function verdictHeading(verdict: string | undefined): string {
  return verdictCopy(verdict).label;
}

/** The one-sentence idea of Mafia CI, for the top of the front page and the office scene. */
export const EXPLAINER_SENTENCES = [
  "Some tests only fail when another test runs before them and leaves something behind (a changed folder, a global setting, a file).",
  "Each night Mafia CI finds those pairs, proves them, and asks Tirion to fix the leak.",
] as const;
export const EXPLAINER = EXPLAINER_SENTENCES.join(" ");

// ---------------------------------------------------------------- offline lead

const noun = (n: number, singular: string, plural = `${singular}s`) => (n === 1 ? singular : plural);
const known = (n: number | undefined): n is number => typeof n === "number" && Number.isFinite(n);

/** Most outcome sentences the lead carries; the full totals are printed below it. */
const MAX_OUTCOMES = 3;

export interface Lead {
  headline: string;
  intro: string;
}

/**
 * The offline headline and intro (handoff §3, rules 1–6, in plain words), chosen without a model.
 * Every number names what it counts. `verdicts`, when given, lets the intro say that every case had
 * no failing test.
 */
export function offlineLead(counts: Partial<GazetteCounts> | undefined, verdicts?: readonly string[]): Lead {
  const n = counts ?? {};
  if (n.cases === 0) return { headline: "A quiet desk at dawn.", intro: "Mafia CI checked no projects overnight." };
  return { headline: headlineOf(n), intro: introOf(n, verdicts) };
}

function headlineOf(n: Partial<GazetteCounts>): string {
  if (known(n.proven) && n.proven > 0) return `By dawn, ${n.proven} failing ${noun(n.proven, "test")} had a proven cause.`;
  if (known(n.cases) && n.cases > 0) {
    if (n.unfinished === n.cases) return "Dawn came before any result.";
    if (n.skippedInstalls === n.cases) return "No project could be installed, so no tests ran.";
  }
  return n.proven === 0 ? "By dawn, no failing test had a proven cause." : "Here is the night's report.";
}

function openingOf(n: Partial<GazetteCounts>): string {
  const runs = known(n.experiments) ? `${n.experiments} ${noun(n.experiments, "time")}` : undefined;
  const projects = known(n.cases) ? `${n.cases} ${noun(n.cases, "project")}` : undefined;
  if (runs && projects) return `Mafia CI ran tests ${runs} across ${projects}.`;
  if (projects) return `Mafia CI checked ${projects}.`;
  if (runs) return `Mafia CI ran tests ${runs}.`;
  return "Here is what Mafia CI recorded overnight.";
}

function introOf(n: Partial<GazetteCounts>, verdicts?: readonly string[]): string {
  type Outcome = { key: keyof GazetteCounts; one: string; many: string };
  const rows: Outcome[] = [
    { key: "repaired", one: "fix passed every check and the SonarQube review.", many: "fixes passed every check and the SonarQube review." },
    {
      key: "verifiedLocally",
      one: "fix was checked on this machine and awaits SonarQube review.",
      many: "fixes were checked on this machine and await SonarQube review.",
    },
    { key: "rejected", one: "fix was rejected.", many: "fixes were rejected." },
    { key: "unfinished", one: "run stopped before reaching a result.", many: "runs stopped before reaching a result." },
    { key: "skippedInstalls", one: "project couldn't be installed.", many: "projects couldn't be installed." },
    { key: "inconclusive", one: "failure couldn't be pinned on a single test.", many: "failures couldn't be pinned on a single test." },
  ];
  const outcomes: string[] = [];
  for (const row of rows) {
    const value = n[row.key];
    if (!known(value) || value <= 0) continue;
    outcomes.push(`${value} ${value === 1 ? row.one : row.many}`);
  }
  const parts = [openingOf(n), ...outcomes.slice(0, MAX_OUTCOMES)];
  if (verdicts?.length && verdicts.every((v) => v === "no victims")) parts.push("Every test passed in every order we tried.");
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

/** Names joined as "a", "a and b" or "a, b and c". */
export function joinWords(parts: readonly string[]): string {
  return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) as string}`;
}

/** A recorded "f/r failed" as numbers, or undefined when it is not such a fraction. */
export function parseRunResult(result: string | undefined): { failures: number; runs: number } | undefined {
  const text = (result ?? "").trim();
  const slash = text.indexOf("/");
  if (slash < 1 || !text.endsWith(" failed")) return undefined;
  const failures = Number(text.slice(0, slash));
  const runs = Number(text.slice(slash + 1, -" failed".length));
  if (!Number.isInteger(failures) || !Number.isInteger(runs) || runs <= 0 || failures < 0 || failures > runs) return undefined;
  return { failures, runs };
}

/**
 * A recorded result in words: "passed 5 out of 5 times", "failed 1 out of 1 time", "failed 2 out of
 * 5 times"; a result that is not a fraction is quoted as recorded.
 */
export function resultWords(result: string | undefined): string {
  const parsed = parseRunResult(result);
  if (!parsed) return result?.trim() ? `had the recorded result "${collapse(result)}"` : "has no recorded result";
  const { failures, runs } = parsed;
  const times = noun(runs, "time");
  if (failures === 0) return `passed ${runs} out of ${runs} ${times}`;
  return `failed ${failures} out of ${runs} ${times}`;
}

/** Whether the observed test failed in any recorded run (undefined when the result is unreadable). */
export function failedAtAll(result: string | undefined): boolean | undefined {
  const parsed = parseRunResult(result);
  return parsed ? parsed.failures > 0 : undefined;
}

/**
 * One recorded order as a sentence about the observed test (the failing test when the order holds it,
 * else the last test): "test_x passed 5 out of 5 times on its own.", "… failed 1 out of 1 time right
 * after test_y.", "… passed 1 out of 1 time when it ran before test_y.", "… in the original run of 98 tests."
 */
export function rowSentence(
  row: { label?: string; order: readonly string[]; result?: string },
  among: readonly string[] = row.order,
  victim?: string,
): string {
  const order = row.order;
  const result = resultWords(row.result);
  if (!order.length) return `A run with no recorded tests ${result}.`;
  const at = victim && order.includes(victim) ? order.indexOf(victim) : order.length - 1;
  const names = shortTestName(order, among);
  const subject = names[at] as string;
  const others = names.filter((_, i) => i !== at);
  if (!others.length) return `${subject} ${result} on its own.`;
  if (at === 0) return `${subject} ${result} when it ran before ${joinWords(others)}.`;
  if (order.length <= 3) return `${subject} ${result} right after ${joinWords(others)}.`;
  return `${subject} ${result} in the original run of ${order.length} tests.`;
}

/** One line for a recorded order (kept for callers that want it without a known failing test). */
export function orderSummary(order: readonly string[], result: string, among: readonly string[] = order): string {
  return rowSentence({ order, result }, among);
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
  ["test collection failed", "The tests couldn't start"],
  ["install failed", "The project couldn't be installed"],
];

/** Check names the judge writes as `<check>: <detail>`, in plain words. */
const CHECKS: Readonly<Record<string, string>> = {
  "fresh-orders": "New random orders",
  "full-suite": "Whole test suite",
  integrity: "Repair rules",
  alone: "Each test on its own",
  reverse: "Failing test first",
  "repro-before": "Failure before the fix",
  "repro-after": "Failure after the fix",
  baseline: "Tests that already failed",
  gate: "SonarQube review",
  tirion: "Tirion's fix attempt",
};

/** A verification check's plain label ("New random orders" for `fresh-orders`); unknown names as given. */
export function checkLabel(name: string): string {
  return Object.hasOwn(CHECKS, name) ? (CHECKS[name] as string) : name;
}

const afterColon = (text: string) => {
  const at = text.indexOf(": ");
  return at < 0 ? "" : text.slice(at + 2);
};

function listNames(ids: readonly string[], max = 3): string {
  const names = shortTestName(ids);
  if (names.length <= max) return joinWords(names);
  const rest = names.length - max;
  return `${names.slice(0, max).join(", ")} and ${rest} other ${noun(rest, "test")}`;
}

function freshOrders(detail: string): string | undefined {
  const line = collapse(detail);
  if (!line.startsWith("seed ")) return undefined;
  const seed = line.slice(5, line.indexOf(":") > 0 ? line.indexOf(":") : undefined).trim();
  let tests = afterColon(line);
  if (tests.endsWith(" failed")) tests = tests.slice(0, -" failed".length);
  const ids = tests.split(", ").map((t) => t.trim()).filter(Boolean);
  if (!seed || !ids.length) return undefined;
  return `The fix made ${listNames(ids)} fail when the tests ran in a new random order (seed ${seed}).`;
}

function fullSuite(detail: string): string | undefined {
  const entries = collapse(detail).split("; ").map((e) => e.trim());
  const take = (prefix: string) => entries.filter((e) => e.startsWith(prefix)).map((e) => e.slice(prefix.length).trim());
  const fresh = take("new failure: ");
  const still = take("still failing: ");
  if (!fresh.length && !still.length) return undefined;
  const parts: string[] = [];
  if (fresh.length) parts.push(`The fix made ${fresh.length} other ${noun(fresh.length, "test")} fail: ${listNames(fresh)}.`);
  if (still.length) parts.push(`${still.length} ${noun(still.length, "test")} that failed before the fix still ${still.length === 1 ? "fails" : "fail"}: ${listNames(still)}.`);
  return parts.join(" ");
}

/** `gate: SonarQube quality gate ERROR on PR #7 (…)` and `gate: no SonarQube gate result on PR #7`. */
function gateReason(detail: string): string | undefined {
  const hash = detail.indexOf("PR #");
  const pr = hash < 0 ? "" : (detail.slice(hash + 4).split(/[^\d]/)[0] ?? "");
  const where = pr ? `pull request #${pr}` : "the pull request";
  if (detail.includes("no SonarQube gate result")) return `SonarQube didn't return a review for ${where}.`;
  if (detail.includes("gate ERROR")) return `The SonarQube review of ${where} failed.`;
  return undefined;
}

/** `tirion: the repair attempt ended <status>`. */
function tirionReason(detail: string): string | undefined {
  const prefix = "the repair attempt ended ";
  return detail.startsWith(prefix) ? `Tirion's fix attempt ended with the status "${collapse(detail.slice(prefix.length))}".` : undefined;
}

function generic(text: string, stage?: string): string {
  const { module, line } = messageOf(text);
  const missing = module ? `the Python package "${module}" isn't installed` : undefined;
  if (stage) {
    const message = missing ?? collapse(line);
    return message ? `${stage}: ${message}` : `${stage}.`;
  }
  return missing ? capitalise(`${missing}.`) : collapse(line);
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
      const known =
        check === "fresh-orders"
          ? freshOrders(detail)
          : check === "full-suite"
            ? fullSuite(detail)
            : check === "gate"
              ? gateReason(detail)
              : check === "tirion"
                ? tirionReason(detail)
                : undefined;
      short = known ?? `${label}: ${generic(detail)}`;
    }
  }
  short ??= generic(clean);
  return cap(asSentence(short) || collapse(fallback), MAX_REASON);
}

// ---------------------------------------------------------------- leaks

const LEAK_KINDS: Readonly<Record<string, string>> = {
  cwd: "a changed working folder",
  env: "a changed environment variable",
  mock: "a mock left in place",
  global: "a changed global setting",
  time: "a changed clock",
  file: "a file left behind",
  other: "something left behind by the earlier test",
};

/**
 * The leak as a likely cause (handoff §4), "Likely cause: a changed working folder (…).", or
 * undefined when no leak kind was classified (a skipped classification says nothing to a reader).
 */
export function leakCopy(leak: string | undefined, explanation?: string): string | undefined {
  const kind = leakKind(leak);
  if (!kind) return undefined;
  const why = explanation ? trimPunctuation(oneLine(explanation)) : "";
  return `Likely cause: ${kind}${why ? ` (${why})` : ""}.`;
}

/** The leak's kind in plain words ("a changed working folder"), or undefined when none was classified. */
export function leakKind(leak: string | undefined): string | undefined {
  if (!leak || leak.startsWith("skipped")) return undefined;
  return Object.hasOwn(LEAK_KINDS, leak) ? (LEAK_KINDS[leak] as string) : oneLine(leak);
}

/** Collapses any text to one line (no list item may hold multi-line text). */
export function oneLine(text: string): string {
  return collapse(stripControls(text));
}
