import { existsSync } from "node:fs";
import { basename } from "node:path";
import { verdictCopy } from "../report/copy.js";
import { leadOf, type GazetteCase, type GazetteFacts, type GazetteProse } from "../report/gazette.js";
import { DISCORD, attentionHeading, attentionList, caseFacts, caseTitle, clip, gazetteTitle, prUrl, projectLine, spendLine } from "./format.js";
import { REVIEW_ACTIONS, type ReviewAction, type Reviewer, type ReviewOutcome } from "./review.js";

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

/** Discord API JSON (discord.js accepts it as is). */
export interface DiscordButton {
  type: 2;
  style: 1 | 2 | 3 | 4;
  label: string;
  emoji: { name: string };
  custom_id: string;
}
export interface DiscordRow {
  type: 1;
  components: DiscordButton[];
}
export interface DiscordEmbed {
  title: string;
  description?: string;
  color: number;
  fields: { name: string; value: string; inline?: boolean }[];
  url?: string;
  footer?: { text: string };
}
export interface DiscordMessage {
  embeds: DiscordEmbed[];
  components: DiscordRow[];
  /** discord.js send option: no message of the Gazette may ping anyone. */
  allowedMentions: { parse: [] };
}

const EPHEMERAL = 64;
/** Discord's embed limits. */
export const DISCORD_LIMITS = { title: 256, description: 4096, fieldName: 256, fieldValue: 1024, fields: 25, footer: 2048, embed: 6000, embeds: 10 } as const;
const FIELD_MAX = DISCORD_LIMITS.fieldValue;
const clamp = clip;

/** The Gazette's embed colour (brand cobalt). */
export const GAZETTE_COLOR = 0x2056b8;
export const CASE_COLORS = { approved: 0xbeff46, awaiting: 0x8bc7ff, rejected: 0xff9f97, other: 0xa7c3ef } as const;

/** Fixed and approved by SonarQube: lime; fixed, awaiting review or cause proven: sky; fix rejected or run failed: coral; else grey-blue. */
export function colorOf(verdict: string): number {
  if (verdict === "repaired") return CASE_COLORS.approved;
  if (verdict.startsWith("repair-rejected") || verdict === "failed") return CASE_COLORS.rejected;
  if (verdict === "verified-locally:no-gate" || verdict === "proven") return CASE_COLORS.awaiting;
  return CASE_COLORS.other;
}

const embedSize = (e: DiscordEmbed) =>
  [e.title, e.description ?? "", e.footer?.text ?? "", ...e.fields.flatMap((f) => [f.name, f.value])].reduce((n, s) => n + Array.from(s).length, 0);

