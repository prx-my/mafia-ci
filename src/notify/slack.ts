import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { GAZETTE_PAGES_URL } from "../judge/github.js";
import { joinWords } from "../report/copy.js";
import { defaultAssetsDir, safeExternalUrl } from "../report/gazette-page.js";
import type { GazetteCase, GazetteFacts, GazetteProse } from "../report/gazette.js";
import {
  cardStatus,
  caseHeader,
  checksHeadline,
  checksSummary,
  checkLines,
  EVIDENCE_LEVELS,
  evidenceTests,
  evidenceTitle,
  fitReply,
  FIX_SUMMARY,
  PRIVATE_PAGE,
  runLines,
  type EvidenceReport,
  type NodeId,
  fixStat,
  footerLine,
  frontDate,
  frontLead,
  proofRows,
  proofTable,
  reasonsLine,
  tellsStory,
  testLink,
  testUrl,
  whoDidIt,
  type WhoDidIt,
} from "./cards.js";
import { gazettePagesUrl, importModule, type BotOptions, type ModuleLoader } from "./discord.js";
import type { Answer, Asker, Narrator, Posted, Reply } from "./narrator.js";
import { operatorRefusal } from "./operators.js";
import { SLACK, attentionHeading, attentionList, clip, gazetteTitle, plainSafe, prUrl } from "./format.js";
import type { ReviewAction, Reviewer, ReviewOutcome } from "./review.js";

export interface SlackConfig {
  botToken: string;
  appToken: string;
  channelId: string;
}

/** Reads `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN` (Socket Mode) and `SLACK_CHANNEL_ID` from `env`. */
export function slackConfig(env: Readonly<Record<string, string | undefined>> = process.env): SlackConfig {
  const names = ["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN", "SLACK_CHANNEL_ID"] as const;
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length) throw new Error(`Slack is not configured: set ${missing.join(", ")}`);
  return {
    botToken: (env.SLACK_BOT_TOKEN as string).trim(),
    appToken: (env.SLACK_APP_TOKEN as string).trim(),
    channelId: (env.SLACK_CHANNEL_ID as string).trim(),
  };
}

/** A Block Kit block (only the fields this module sets). */
export type SlackBlock = { type: string } & Record<string, unknown>;
export interface SlackMessage {
  /** The notification fallback text. */
  text: string;
  blocks: SlackBlock[];
}

/** Slack's Block Kit limits. */
export const SLACK_LIMITS = { section: 3000, header: 150, blocks: 50, text: 3000 } as const;
const SECTION_MAX = SLACK_LIMITS.section;
const clamp = clip;
const plain = (text: string, max: number = SLACK_LIMITS.header) => ({ type: "plain_text", text: clamp(plainSafe(text), max), emoji: true });
const section = (text: string): SlackBlock => ({ type: "section", text: { type: "mrkdwn", text: clamp(text, SECTION_MAX) } });
const message = (text: string, blocks: SlackBlock[]): SlackMessage => ({ text: clamp(text, SLACK_LIMITS.text), blocks: blocks.slice(0, SLACK_LIMITS.blocks) });

export const ACTION_IDS: Readonly<Record<ReviewAction, string>> = {
  approve: "mafia_approve",
  reject: "mafia_reject",
  evidence: "mafia_evidence",
};
export const REJECT_VIEW_ID = "mafia_reject";

const mrkdwn = (text: string) => ({ type: "mrkdwn", text: clamp(text, SLACK_LIMITS.text) });
const context = (...texts: string[]): SlackBlock => ({ type: "context", elements: texts.map(mrkdwn) });
const divider = (): SlackBlock => ({ type: "divider" });
/** A bold heading, then a preformatted block (Slack has no colour: the ✔/✘ marks carry the meaning). */
const preformatted = (heading: string, rest: string, body: string): SlackBlock => ({
  type: "rich_text",
  elements: [
    {
      type: "rich_text_section",
      elements: [{ type: "text", text: plainSafe(heading), style: { bold: true } }, ...(rest ? [{ type: "text", text: clamp(plainSafe(rest), SLACK_LIMITS.text) }] : [])],
    },
    ...(body ? [{ type: "rich_text_preformatted", elements: [{ type: "text", text: clamp(plainSafe(body), SLACK_LIMITS.text) }] }] : []),
  ],
});
const urlButton = (text: string, url: string) => ({ type: "button", text: plain(text), url });

