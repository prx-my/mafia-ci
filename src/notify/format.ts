/**
 * The morning notification's words (handoff §7), shared by Discord and Slack: the Gazette's title,
 * the attention list, the compact proof and checks lines, and each platform's escaping and clipping.
 * Every sentence comes from the report's copy helpers, so the bots say what the Gazette says.
 */
import { joinWords, leakCopy, shortTestName, verdictCopy } from "../report/copy.js";
import { nightDate, proofOf, repoName, safeExternalUrl, slipWords } from "../report/gazette-page.js";
import { attentionLines, caseReasons, caseTestIds, needsHuman, reviewWords, type GazetteCase, type GazetteFacts } from "../report/gazette.js";

/** Attention items named before the rest are counted. */
export const MAX_ATTENTION = 5;

/** Clips to `max` characters (code points), ending in "…" when anything was cut. */
export function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, Math.max(0, max - 1)).join("")}…`;
}

/** "The Night Shift Gazette · 20 Dec 2026" (the date parsed from the night, never today's). */
export function gazetteTitle(night: string): string {
  const date = nightDate(night);
  return `The Night Shift Gazette${date ? ` · ${date.short}` : ""}`;
}

/** How one platform writes user-controlled text, test names in code and bold labels. */
export interface Markup {
  text(value: string): string;
  code(value: string): string;
  bold(value: string): string;
  /** A link to a safe web address (see safeExternalUrl) with a plain label. */
  link(label: string, url: string): string;
}

const ZWSP = "\u200b";
/** No ping and no `<@…>`, `<#…>`, `<!channel>` or `<t:…>` token survives: a zero-width space follows `@` and `<`. */
const unmention = (value: string) => value.replace(/@/g, `@${ZWSP}`).replace(/</g, `<${ZWSP}`);

/**
 * Characters Discord could turn into formatting inside a masked link's label: `*`, `~`, `|`, and an
 * underscore at a word's edge (one inside a word, as in finds_subdirectories, never formats).
 */
const LABEL_FORMATS = /[*~|]|(?<!\w)_|_(?!\w)/;

/**
 * Brackets Discord keeps inside a label: each `[` closed by a `]` before the next `[`, with no nesting
 * and no backslash, as in a parametrized test id like test_parse[a-b].
 */
const BALANCED_BRACKETS = /^(?:\[[^[\]\\]*\]|[^[\]\\])*$/;

/**
 * A masked link's label as Discord shows it. Discord keeps backslashes in a label, so only what can end
 * the link (`[`, `]`, a backslash before them) is escaped. Discord's parser accepts brackets balanced one
 * level deep inside a label, so those are left alone and test_parse[a-b] shows without backslashes; a `]`
 * followed by `(` is still escaped, so a label can never hold a link of its own. A label that could
 * format is shown as code, which Discord renders inside a link (see nodeLink in discord.ts).
 */
function discordLabel(label: string): string {
  const balanced = BALANCED_BRACKETS.test(label) && !label.includes("](");
  const closed = (value: string) => (balanced ? value : value.replace(/[\\[\]]/g, "\\$&"));
  if (LABEL_FORMATS.test(label)) return `\`${closed(unmention(label.replace(/`/g, "'")))}\``;
  return closed(unmention(label)).replace(/`/g, "\\`");
}

/** Discord markdown: mentions broken, formatting characters backslash-escaped. */
export const DISCORD: Markup = {
  text: (value) => unmention(value).replace(/[\\*_~`|>[\]]/g, "\\$&"),
  code: (value) => `\`${unmention(value.replace(/`/g, "'"))}\``,
  bold: (value) => `**${value}**`,
  link: (label, url) => `[${discordLabel(label)}](${url.replace(/\(/g, "%28").replace(/\)/g, "%29")})`,
};

const slackEntities = (value: string) => value.replace(/&/g, "&amp;amp;").replace(/</g, "&amp;lt;").replace(/>/g, "&gt;");

/** Slack mrkdwn: `& < >` as entities (so no `<!channel>` or `<@U…>`), formatting characters fenced by zero-width spaces. */
export const SLACK: Markup = {
  // An underscore inside a word (test_create_file) never formats in Slack, so only edge underscores are fenced.
  text: (value) =>
    slackEntities(value.replace(/@/g, `@${ZWSP}`))
      .replace(/[*~`]/g, `${ZWSP}$&${ZWSP}`)
      .replace(/(?<!\w)_|_(?!\w)/g, `${ZWSP}_${ZWSP}`),
  code: (value) => `\`${slackEntities(value.replace(/`/g, "'").replace(/@/g, `@${ZWSP}`))}\``,
  bold: (value) => `*${value}*`,
  link: (label, url) => `<${url.replace(/\|/g, "%7C").replace(/>/g, "%3E")}|${SLACK.text(label)}>`,
};