/** Every Discord limit applied: each part clipped, at most 25 fields, and fields dropped from the end past 6000 characters. */
export function withinLimits(embed: DiscordEmbed): DiscordEmbed {
  const e: DiscordEmbed = {
    ...embed,
    title: clamp(embed.title, DISCORD_LIMITS.title),
    ...(embed.description !== undefined ? { description: clamp(embed.description, DISCORD_LIMITS.description) } : {}),
    ...(embed.footer ? { footer: { text: clamp(embed.footer.text, DISCORD_LIMITS.footer) } } : {}),
    fields: embed.fields
      .slice(0, DISCORD_LIMITS.fields)
      .map((f) => ({ ...f, name: clamp(f.name, DISCORD_LIMITS.fieldName), value: clamp(f.value || "\u200b", FIELD_MAX) })),
  };
  while (e.fields.length && embedSize(e) > DISCORD_LIMITS.embed) e.fields.pop();
  if (embedSize(e) > DISCORD_LIMITS.embed && e.description) e.description = clamp(e.description, Math.max(1, DISCORD_LIMITS.embed - embedSize({ ...e, description: "" })));
  return e;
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

const button = (style: DiscordButton["style"], emoji: string, label: string, id: string): DiscordButton => ({
  type: 2,
  style,
  label,
  emoji: { name: emoji },
  custom_id: id,
});

/**
 * One embed per case, coloured by outcome, with the friendly label, one compact proof line and the
 * checks line (never a full order or a traceback); ✅ Approve and ❌ Reject when it has a PR, and always 🔁 Evidence.
 */
export function caseMessage(c: GazetteCase, night: string): DiscordMessage {
  const fields: DiscordEmbed["fields"] = caseFacts(c, DISCORD).map(([name, value]) => ({ name, value }));
  const url = prUrl(c);
  if (c.pr && url) fields.push({ name: "Pull request", value: `[#${c.pr.number}](${url})` });
  const buttons: DiscordButton[] = [];
  if (c.pr) {
    buttons.push(button(3, "✅", "Approve", customId("approve", night, c.caseId)));
    buttons.push(button(4, "❌", "Reject", customId("reject", night, c.caseId)));
  }
  buttons.push(button(2, "🔁", "Evidence", customId("evidence", night, c.caseId)));
  const project = projectLine(c);
  const embed = withinLimits({
    title: caseTitle(c, DISCORD),
    color: colorOf(c.verdict),
    fields,
    description: [DISCORD.text(verdictCopy(c.verdict).explanation), ...(project ? [DISCORD.text(project)] : [])].join("\n"),
    ...(url ? { url } : {}),
  });
  return { embeds: [embed], components: [{ type: 1, components: buttons }], allowedMentions: { parse: [] } };
}

/**
 * The Gazette embed: "The Night Shift Gazette · 20 Dec 2026" in cobalt, the bold headline then the
 * intro, one "Needs a human" field (five cases, then "and N more"), and the spend and score in the footer.
 */
export function totalsMessage(facts: GazetteFacts, prose?: GazetteProse): DiscordMessage {
  const lead = leadOf(facts, prose);
  const fields: DiscordEmbed["fields"] = [];
  const heading = attentionHeading(facts);
  if (heading) fields.push({ name: heading, value: attentionList(facts, DISCORD).join("\n") });
  const embed = withinLimits({
    title: gazetteTitle(facts.night),
    description: `${DISCORD.bold(DISCORD.text(lead.headline))}\n${DISCORD.text(lead.intro)}`,
    color: GAZETTE_COLOR,
    fields,
    footer: { text: spendLine(facts) },
  });
  return { embeds: [embed], components: [], allowedMentions: { parse: [] } };
}

export interface DiscordChannel {
  send(message: DiscordMessage): Promise<{ id: string }>;
}

/** Posts the header, then one message per case; returns the message ids. */
export async function postGazetteToDiscord(facts: GazetteFacts, channel: DiscordChannel, prose?: GazetteProse): Promise<string[]> {
  const ids = [(await channel.send(totalsMessage(facts, prose))).id];
  for (const c of facts.cases) ids.push((await channel.send(caseMessage(c, facts.night))).id);
  return ids;
}

/** The part of a discord.js button or modal-submit interaction the bot uses. */
export interface DiscordInteraction {
  customId: string;
  user: { id: string; username: string };
  isButton(): boolean;
  isModalSubmit(): boolean;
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

function answer(outcome: ReviewOutcome): object {
  const lines = [`${outcome.ok ? "✅" : "⛔"} ${outcome.message}`];
  if (outcome.evidencePath) lines.push(`Evidence page: ${outcome.evidencePath}`);
  const files =
    outcome.evidencePath && existsSync(outcome.evidencePath) ? [{ attachment: outcome.evidencePath, name: basename(outcome.evidencePath) }] : [];
  return { content: lines.join("\n"), ...(files.length ? { files } : {}) };
}

/**
 * Handles one interaction: a button press, or the Reject reason modal. Reject first checks the run
 * guard and then asks for the reason; every outcome is answered privately (ephemeral).
 */
export async function handleInteraction(interaction: DiscordInteraction, reviewer: Reviewer): Promise<void> {
  const target = parseCustomId(interaction.customId);
  if (!target) return;
  const { action, night, caseId } = target;
  const by = interaction.user.username;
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
  Client: new (options: { intents: number[] }) => DiscordClient;
  GatewayIntentBits: { Guilds: number };
  Events: { ClientReady: string; InteractionCreate: string };
}
export interface DiscordClient {
  once(event: string, listener: (...args: unknown[]) => void): unknown;
  on(event: string, listener: (...args: never[]) => void): unknown;
  login(token: string): Promise<unknown>;
  destroy(): Promise<void> | void;
  channels: { fetch(id: string): Promise<unknown> };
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
  const client = new mod.Client({ intents: [mod.GatewayIntentBits.Guilds] });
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
  const channel = (await client.channels.fetch(config.channelId)) as { send?: (message: DiscordMessage) => Promise<{ id: string }> } | null;
  if (!channel || typeof channel.send !== "function") {
    await close();
    throw new Error(`Discord channel ${config.channelId} is not a text channel the bot can post in`);
  }
  const send = channel.send.bind(channel);
  return { channel: { send: (message) => send(message) }, close };
}

/** Runs the bot: answers the Gazette's buttons until stopped. */
export async function startDiscordBot(
  config: DiscordConfig,
  reviewer: Reviewer,
  load: ModuleLoader = importModule,
  log: (line: string) => void = console.error,
): Promise<{ stop: () => Promise<void> }> {
  const { client, mod } = await login(config, load);
  client.on(mod.Events.InteractionCreate, (interaction: DiscordInteraction) => {
    handleInteraction(interaction, reviewer).catch((error: unknown) => log(`discord: ${error instanceof Error ? error.message : String(error)}`));
  });
  return {
    stop: async () => {
      await client.destroy();
    },
  };
}