const isDiffHeader = (line: string) => line === "---" || line === "+++" || line.startsWith("--- ") || line.startsWith("+++ ");

/**
 * Slack can't colour text, so each diff line is marked instead: 🟥 replaces a removed line's "-",
 * 🟩 an added line's "+", and two spaces any other line's first character, which keeps the code
 * lined up. `---`/`+++` file headers and empty lines stay as they are.
 */
export function markDiff(excerpt: string): string {
  return excerpt
    .split("\n")
    .map((line) => {
      if (!line || isDiffHeader(line)) return line;
      if (line.startsWith("-")) return `🟥${line.slice(1)}`;
      if (line.startsWith("+")) return `🟩${line.slice(1)}`;
      return `  ${line.slice(1)}`;
    })
    .join("\n");
}

/** Image ids from `files.uploadV2`; a missing one means the block is posted without its image. */
export interface SlackImages {
  cat?: string;
}

/** The front page's title art, served by the Pages site (an uploaded file would show its size above it). */
export const TITLE_IMAGE_URL = `${GAZETTE_PAGES_URL}/assets/title.png`;

/**
 * "Who did it" and "Who got hurt" as bold headings, each with a bullet per test (bold, linked when
 * the file is known), "and N more" when culprits were left out, and the sentence as the last bullet.
 */
export function slackWhoText(who: WhoDidIt): string {
  const test = (t: { name: string; url?: string }) => `• ${SLACK.bold(testLink(SLACK, t.name, t.url))}`;
  return [
    SLACK.bold("🔪 Who did it"),
    ...who.culprits.map(test),
    ...(who.more > 0 ? [`• and ${who.more} more`] : []),
    `• ${SLACK.text(who.culpritSentence)}`,
    "",
    SLACK.bold("🩸 Who got hurt"),
    test(who.victim),
    `• ${SLACK.text(who.victimSentence)}`,
  ].join("\n");
}

/**
 * The same case card as Discord in Block Kit: the title, CASE #n and the status, who did it and who
 * got hurt beside the cat, how we know and the fix as preformatted text, the checks, the same
 * buttons (`ACTION_IDS`) with the pull request or the culprit's file, and where the fix stands.
 */
