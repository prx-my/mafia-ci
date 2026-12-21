import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { GAZETTE_PAGES_URL } from "../judge/github.js";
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
  safeExcerpt,
  tallyLine,
  tellsStory,
  testUrl,
  whoDidIt,
  whoText,
} from "./cards.js";
import { DISCORD, attentionList, clip, prUrl } from "./format.js";
import type { Answer, Asker, Narrator, Posted, Reply } from "./narrator.js";
import { operatorRefusal } from "./operators.js";
import { REVIEW_ACTIONS, type ReviewAction, type Reviewer, type ReviewOutcome } from "./review.js";

/** What the bots need beyond the reviewer: the env (operators) and the narrator behind the commands. */
export interface BotOptions {
  env?: Readonly<Record<string, string | undefined>>;
  narrator?: Narrator;
  /** The configured channel (set by the bot). */
  channelId?: string;
  /** A channel the bot can post in, by id (set by the Discord bot). */
  channelFor?: (id: string) => Promise<DiscordChannel>;
  /** Posts a copy of the night's paper to `channel` (id `where`) and records it; the message ids. */
  paperElsewhere?: (night: string, where: string, channel: DiscordChannel) => Promise<string[]>;
}

export interface DiscordConfig {
  token: string;
  channelId: string;
}

/** Reads `DISCORD_BOT_TOKEN` and `DISCORD_CHANNEL_ID` from `env`; throws naming every missing one. */
export function discordConfig(env: Readonly<Record<string, string | undefined>> = process.env): DiscordConfig {
  const names = ["DISCORD_BOT_TOKEN", "DISCORD_CHANNEL_ID"] as const;
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length) throw new Error(`Discord is not configured: set ${missing.join(", ")}`);
  return { token: (env.DISCORD_BOT_TOKEN as string).trim(), channelId: (env.DISCORD_CHANNEL_ID as string).trim() };
}

/** Discord API JSON for Components V2 (discord.js passes it through as is). */
export interface DiscordButton {
  type: 2;
  /** 1 primary, 2 secondary, 3 success, 4 danger, 5 link. */
  style: 1 | 2 | 3 | 4 | 5;
  label: string;
  emoji?: { name: string };
  custom_id?: string;
  url?: string;
}
export interface DiscordRow {
  type: 1;
  components: DiscordButton[];
}
export interface DiscordText {
  type: 10;
  content: string;
}
export interface DiscordSeparator {
  type: 14;
  divider: boolean;
  spacing: 1 | 2;
}
export interface DiscordMedia {
  media: { url: string };
  description?: string;
}
export interface DiscordSection {
  type: 9;
  components: DiscordText[];
  accessory: { type: 11 } & DiscordMedia;
}
export interface DiscordGallery {
  type: 12;
  items: DiscordMedia[];
}
export type DiscordChild = DiscordText | DiscordSeparator | DiscordSection | DiscordGallery | DiscordRow;
export interface DiscordContainer {
  type: 17;
  accent_color: number;
  components: DiscordChild[];
}
export interface DiscordFile {
  attachment: string;
  name: string;
}
export interface DiscordMessage {
  /** `MessageFlags.IsComponentsV2`: no content or embeds, only components. */
  flags: number;
  components: DiscordContainer[];
  /** The art the components show as `attachment://<name>`; left out when the file is missing. */
  files?: DiscordFile[];
  /** discord.js send option: no message of the Gazette may ping anyone. */
  allowedMentions: { parse: [] };
}

const EPHEMERAL = 64;
/** `MessageFlags.IsComponentsV2`. */
export const IS_COMPONENTS_V2 = 1 << 15;
/** Components V2 limits: components across the message (nested ones count) and text across its text displays. */
export const DISCORD_LIMITS = { components: 40, text: 4000 } as const;
const clamp = clip;

/** The Gazette's front-page accent (brand cobalt). */
export const GAZETTE_COLOR = 0x2056b8;

const text = (content: string): DiscordText => ({ type: 10, content: clamp(content, DISCORD_LIMITS.text) });
const separator = (): DiscordSeparator => ({ type: 14, divider: true, spacing: 1 });

