import { existsSync } from "node:fs";
import { basename } from "node:path";
import { verdictCopy, verdictHeading } from "../report/copy.js";
import {
  attentionLines,
  caseLines,
  caseTestIds,
  evidenceTable,
  needsHuman,
  leadOf,
  totalsLines,
  type GazetteCase,
  type GazetteFacts,
  type GazetteProse,
} from "../report/gazette.js";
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
}
export interface DiscordMessage {
  embeds: DiscordEmbed[];
  components: DiscordRow[];
}

const EPHEMERAL = 64;
const FIELD_MAX = 1024;
const clamp = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);
const COLORS = { repaired: 0x2e7d32, rejected: 0xb71c1c, proven: 0x1565c0, other: 0x616161 };

function colorOf(verdict: string): number {
  if (verdict === "repaired" || verdict === "verified-locally:no-gate") return COLORS.repaired;
  if (verdict.startsWith("repair-rejected") || verdict === "failed") return COLORS.rejected;
  if (verdict === "proven") return COLORS.proven;
  return COLORS.other;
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

/** One embed per case, with ✅ Approve and ❌ Reject when it has a PR, and always 🔁 Evidence. */
export function caseMessage(c: GazetteCase, night: string): DiscordMessage {
  const fields: DiscordEmbed["fields"] = caseLines(c)
    .filter((line) => !line.startsWith("Repo: "))
    .map((line) => {
      const at = line.indexOf(": ");
      // A line without a "Name: " prefix (e.g. "Leak not classified") is its own value.
      if (at < 0) return { name: "\u200b", value: clamp(line, FIELD_MAX) };
      return { name: line.slice(0, at), value: clamp(line.slice(at + 2), FIELD_MAX) };
    });
  if (c.evidence.length) {
    fields.push({ name: "What we ran", value: clamp(evidenceTable(c.evidence, caseTestIds(c), c.victim).map((line) => `• ${line}`).join("\n"), FIELD_MAX) });
  }
  const buttons: DiscordButton[] = [];
  if (c.pr) {
    buttons.push(button(3, "✅", "Approve", customId("approve", night, c.caseId)));
    buttons.push(button(4, "❌", "Reject", customId("reject", night, c.caseId)));
  }
  buttons.push(button(2, "🔁", "Evidence", customId("evidence", night, c.caseId)));
  const embed: DiscordEmbed = {
    title: clamp(`Case ${c.caseId}: ${verdictHeading(c.verdict)}`, 256),
    color: colorOf(c.verdict),
    fields: fields.slice(0, 25),
    description: clamp([verdictCopy(c.verdict).explanation, ...(c.repo ? [`${c.repo}${c.commit ? ` @ ${c.commit}` : ""}`] : [])].join("\n"), 4096),
    ...(c.pr ? { url: c.pr.url } : {}),
  };
  return { embeds: [embed], components: [{ type: 1, components: buttons }] };
}

/** The Gazette's header: totals, then "Needs a human" when anything was rejected or failed. */
export function totalsMessage(facts: GazetteFacts, prose?: GazetteProse): DiscordMessage {
  const lead = leadOf(facts, prose);
  const description = [`**${lead.headline}**`, lead.intro, "", ...totalsLines(facts.counts, facts.score)].join("\n");
  const fields: DiscordEmbed["fields"] = [];
  if (facts.needsAttention.length) {
    fields.push({
      name: needsHuman(facts.needsAttention.length),
      value: clamp(attentionLines(facts).map((item) => `• ${item.caseId}: ${item.reason}`).join("\n"), FIELD_MAX),
    });
  }
  if (prose) fields.push({ name: "\u200b", value: clamp(prose.signoff, FIELD_MAX) });
  return {
    embeds: [{ title: `📰 The Night Shift Gazette: ${facts.night}`, description: clamp(description, 4096), color: 0x1d1c1d, fields }],
    components: [],
  };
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