export function caseBlocks(c: GazetteCase, night: string, opts: { n?: number; images?: SlackImages } = {}): SlackMessage {
  const value = JSON.stringify({ night, caseId: c.caseId });
  const button = (action: ReviewAction, text: string, style?: "primary" | "danger") => ({
    type: "button",
    action_id: ACTION_IDS[action],
    text: plain(text),
    value,
    ...(style ? { style } : {}),
  });
  const pr = prUrl(c);
  const file = c.culprits[0] ? testUrl(c, c.culprits[0]) : undefined;
  const elements = [
    ...(c.pr ? [button("approve", "✅ Approve", "primary"), button("reject", "❌ Reject", "danger")] : []),
    button("evidence", "🔎 Show evidence", "primary"),
    ...(pr ? [urlButton("View pull request", pr)] : file ? [urlButton("View on GitHub", file)] : []),
  ];
  const status = cardStatus(c);
  const story = tellsStory(c, status);
  const stat = story ? fixStat(c) : undefined;
  const header = SLACK.text(caseHeader(c, opts.n ?? 1));
  const statusLine = `${status.emoji} ${SLACK.bold(SLACK.text(status.label))}${stat ? ` · ${stat.files} \`${stat.lines}\`` : ""}`;
  const blocks: SlackBlock[] = [{ type: "header", text: plain(status.title) }, context(header, statusLine)];
  const who = story ? whoDidIt(c) : undefined;
  if (who) {
    const accessory = opts.images?.cat ? { accessory: { type: "image", slack_file: { id: opts.images.cat }, alt_text: "Mafia CI cat" } } : {};
    blocks.push(divider(), { ...section(slackWhoText(who)), ...accessory });
    const rows = proofRows(c);
    if (rows.length) blocks.push(preformatted("🔬 How we know", "", proofTable(rows, false)));
    if (c.fix) blocks.push(preformatted("🛠️ The fix", ` · ${FIX_SUMMARY}`, markDiff(c.fix.excerpt)));
    const checks = checksSummary(c);
    blocks.push(divider());
    if (checks) blocks.push(context(checksHeadline(checks, SLACK), ...(checks.names.length ? [SLACK.text(checks.names.join(" · "))] : [])));
  } else {
    const reasons = reasonsLine(c);
    if (reasons) blocks.push(divider(), context(SLACK.text(reasons)));
  }
  blocks.push({ type: "actions", block_id: `mafia_case_${c.caseId}`.slice(0, 255), elements });
  const footer = footerLine(c);
  if (footer) blocks.push(context(SLACK.text(footer)));
  return message(`${header}: ${SLACK.text(status.label)}`, blocks);
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** A case whose fix the tally counts as ready (`repaired + verifiedLocally`). */
const readyFix = (c: GazetteCase) => c.verdict === "repaired" || c.verdict === "verified-locally:no-gate";
const bullets = (heading: string, lines: readonly string[]) => section([SLACK.bold(heading), ...lines.map((line) => `• ${line}`)].join("\n"));

/** "What happened": the runs, the test caught breaking another (named when only one), the fixes ready. */
function whatHappened(facts: GazetteFacts, fixes: readonly GazetteCase[]): string[] {
  const { experiments: n, proven: k } = facts.counts;
  const lines = [`Ran your tests ${SLACK.bold(count(n, "time", "times"))} in different orders`];
  if (k === 0) lines.push("No test was caught breaking another");
  else if (k === 1) {
    const proven = facts.cases.map(whoDidIt).find((who) => who !== undefined);
    const names = proven ? proven.culprits.map((t) => SLACK.bold(SLACK.text(t.name))).join(" + ") + (proven.more > 0 ? ` and ${proven.more} more` : "") : "";
    lines.push(`Caught ${SLACK.bold("1 test")} breaking another${names ? `: ${names}` : ""}`);
  } else lines.push(`Caught ${SLACK.bold(`${k} tests`)} breaking others`);
  const f = facts.counts.repaired + facts.counts.verifiedLocally;
  if (f > 0) {
    const stat = f === 1 && fixes.length === 1 ? fixStat(fixes[0] as GazetteCase) : undefined;
    lines.push(`${SLACK.bold(count(f, "fix", "fixes"))} ready to review${stat ? ` (${stat.lines})` : ""}`);
  }
  return lines;
}

/** Where the ready fixes were checked: on this machine only, or on their pull requests (as the case footer says). */
function whereFixesStand(fixes: readonly GazetteCase[]): string[] {
  const prs = (gate: (c: GazetteCase) => boolean) => {
    const numbers = fixes.filter((c) => c.pr && gate(c)).map((c) => `#${c.pr?.number}`);
    return numbers.length ? `${numbers.length === 1 ? "pull request" : "pull requests"} ${joinWords(numbers)}` : undefined;
  };
  const passed = prs((c) => c.gate === "OK");
  const failed = prs((c) => c.gate === "ERROR");
  const waiting = prs((c) => c.gate !== "OK" && c.gate !== "ERROR");
  return [
    ...(fixes.some((c) => !c.pr) ? ["Checked on this machine only, not sent upstream"] : []),
    ...(passed ? [`Passed the gate on ${passed}`] : []),
    ...(failed ? [`Failed the gate on ${failed}`] : []),
    ...(waiting ? [`Waiting for the gate on ${waiting}`] : []),
  ];
}

/**
 * The front page: the title art (from the Pages site), "The Night Shift Gazette" and the date, the headline built from the
 * counts, "What happened" and "Where it stands" as bullets built only from the facts, "Needs a human"
 * and a link to the full Gazette. The model's prose never shows here: it can disagree with the
 * numbers. The fallback text names the date, the headline and how many cases need a human.
 */
export function totalsBlocks(facts: GazetteFacts, prose?: GazetteProse, opts: { images?: SlackImages; pagesUrl?: string } = {}): SlackMessage {
  const headline = frontLead(facts, undefined, SLACK).headline;
  const date = frontDate(facts.night);
  const fixes = facts.cases.filter(readyFix);
  const blocks: SlackBlock[] = [
    { type: "image", image_url: TITLE_IMAGE_URL, alt_text: "The Night Shift Gazette" },
    { type: "header", text: plain("The Night Shift Gazette") },
    ...(date ? [context(date)] : []),
    section(SLACK.bold(`🕵️ ${headline}`)),
    bullets("What happened", whatHappened(facts, fixes)),
    bullets("Where it stands", [
      ...(facts.counts.repaired + facts.counts.verifiedLocally > 0 ? whereFixesStand(fixes) : []),
      `AI cost ${SLACK.bold(`$${facts.counts.costUsd.toFixed(2)}`)}`,
    ]),
  ];
  const heading = attentionHeading(facts);
  if (heading) blocks.push(section([SLACK.bold("👀 Needs a human"), ...attentionList(facts, SLACK).map((line) => `• ${line}`)].join("\n")));
  const url = safeExternalUrl(opts.pagesUrl ?? gazettePagesUrl(facts.night));
  if (url) blocks.push({ type: "actions", elements: [urlButton("📰 Read the full Gazette", url)] });
  const fallback = `${gazetteTitle(facts.night)}: ${headline} ${heading ?? "No case needs a human."}`;
  return message(fallback, blocks);
}