function* walk(components: readonly DiscordChild[] | readonly DiscordContainer[] | readonly DiscordButton[]): Generator<DiscordChild | DiscordContainer | DiscordButton | DiscordSection["accessory"]> {
  for (const component of components) {
    yield component;
    if (component.type === 9) {
      yield* walk(component.components);
      yield component.accessory;
    } else if (component.type === 17 || component.type === 1) yield* walk(component.components);
  }
}

/** Every component of the message, nested ones included. */
export const componentCount = (m: Pick<DiscordMessage, "components">) => [...walk(m.components)].length;

const texts = (m: Pick<DiscordMessage, "components">) => [...walk(m.components)].filter((c): c is DiscordText => c.type === 10);

/** Characters across the message's text displays. */
export const textLength = (m: Pick<DiscordMessage, "components">) => texts(m).reduce((n, t) => n + Array.from(t.content).length, 0);

const fits = (m: DiscordMessage) => componentCount(m) <= DISCORD_LIMITS.components && textLength(m) <= DISCORD_LIMITS.text;

/** The longest texts clipped until the message holds at most 4000 characters (after the optional parts were dropped). */
export function clipTexts(m: DiscordMessage): DiscordMessage {
  for (let guard = 0; guard < 50 && textLength(m) > DISCORD_LIMITS.text; guard++) {
    const longest = texts(m).reduce<DiscordText | undefined>((a, b) => (!a || Array.from(b.content).length > Array.from(a.content).length ? b : a), undefined);
    if (!longest) break;
    const over = textLength(m) - DISCORD_LIMITS.text;
    longest.content = clamp(longest.content, Math.max(1, Array.from(longest.content).length - over));
  }
  return m;
}

/** The art file under `dir`, or undefined when it is missing (the message is posted without it). */
function art(dir: string, name: string): DiscordFile | undefined {
  const file = join(dir, name);
  return existsSync(file) ? { attachment: file, name } : undefined;
}

export interface CardOptions {
  /** The case's number on the night (CASE #n). */
  n?: number;
  /** Where the art lives (default: the project's `assets/report`). */
  assetsDir?: string;
}

export interface FrontOptions {
  assetsDir?: string;
  /** The public Gazette (default: `GAZETTE_PAGES_URL/<night>/`). */
  pagesUrl?: string;
}

/** `mafia:<action>:<night>:<caseId>`: the id of a button and of the Reject reason modal. */
export function customId(action: ReviewAction, night: string, caseId: string): string {
  return `mafia:${action}:${night}:${caseId}`;
}

export function parseCustomId(id: string): { action: ReviewAction; night: string; caseId: string } | undefined {
  const [prefix, action, night, ...rest] = id.split(":");
  const caseId = rest.join(":");
  if (prefix !== "mafia" || !REVIEW_ACTIONS.includes(action as ReviewAction) || !night || !caseId) return undefined;
  return { action: action as ReviewAction, night, caseId };
}

const button = (style: 1 | 2 | 3 | 4, emoji: string, label: string, id: string): DiscordButton => ({
  type: 2,
  style,
  label,
  emoji: { name: emoji },
  custom_id: id,
});
const linkButton = (label: string, url: string, emoji?: string): DiscordButton => ({
  type: 2,
  style: 5,
  label,
  url,
  ...(emoji ? { emoji: { name: emoji } } : {}),
});

/** The case's buttons: ✅ Approve and ❌ Reject with a PR, always 🔎 Show evidence, and the PR or the culprit's file on GitHub. */
function caseButtons(c: GazetteCase, night: string): DiscordRow {
  const buttons: DiscordButton[] = [];
  if (c.pr) {
    buttons.push(button(3, "✅", "Approve", customId("approve", night, c.caseId)));
    buttons.push(button(4, "❌", "Reject", customId("reject", night, c.caseId)));
  }
  buttons.push(button(1, "🔎", "Show evidence", customId("evidence", night, c.caseId)));
  const pr = prUrl(c);
  const file = c.culprits[0] ? testUrl(c, c.culprits[0]) : undefined;
  if (pr) buttons.push(linkButton("View pull request", pr));
  else if (file) buttons.push(linkButton("View on GitHub", file));
  return { type: 1, components: buttons };
}