/** Plain text (Discord button labels, Slack plain_text): only mentions are broken. */
export const plainSafe = (value: string) => unmention(value);

/** Plain-text markup: mentions broken, nothing else changed (the default for titles). */
export const PLAIN: Pick<Markup, "text"> = { text: plainSafe };

/** The case's name in a title: "Case mdutils: Fixed, awaiting review". */
export function caseTitle(c: GazetteCase, m: Pick<Markup, "text"> = PLAIN): string {
  return `Case ${m.text(c.caseId || "unnamed")}: ${verdictCopy(c.verdict).label}`;
}

/**
 * One line per case needing a human, at most five, then "and N more cases"; a case waiting on its
 * open pull request links it.
 */
export function attentionList(facts: GazetteFacts, m: Markup): string[] {
  const items = attentionLines(facts);
  const lines = items.slice(0, MAX_ATTENTION).map((item) => {
    const url = item.pr ? safeExternalUrl(item.pr.url) : undefined;
    const pr = item.pr && url ? ` ${m.link(`Pull request #${item.pr.number}`, url)}` : "";
    return `${m.bold(m.text(item.caseId || "unnamed"))}: ${m.text(item.reason)}${pr}`;
  });
  const rest = items.length - MAX_ATTENTION;
  if (rest > 0) lines.push(`and ${rest} more ${rest === 1 ? "case" : "cases"}`);
  return lines;
}

/** "Needs a human · 5 cases", or undefined when nothing needs one. */
export function attentionHeading(facts: GazetteFacts): string | undefined {
  return facts.needsAttention.length ? needsHuman(facts.needsAttention.length) : undefined;
}

const money = (usd: number) => `$${usd.toFixed(2)}`;

/** "$2.80 spent on AI · Score against known answers: found 5 of 11 known failing tests". */
export function spendLine(facts: GazetteFacts): string {
  const parts = [`${money(facts.counts.costUsd)} spent on AI`];
  if (facts.score) parts.push(`Score against known answers: found ${facts.score.found} of ${facts.score.victims} known failing tests`);
  return parts.join(" · ");
}

/**
 * One compact proof line: "On its own: Passed 5 of 5 · Right after `test_create_file`: Failed 1 of 1 ·
 * Failing test first: Passed 1 of 1". Only a complete proof gets one; never a full order.
 */
export function proofLine(c: GazetteCase, m: Markup): string | undefined {
  const proof = proofOf(c);
  if (!proof) return undefined;
  const culprits = shortTestName(proof.culprits, caseTestIds(c));
  const parts: string[] = [];
  if (proof.alone) parts.push(`On its own: ${slipWords(proof.alone.result)}`);
  parts.push(`Right after ${joinWords(culprits.map(m.code))}: ${slipWords(proof.reduced.result)}`);
  parts.push(`Failing test first: ${slipWords(proof.reverse.result)}`);
  return parts.join(" · ");
}

/** "8 of 8 passed" for the last fix attempt's checks, or undefined. */
export function checksLine(c: GazetteCase): string | undefined {
  return c.checks && c.checks.total > 0 ? `${c.checks.passed} of ${c.checks.total} passed` : undefined;
}

/** The case's facts as (name, value) pairs for a field list; values already escaped for `m`. */
export function caseFacts(c: GazetteCase, m: Markup): [string, string][] {
  const out: [string, string][] = [];
  const ids = caseTestIds(c);
  if (c.victim && c.culprits.length) {
    out.push(["Failing test", m.code(shortTestName([c.victim], ids)[0] as string)]);
    out.push([c.culprits.length === 1 ? "Test that breaks it" : "Tests that break it", joinWords(shortTestName(c.culprits, ids).map(m.code))]);
  }
  const proof = proofLine(c, m);
  if (proof) out.push(["What we ran", proof]);
  const checks = checksLine(c);
  if (checks) out.push(["Checks of the fix", checks]);
  const leak = leakCopy(c.leak, c.leakExplanation);
  if (leak) out.push(["Likely cause", m.text(leak.replace(/^Likely cause: /, ""))]);
  const reasons = caseReasons(c);
  if (reasons.length) out.push(["Why", reasons.map(m.text).join("\n")]);
  if (c.pr) out.push(["SonarQube review", reviewWords(c.gate)]);
  return out;
}

/** "didix21/mdutils · 2ef859e", or the parts that are known. */
export function projectLine(c: GazetteCase): string {
  return [repoName(c.repo) ?? (c.repo || undefined), c.commit ? c.commit.slice(0, 7) : undefined].filter(Boolean).join(" · ");
}

/** The PR's URL when it is a valid http(s) URL. */
export const prUrl = (c: GazetteCase) => (c.pr ? safeExternalUrl(c.pr.url) : undefined);