export interface SlackPoster {
  postMessage(args: { channel: string } & SlackMessage): Promise<{ ts?: string }>;
  /** Uploads an image privately (`files.uploadV2`, no channel) and returns its file id. */
  uploadImage?(file: string, filename: string): Promise<string | undefined>;
}

/**
 * The cat avatar as PNG (Slack does not take webp), uploaded once per post; a missing file or a
 * failed upload is skipped. The title art is not uploaded: the front page links it from the Pages site.
 */
export async function uploadImages(poster: SlackPoster, assetsDir: string = defaultAssetsDir()): Promise<SlackImages> {
  const images: SlackImages = {};
  if (!poster.uploadImage) return images;
  for (const [key, name] of [["cat", "cat-avatar.png"]] as const) {
    const file = join(assetsDir, name);
    if (!existsSync(file)) continue;
    try {
      const id = await poster.uploadImage(file, name);
      if (id) images[key] = id;
    } catch {
      // Posted without the image.
    }
  }
  return images;
}

/** The narrator's line before the paper ("Town, wake up", or the early edition's header). */
export const introBlocks = (text: string): SlackMessage => message(text, [section(text)]);

/** How long to wait before sending a refused message again (Slack may still be processing a just-uploaded image or fetching a linked one). */
export const RETRY_WAIT_MS = 2000;

const refusedBlocks = (error: unknown) => (error instanceof Error ? error.message : String(error)).includes("invalid_blocks");

/** The message without its image blocks (uploaded or linked by `image_url`) and image accessories. */
export function withoutImages(m: SlackMessage): SlackMessage {
  const isImage = (value: unknown) => (value as { type?: unknown } | undefined)?.type === "image";
  const blocks = m.blocks
    .filter((block) => !isImage(block))
    .map((block) => (isImage(block.accessory) ? (Object.fromEntries(Object.entries(block).filter(([key]) => key !== "accessory")) as SlackBlock) : block));
  return { text: m.text, blocks };
}

/**
 * Posts a message; when Slack refuses its blocks (`invalid_blocks`, also its answer when it can't
 * fetch the title art's URL), waits and sends it once more,
 * then once more without its images, so the message always arrives. Any other error is thrown.
 */
async function postSafely(poster: SlackPoster, args: { channel: string } & SlackMessage, wait: (ms: number) => Promise<unknown>): Promise<{ ts?: string }> {
  try {
    return await poster.postMessage(args);
  } catch (error) {
    if (!refusedBlocks(error)) throw error;
  }
  await wait(RETRY_WAIT_MS);
  try {
    return await poster.postMessage(args);
  } catch (error) {
    if (!refusedBlocks(error)) throw error;
  }
  return poster.postMessage({ channel: args.channel, ...withoutImages(args) });
}

/**
 * Posts the intro line if any, the front page, then one card per case (CASE #1, #2…); returns the
 * message timestamps. A refused message is retried (see postSafely); `wait` replaces the 2-second pause.
 */
export async function postGazetteToSlack(
  facts: GazetteFacts,
  poster: SlackPoster,
  channel: string,
  prose?: GazetteProse,
  opts: { assetsDir?: string; pagesUrl?: string; intro?: string; wait?: (ms: number) => Promise<unknown> } = {},
): Promise<string[]> {
  const wait = opts.wait ?? ((ms: number) => sleep(ms));
  const post = async (m: SlackMessage) => (await postSafely(poster, { channel, ...m }, wait)).ts ?? "";
  const images = await uploadImages(poster, opts.assetsDir);
  const front = totalsBlocks(facts, prose, { images, ...(opts.pagesUrl ? { pagesUrl: opts.pagesUrl } : {}) });
  const stamps = opts.intro ? [await post(introBlocks(opts.intro))] : [];
  stamps.push(await post(front));
  for (const [i, c] of facts.cases.entries()) stamps.push(await post(caseBlocks(c, facts.night, { n: i + 1, images })));
  return stamps;
}