function caseCard(c: GazetteCase, night: string, opts: CardOptions, keep: { diff: boolean; checkNames: boolean }): DiscordMessage {
  const status = cardStatus(c);
  const story = tellsStory(c, status);
  const stat = story ? fixStat(c) : undefined;
  const statusLine = `${status.emoji} ${DISCORD.bold(DISCORD.text(status.label))}${stat ? ` · ${stat.files} \`${stat.lines}\`` : ""}`;
  const head = [`-# ${DISCORD.text(caseHeader(c, opts.n ?? 1))}`, `## ${DISCORD.text(status.title)}`, statusLine].join("\n");
  const cat = art(opts.assetsDir ?? defaultAssetsDir(), "cat.webp");
  const parts: DiscordChild[] = [
    cat ? { type: 9, components: [text(head)], accessory: { type: 11, media: { url: `attachment://${cat.name}` }, description: "Mafia CI cat" } } : text(head),
  ];
  const who = story ? whoDidIt(c) : undefined;
  if (who) {
    parts.push(separator(), text(whoText(who, DISCORD)));
    const rows = proofRows(c);
    if (rows.length) parts.push(text(`🔬 ${DISCORD.bold("How we know")}\n\`\`\`ansi\n${proofTable(rows, true)}\n\`\`\``));
    if (c.fix) {
      const line = `🛠️ ${DISCORD.bold("The fix")} · ${FIX_SUMMARY}`;
      parts.push(text(keep.diff && c.fix.excerpt ? `${line}\n\`\`\`diff\n${safeExcerpt(c.fix.excerpt)}\n\`\`\`` : line));
    }
    const checks = checksSummary(c);
    if (checks) {
      const names = keep.checkNames && checks.names.length ? `\n-# ${DISCORD.text(checks.names.join(" · "))}` : "";
      parts.push(text(`${checksHeadline(checks, DISCORD)}${names}`));
    }
    parts.push(separator());
  } else {
    const reasons = reasonsLine(c);
    if (reasons) parts.push(separator(), text(`-# ${DISCORD.text(reasons)}`));
  }
  const footer = footerLine(c);
  parts.push(caseButtons(c, night), ...(footer ? [text(`-# ${DISCORD.text(footer)}`)] : []));
  return {
    flags: IS_COMPONENTS_V2,
    components: [{ type: 17, accent_color: status.accent, components: parts }],
    ...(cat ? { files: [cat] } : {}),
    allowedMentions: { parse: [] },
  };
}

/**
 * One Components V2 card per case, coloured by its status label, in plain words: who did it and who
 * got hurt, how we know, the fix and its checks, then the buttons and where the fix stands. Over the
 * limits, the diff excerpt goes first, then the check list, then the longest texts are clipped.
 */
export function caseMessage(c: GazetteCase, night: string, opts: CardOptions = {}): DiscordMessage {
  for (const keep of [
    { diff: true, checkNames: true },
    { diff: false, checkNames: true },
  ]) {
    const card = caseCard(c, night, opts, keep);
    if (fits(card)) return card;
  }
  return clipTexts(caseCard(c, night, opts, { diff: false, checkNames: false }));
}

/** The public Gazette of the night. */
export const gazettePagesUrl = (night: string) => `${GAZETTE_PAGES_URL}/${encodeURIComponent(night)}/`;

/**
 * The front page: the title art, "The Night Shift Gazette" and the date, the headline and one
 * sentence, the tally, "Needs a human" (five cases, then "and N more") and a link to the full Gazette.
 */