/** The parts of a Bolt client the handlers use. */
export interface SlackClient {
  chat: { postEphemeral(args: { channel: string; user: string; text: string }): Promise<unknown> };
  views: { open(args: { trigger_id: string; view: object }): Promise<unknown> };
}
interface SlackUser {
  id: string;
  username?: string;
  name?: string;
}
export interface SlackActionArgs {
  ack(): Promise<void>;
  body: { user: SlackUser; channel?: { id: string }; trigger_id?: string };
  action: { value?: string };
  client: SlackClient;
  respond?: (message: SlackResponse) => Promise<unknown>;
}
export interface SlackViewArgs {
  ack(): Promise<void>;
  body: { user: SlackUser };
  view: { private_metadata: string; state: { values: Record<string, Record<string, { value?: string | null }>> } };
  client: SlackClient;
}
/** A Bolt `respond` message (to the command's or button's response URL). */
export interface SlackResponse {
  response_type?: "ephemeral" | "in_channel";
  text: string;
  blocks?: SlackBlock[];
  replace_original?: boolean;
}
export interface SlackCommandArgs {
  ack(): Promise<void>;
  command: { user_id: string; user_name?: string; channel_id: string; text?: string };
  respond(message: SlackResponse): Promise<unknown>;
}
/** The parts of a Bolt `App` the handlers register on. */
export interface SlackApp {
  action(actionId: string, handler: (args: SlackActionArgs) => Promise<void>): unknown;
  view(callbackId: string, handler: (args: SlackViewArgs) => Promise<void>): unknown;
  command?(name: string, handler: (args: SlackCommandArgs) => Promise<void>): unknown;
}

/** The Print the early edition button. */
export const EARLY_EDITION_ACTION = "mafia_early_edition";
/** The slash commands (declared in slack/manifest.yml). */
export const SLACK_COMMANDS = ["/goodnight", "/wakeup", "/nightshift"] as const;

/** A narrator reply as a `respond` message: in the channel or ephemeral, with the early-edition button. */
export function slackReply(reply: Reply): SlackResponse {
  const blocks: SlackBlock[] = [section(reply.text)];
  if (reply.earlyEdition) {
    blocks.push({ type: "actions", elements: [{ type: "button", action_id: EARLY_EDITION_ACTION, text: plain("🗞️ Print the early edition"), value: "early" }] });
  }
  return { response_type: reply.ephemeral ? "ephemeral" : "in_channel", text: clamp(reply.text, SLACK_LIMITS.text), blocks };
}

/** A link to the first message of a paper posted to the configured channel. */
const paperLink = (channelId: string | undefined) => (posted: Posted) => {
  const ts = posted.slack?.[0];
  return ts && channelId ? `https://slack.com/archives/${channelId}/p${ts.replace(".", "")}` : undefined;
};

async function respondWith(respond: (message: SlackResponse) => Promise<unknown>, answer: Answer): Promise<void> {
  await respond(slackReply(answer.reply));
  if (answer.follow) await respond(slackReply(await answer.follow()));
}

/** /goodnight [hours], /wakeup and /nightshift, and the early-edition button. */
export function registerSlackCommands(app: SlackApp, bot: BotOptions & { narrator: Narrator }): void {
  const asker = (userId: string, name?: string): Asker => {
    const refusal = operatorRefusal(bot.env ?? {}, "slack", userId);
    return { by: name ?? userId, link: paperLink(bot.channelId), ...(refusal ? { refusal } : {}) };
  };
  app.command?.("/goodnight", async ({ ack, command, respond }) => {
    await ack();
    await respond(slackReply(bot.narrator.goodnight(command.text, asker(command.user_id, command.user_name))));
  });
  app.command?.("/wakeup", async ({ ack, command, respond }) => {
    await ack();
    await respondWith(respond, bot.narrator.wakeup(asker(command.user_id, command.user_name)));
  });
  app.command?.("/nightshift", async ({ ack, respond }) => {
    await ack();
    await respond(slackReply(bot.narrator.nightshift()));
  });
  app.action(EARLY_EDITION_ACTION, async ({ ack, body, client, respond }) => {
    await ack();
    const answer = bot.narrator.earlyEdition(asker(body.user.id, nameOf(body.user)));
    const channel = body.channel?.id;
    const send =
      respond ??
      (async (message: SlackResponse) => (channel ? client.chat.postEphemeral({ channel, user: body.user.id, text: message.text }) : undefined));
    await respondWith(send, answer);
  });
}