export function totalsMessage(facts: GazetteFacts, prose?: GazetteProse, opts: FrontOptions = {}): DiscordMessage {
  const title = art(opts.assetsDir ?? defaultAssetsDir(), "title.webp");
  const date = frontDate(facts.night);
  const lead = frontLead(facts, prose, DISCORD);
  const parts: DiscordChild[] = [
    ...(title ? [{ type: 12, items: [{ media: { url: `attachment://${title.name}` }, description: "The Night Shift Gazette" }] } satisfies DiscordGallery] : []),
    text(`# The Night Shift Gazette${date ? `\n-# ${date}` : ""}`),
    separator(),
    text(`## 🕵️ ${lead.headline}\n${lead.sentence}`),
    text(`\`\`\`ansi\n${tallyLine(facts, true)}\n\`\`\``),
  ];
  const attention = attentionList(facts, DISCORD);
  if (attention.length) parts.push(text(`${DISCORD.bold("👀 Needs a human")}\n${attention.join("\n")}`));
  const url = safeExternalUrl(opts.pagesUrl ?? gazettePagesUrl(facts.night));
  if (url) parts.push({ type: 1, components: [linkButton("Read the full Gazette", url, "📰")] });
  const message: DiscordMessage = {
    flags: IS_COMPONENTS_V2,
    components: [{ type: 17, accent_color: GAZETTE_COLOR, components: parts }],
    ...(title ? { files: [title] } : {}),
    allowedMentions: { parse: [] },
  };
  return clipTexts(message);
}

export interface DiscordChannel {
  send(message: DiscordMessage): Promise<{ id: string }>;
}

/** The narrator's line before the paper ("Town, wake up", or the early edition's header). */
export function introMessage(content: string): DiscordMessage {
  return { flags: IS_COMPONENTS_V2, components: [{ type: 17, accent_color: GAZETTE_COLOR, components: [text(content)] }], allowedMentions: { parse: [] } };
}

/** Posts the intro line if any, the front page, then one card per case (CASE #1, #2…); returns the message ids. */
export async function postGazetteToDiscord(
  facts: GazetteFacts,
  channel: DiscordChannel,
  prose?: GazetteProse,
  opts: FrontOptions & { intro?: string } = {},
): Promise<string[]> {
  const ids = opts.intro ? [(await channel.send(introMessage(opts.intro))).id] : [];
  ids.push((await channel.send(totalsMessage(facts, prose, opts))).id);
  for (const [i, c] of facts.cases.entries()) ids.push((await channel.send(caseMessage(c, facts.night, { n: i + 1, ...opts }))).id);
  return ids;
}

/** The part of a discord.js button, modal-submit or slash-command interaction the bot uses. */
export interface DiscordInteraction {
  /** Buttons and modals only. */
  customId?: string;
  user: { id: string; username: string };
  /** The member's roles: ids from the API, or discord.js's role manager. */
  member?: { roles?: readonly string[] | { cache: { keys(): Iterable<string> } } } | null;
  guildId?: string | null;
  channelId?: string | null;
  isButton(): boolean;
  isModalSubmit(): boolean;
  isChatInputCommand?(): boolean;
  commandName?: string;
  options?: { getNumber(name: string): number | null };
  reply(payload: object): Promise<unknown>;
  deferReply(payload: object): Promise<unknown>;
  editReply(payload: object): Promise<unknown>;
  showModal(modal: object): Promise<unknown>;
  fields?: { getTextInputValue(id: string): string };
}

function rejectModal(night: string, caseId: string): object {
  return {
    title: clamp(`Reject ${caseId}`, 45),
    custom_id: customId("reject", night, caseId),
    components: [
      {
        type: 1,
        components: [{ type: 4, custom_id: "reason", label: "Why reject this repair?", style: 2, required: true, max_length: 500 }],
      },
    ],
  };
}

/** A private reply holds at most 2000 characters. */
export const REPLY_MAX = 2000;

/** The file part of a node id linked to GitHub, the rest in code; the whole id in code without a link. */
const nodeLink = (t: NodeId) =>
  t.url ? `[${DISCORD.code(t.path)}](${t.url.replace(/\(/g, "%28").replace(/\)/g, "%29")})${t.rest ? DISCORD.code(t.rest) : ""}` : DISCORD.code(t.id);

const block = (lines: readonly string[]) => ["```", ...lines.map(safeExcerpt), "```"];

function evidenceText(report: EvidenceReport, attached: boolean, level: (typeof EVIDENCE_LEVELS)[number]): string {
  const c = report.case;
  const status = cardStatus(c);
  const lines = [`🔎 ${DISCORD.bold(DISCORD.text(evidenceTitle(c, report.n)))}`, `${status.emoji} ${DISCORD.text(status.label)}`];
  const tests = evidenceTests(c);
  if (tests.culprits.length) {
    lines.push("", `🔪 ${DISCORD.bold("Who did it")}`, ...tests.culprits.map(nodeLink), ...(tests.more > 0 ? [`and ${tests.more} more`] : []));
  }
  if (tests.victim) lines.push("", `🩸 ${DISCORD.bold("Who got hurt")}`, nodeLink(tests.victim));
  const runs = runLines(c, level.rows);
  if (runs.length) lines.push("", `🔬 ${DISCORD.bold("Every run we did")}`, ...block(runs));
  const checks = checkLines(c, level.details);
  if (checks.length) lines.push("", `🧪 ${DISCORD.bold("Every check of the fix")}`, ...block(checks));
  const page = report.pageUrl ? `📄 [Full evidence page](${report.pageUrl})` : attached ? "📎 The full evidence page is attached." : PRIVATE_PAGE;
  lines.push("", page);
  return lines.join("\n");
}

/**
 * The Evidence button's private reply: the case's status label (never the raw verdict), the full
 * node ids linked to GitHub, every run and every check in plain words, and the public evidence page,
 * or the page attached when the night isn't public. Over 2000 characters, the check details go
 * first, then the rows beyond six. Never a local path.
 */
export function evidenceReply(report: EvidenceReport, attached: boolean): string {
  for (const level of EVIDENCE_LEVELS) {
    const content = evidenceText(report, attached, level);
    if (Array.from(content).length <= REPLY_MAX) return content;
  }
  return fitReply(evidenceText(report, attached, EVIDENCE_LEVELS[EVIDENCE_LEVELS.length - 1] as (typeof EVIDENCE_LEVELS)[number]), REPLY_MAX);
}

function answer(outcome: ReviewOutcome): object {
  const file = !outcome.evidence?.pageUrl && outcome.evidencePath && existsSync(outcome.evidencePath) ? outcome.evidencePath : undefined;
  const content = outcome.evidence ? evidenceReply(outcome.evidence, Boolean(file)) : `${outcome.ok ? "✅" : "⛔"} ${outcome.message}`;
  return { content, allowedMentions: { parse: [] }, ...(file ? { files: [{ attachment: file, name: basename(file) }] } : {}) };
}

/** The Print the early edition button. */
export const EARLY_EDITION_ID = "mafia:early-edition";

/** The slash commands, registered on the channel's guild (`applications.commands`). */
export const DISCORD_COMMANDS = [
  {
    name: "goodnight",
    description: "Night falls: start the night shift (operators)",
    options: [{ type: 10, name: "hours", description: "How long it works (default 6.5, at most 8)", required: false, min_value: 0.25, max_value: 8 }],
  },
  { name: "wakeup", description: "Town, wake up: deliver the morning paper" },
  { name: "nightshift", description: "How the night shift is doing" },
] as const;

function rolesOf(interaction: DiscordInteraction): string[] {
  const roles = interaction.member?.roles;
  if (!roles) return [];
  return Array.isArray(roles) ? [...(roles as readonly string[])] : [...(roles as { cache: { keys(): Iterable<string> } }).cache.keys()];
}

const refusalOf = (interaction: DiscordInteraction, bot: BotOptions) => operatorRefusal(bot.env ?? {}, "discord", interaction.user.id, rolesOf(interaction));

function replyPayload(reply: Reply): object {
  const components = reply.earlyEdition ? [{ type: 1, components: [{ type: 2, style: 1, label: "Print the early edition", emoji: { name: "🗞️" }, custom_id: EARLY_EDITION_ID }] }] : [];
  return { content: reply.text, allowedMentions: { parse: [] }, ...(reply.ephemeral ? { flags: EPHEMERAL } : {}), ...(components.length ? { components } : {}) };
}

/** A link to the first message of a paper posted to this guild's channel. */
function paperLink(interaction: DiscordInteraction, channelId: string | undefined) {
  return (posted: Posted) => {
    const first = posted.discord?.[0];
    return first && channelId && interaction.guildId ? `https://discord.com/channels/${interaction.guildId}/${channelId}/${first}` : undefined;
  };
}

/** Answers an `Answer`: the reply at once, or deferred (privately) while the paper is posted. */
async function answerWith(interaction: DiscordInteraction, answer: Answer): Promise<void> {
  if (!answer.follow) {
    await interaction.reply(replyPayload(answer.reply));
    return;
  }
  await interaction.deferReply({ flags: EPHEMERAL });
  await interaction.editReply(replyPayload(answer.reply));
  await interaction.editReply(replyPayload(await answer.follow()));
}

/** /goodnight, /wakeup and /nightshift. */
async function handleCommand(interaction: DiscordInteraction, bot: BotOptions): Promise<void> {
  const narrator = bot.narrator;
  if (!narrator) return;
  const asker: Asker = { by: interaction.user.username, link: paperLink(interaction, bot.channelId) };
  const refusal = refusalOf(interaction, bot);
  if (refusal) asker.refusal = refusal;
  if (interaction.commandName === "goodnight") {
    await interaction.reply(replyPayload(narrator.goodnight(interaction.options?.getNumber("hours"), asker)));
  } else if (interaction.commandName === "wakeup") {
    const where = interaction.channelId;
    const { channelFor, paperElsewhere } = bot;
    if (where && bot.channelId && where !== bot.channelId && channelFor && paperElsewhere) {
      const here: Asker = {
        ...asker,
        link: (posted) => {
          const first = posted.elsewhere?.[where]?.[0];
          return first && interaction.guildId ? `https://discord.com/channels/${interaction.guildId}/${where}/${first}` : undefined;
        },
      };
      await answerWith(interaction, narrator.wakeupElsewhere(where, here, async (night) => paperElsewhere(night, where, await channelFor(where))));
      return;
    }
    await answerWith(interaction, narrator.wakeup(asker));
  } else if (interaction.commandName === "nightshift") {
    await interaction.reply(replyPayload(narrator.nightshift()));
  }
}

/**
 * Handles one interaction: a slash command, a button press, or the Reject reason modal. Approve and
 * Reject are for operators only; Reject then checks the run guard and asks for the reason. Every
 * button's outcome is answered privately (ephemeral).
 */
export async function handleInteraction(interaction: DiscordInteraction, reviewer: Reviewer, bot: BotOptions = {}): Promise<void> {
  if (interaction.isChatInputCommand?.()) {
    await handleCommand(interaction, bot);
    return;
  }
  if (interaction.isButton() && interaction.customId === EARLY_EDITION_ID && bot.narrator) {
    const asker: Asker = { by: interaction.user.username, link: paperLink(interaction, bot.channelId) };
    const refusal = refusalOf(interaction, bot);
    if (refusal) asker.refusal = refusal;
    await answerWith(interaction, bot.narrator.earlyEdition(asker));
    return;
  }
  const target = parseCustomId(interaction.customId ?? "");
  if (!target) return;
  const { action, night, caseId } = target;
  const by = interaction.user.username;
  if (action !== "evidence") {
    const refusal = refusalOf(interaction, bot);
    if (refusal) {
      await interaction.reply({ content: `⛔ ${refusal}`, flags: EPHEMERAL });
      return;
    }
  }
  if (interaction.isModalSubmit()) {
    if (action !== "reject") return;
    await interaction.deferReply({ flags: EPHEMERAL });
    const reason = interaction.fields?.getTextInputValue("reason") ?? "";
    await interaction.editReply(answer(await reviewer.review("reject", night, caseId, { by, reason })));
    return;
  }
  if (!interaction.isButton()) return;
  if (action === "reject") {
    const refusal = await reviewer.refusal(night);
    if (refusal) await interaction.reply({ content: `⛔ ${refusal}`, flags: EPHEMERAL });
    else await interaction.showModal(rejectModal(night, caseId));
    return;
  }
  await interaction.deferReply({ flags: EPHEMERAL });
  await interaction.editReply(answer(await reviewer.review(action, night, caseId, { by })));
}

/** The parts of discord.js (v14) the bot uses. */
export interface DiscordModule {
  Client: new (options: { intents: number[]; rest?: { makeRequest: typeof fetch } }) => DiscordClient;
  GatewayIntentBits: { Guilds: number };
  Events: { ClientReady: string; InteractionCreate: string };
}
export interface DiscordClient {
  once(event: string, listener: (...args: unknown[]) => void): unknown;
  on(event: string, listener: (...args: never[]) => void): unknown;
  login(token: string): Promise<unknown>;
  destroy(): Promise<void> | void;
  channels: { fetch(id: string): Promise<unknown> };
  /** Set once the client is ready. */
  application?: { commands: { set(data: readonly object[]): Promise<unknown> } } | null;
}

/**
 * Registers the slash commands globally, so they work in every server the bot is added to, and
 * clears the guild copies an older version registered on the configured channel's server.
 */
export async function registerDiscordCommands(client: DiscordClient, channelId: string): Promise<void> {
  if (!client.application) throw new Error("the Discord client has no application, so /goodnight, /wakeup and /nightshift are not registered");
  await client.application.commands.set(DISCORD_COMMANDS);
  const channel = (await client.channels.fetch(channelId)) as { guild?: { commands?: { set(data: readonly object[]): Promise<unknown> } } } | null;
  // Without this, the home server would list every command twice (guild and global).
  await channel?.guild?.commands?.set([]);
}

export type ModuleLoader = (name: string) => Promise<unknown>;

/** Imports an optional dependency by name (not resolved at build time). */
export const importModule: ModuleLoader = async (name) => {
  try {
    return (await import(name)) as unknown;
  } catch (error) {
    throw new Error(`${name} is not installed (run npm install): ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
};

/** Logs in (gateway, the Guilds intent only) and waits until the client is ready. */
async function login(config: DiscordConfig, load: ModuleLoader): Promise<{ client: DiscordClient; mod: DiscordModule }> {
  const mod = (await load("discord.js")) as DiscordModule;
  // discord.js's own undici 6 would send through the undici 8 global dispatcher Slack installs, which rejects Node's FormData.
  const client = new mod.Client({ intents: [mod.GatewayIntentBits.Guilds], rest: { makeRequest: fetch } });
  const ready = new Promise<void>((resolve) => client.once(mod.Events.ClientReady, () => resolve()));
  await client.login(config.token);
  await ready;
  return { client, mod };
}

/** Connects to post: the configured channel and a way to disconnect. */
export async function connectDiscord(
  config: DiscordConfig,
  load: ModuleLoader = importModule,
): Promise<{ channel: DiscordChannel; close: () => Promise<void> }> {
  const { client } = await login(config, load);
  const close = async () => {
    await client.destroy();
  };
  try {
    return { channel: await sendableChannel(client, config.channelId), close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** The text channel `id`, for posting; throws when it isn't one the bot can post in. */
async function sendableChannel(client: DiscordClient, id: string): Promise<DiscordChannel> {
  const channel = (await client.channels.fetch(id)) as { send?: (message: DiscordMessage) => Promise<{ id: string }> } | null;
  if (!channel || typeof channel.send !== "function") throw new Error(`Discord channel ${id} is not a text channel the bot can post in`);
  const send = channel.send.bind(channel);
  return { send: (message) => send(message) };
}

/**
 * Runs the bot: answers the Gazette's buttons until stopped. With a narrator, it registers and
 * answers /goodnight, /wakeup and /nightshift on the configured channel's server.
 */
export async function startDiscordBot(
  config: DiscordConfig,
  reviewer: Reviewer,
  load: ModuleLoader = importModule,
  log: (line: string) => void = console.error,
  bot: BotOptions = {},
): Promise<{ stop: () => Promise<void> }> {
  const { client, mod } = await login(config, load);
  const options: BotOptions = { ...bot, channelId: config.channelId, channelFor: (id) => sendableChannel(client, id) };
  if (bot.narrator) {
    try {
      await registerDiscordCommands(client, config.channelId);
    } catch (error) {
      log(`discord: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  client.on(mod.Events.InteractionCreate, (interaction: DiscordInteraction) => {
    handleInteraction(interaction, reviewer, options).catch((error: unknown) => log(`discord: ${error instanceof Error ? error.message : String(error)}`));
  });
  return {
    stop: async () => {
      await client.destroy();
    },
  };
}