const nameOf = (user: SlackUser) => user.username ?? user.name ?? user.id;
const text = (outcome: ReviewOutcome) => (outcome.evidence ? slackEvidenceReply(outcome.evidence) : `${outcome.ok ? "✅" : "⛔"} ${outcome.message}`);

/** Text inside a Slack code block: entities for `& < >` and no fence that closes early. */
const codeBlock = (lines: readonly string[]) => [
  "```",
  ...lines.map((line) => line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/```/g, "`\u200b`\u200b`").replace(/@/g, "@\u200b")),
  "```",
];
const nodeLink = (t: NodeId) => (t.url ? `${SLACK.link(t.path, t.url)}${t.rest ? ` ${SLACK.code(t.rest)}` : ""}` : SLACK.code(t.id));

function evidenceText(report: EvidenceReport, level: (typeof EVIDENCE_LEVELS)[number]): string {
  const c = report.case;
  const status = cardStatus(c);
  const lines = [`🔎 ${SLACK.bold(SLACK.text(evidenceTitle(c, report.n)))}`, `${status.emoji} ${SLACK.text(status.label)}`];
  const tests = evidenceTests(c);
  if (tests.culprits.length) {
    lines.push("", `🔪 ${SLACK.bold("Who did it")}`, ...tests.culprits.map(nodeLink), ...(tests.more > 0 ? [`and ${tests.more} more`] : []));
  }
  if (tests.victim) lines.push("", `🩸 ${SLACK.bold("Who got hurt")}`, nodeLink(tests.victim));
  const runs = runLines(c, level.rows);
  if (runs.length) lines.push("", `🔬 ${SLACK.bold("Every run we did")}`, ...codeBlock(runs));
  const checks = checkLines(c, level.details);
  if (checks.length) lines.push("", `🧪 ${SLACK.bold("Every check of the fix")}`, ...codeBlock(checks));
  lines.push("", report.pageUrl ? `📄 <${report.pageUrl}|Full evidence page>` : PRIVATE_PAGE);
  return lines.join("\n");
}

/**
 * The Evidence button's private reply in Slack mrkdwn: the same story as Discord's, and the public
 * evidence page or a pointer to the night's report folder (never a local path). Within 3000
 * characters: the check details go first, then the rows beyond six.
 */
export function slackEvidenceReply(report: EvidenceReport): string {
  for (const level of EVIDENCE_LEVELS) {
    const reply = evidenceText(report, level);
    if (Array.from(reply).length <= SLACK_LIMITS.text) return reply;
  }
  return fitReply(evidenceText(report, EVIDENCE_LEVELS[EVIDENCE_LEVELS.length - 1] as (typeof EVIDENCE_LEVELS)[number]), SLACK_LIMITS.text);
}

function caseOf(value: string | undefined): { night: string; caseId: string } | undefined {
  try {
    const parsed = JSON.parse(value ?? "") as { night?: unknown; caseId?: unknown };
    return typeof parsed.night === "string" && typeof parsed.caseId === "string" ? { night: parsed.night, caseId: parsed.caseId } : undefined;
  } catch {
    return undefined;
  }
}

function rejectView(night: string, caseId: string, channel: string): object {
  return {
    type: "modal",
    callback_id: REJECT_VIEW_ID,
    private_metadata: JSON.stringify({ night, caseId, channel }),
    title: plain("Reject repair", 24),
    submit: plain("Reject", 24),
    close: plain("Cancel", 24),
    blocks: [
      {
        type: "input",
        block_id: "reason",
        label: plain(`Why reject ${caseId}?`),
        element: { type: "plain_text_input", action_id: "value", multiline: true, max_length: 500 },
      },
    ],
  };
}

/**
 * Registers the button handlers (Socket Mode): Approve and Evidence call the reviewer; Reject checks
 * the run guard, then opens a modal for the reason. Every answer is ephemeral, to the presser only.
 */
export function registerSlackHandlers(app: SlackApp, reviewer: Reviewer, bot: BotOptions = {}): void {
  const refusal = (userId: string) => operatorRefusal(bot.env ?? {}, "slack", userId);
  for (const action of ["approve", "evidence"] as const) {
    app.action(ACTION_IDS[action], async ({ ack, body, action: pressed, client }) => {
      await ack();
      const target = caseOf(pressed.value);
      const channel = body.channel?.id;
      if (!target || !channel) return;
      const refused = action === "approve" ? refusal(body.user.id) : undefined;
      if (refused) {
        await client.chat.postEphemeral({ channel, user: body.user.id, text: `⛔ ${refused}` });
        return;
      }
      const outcome = await reviewer.review(action, target.night, target.caseId, { by: nameOf(body.user) });
      await client.chat.postEphemeral({ channel, user: body.user.id, text: text(outcome) });
    });
  }
  app.action(ACTION_IDS.reject, async ({ ack, body, action: pressed, client }) => {
    await ack();
    const target = caseOf(pressed.value);
    const channel = body.channel?.id;
    if (!target || !channel || !body.trigger_id) return;
    const blocked = refusal(body.user.id) ?? (await reviewer.refusal(target.night));
    if (blocked) {
      await client.chat.postEphemeral({ channel, user: body.user.id, text: `⛔ ${blocked}` });
      return;
    }
    await client.views.open({ trigger_id: body.trigger_id, view: rejectView(target.night, target.caseId, channel) });
  });
  app.view(REJECT_VIEW_ID, async ({ ack, body, view, client }) => {
    await ack();
    const meta = JSON.parse(view.private_metadata) as { night: string; caseId: string; channel: string };
    const refused = refusal(body.user.id);
    if (refused) {
      await client.chat.postEphemeral({ channel: meta.channel, user: body.user.id, text: `⛔ ${refused}` });
      return;
    }
    const reason = view.state.values.reason?.value?.value ?? "";
    const outcome = await reviewer.review("reject", meta.night, meta.caseId, { by: nameOf(body.user), reason });
    await client.chat.postEphemeral({ channel: meta.channel, user: body.user.id, text: text(outcome) });
  });
}

/** The parts of `@slack/bolt` (v4) used here. */
export interface BoltModule {
  App: new (options: { token: string; appToken: string; socketMode: true }) => BoltApp;
}
export interface BoltApp extends SlackApp {
  client: {
    chat: { postMessage(args: { channel: string; unfurl_links?: boolean; unfurl_media?: boolean } & SlackMessage): Promise<{ ts?: string }> };
    files?: { uploadV2(args: { file: string; filename: string; title?: string }): Promise<unknown> };
  };
  start(): Promise<unknown>;
  stop(): Promise<unknown>;
}

async function boltApp(config: SlackConfig, load: ModuleLoader): Promise<BoltApp> {
  const { App } = (await load("@slack/bolt")) as BoltModule;
  return new App({ token: config.botToken, appToken: config.appToken, socketMode: true });
}

/**
 * A poster for the configured workspace (Web API through the app's client; no socket is opened).
 * Every message goes out without link or media previews, so GitHub previews don't bury the cards.
 */
export async function connectSlack(config: SlackConfig, load: ModuleLoader = importModule): Promise<SlackPoster> {
  const app = await boltApp(config, load);
  const files = app.client.files;
  return {
    postMessage: (args) => app.client.chat.postMessage({ ...args, unfurl_links: false, unfurl_media: false }),
    ...(files
      ? {
          uploadImage: async (file: string, filename: string) => {
            const result = (await files.uploadV2({ file, filename, title: filename })) as { files?: { files?: { id?: string }[] }[] };
            return result.files?.[0]?.files?.[0]?.id;
          },
        }
      : {}),
  };
}

/** Runs the Slack app over Socket Mode: answers the Gazette's buttons until stopped. */
export async function startSlackBot(
  config: SlackConfig,
  reviewer: Reviewer,
  load: ModuleLoader = importModule,
  bot: BotOptions = {},
): Promise<{ stop: () => Promise<void> }> {
  const app = await boltApp(config, load);
  const options: BotOptions = { ...bot, channelId: config.channelId };
  registerSlackHandlers(app, reviewer, options);
  if (bot.narrator) registerSlackCommands(app, { ...options, narrator: bot.narrator });
  await app.start();
  return {
    stop: async () => {
      await app.stop();
    },
  };
}
