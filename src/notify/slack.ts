import { verdictCopy } from "../report/copy.js";
import { leadOf, type GazetteCase, type GazetteFacts, type GazetteProse } from "../report/gazette.js";
import { importModule, type ModuleLoader } from "./discord.js";
import { SLACK, attentionHeading, attentionList, caseFacts, caseTitle, clip, gazetteTitle, plainSafe, prUrl, projectLine, spendLine } from "./format.js";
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

/** The same case report as Discord, with the same three buttons. */
export function caseBlocks(c: GazetteCase, night: string): SlackMessage {
  const value = JSON.stringify({ night, caseId: c.caseId });
  const button = (action: ReviewAction, text: string, style?: "primary" | "danger") => ({
    type: "button",
    action_id: ACTION_IDS[action],
    text: plain(text),
    value,
    ...(style ? { style } : {}),
  });
  const elements = [
    ...(c.pr ? [button("approve", "✅ Approve", "primary"), button("reject", "❌ Reject", "danger")] : []),
    button("evidence", "🔁 Evidence"),
  ];
  const project = projectLine(c);
  const url = prUrl(c);
  const lines = [
    SLACK.text(verdictCopy(c.verdict).explanation),
    ...(project ? [SLACK.text(project)] : []),
    ...caseFacts(c, SLACK).map(([name, value]) => `${SLACK.bold(`${name}:`)} ${value}`),
    ...(c.pr && url ? [`${SLACK.bold("Pull request:")} <${url}|#${c.pr.number}>`] : []),
  ];
  const blocks: SlackBlock[] = [{ type: "header", text: plain(caseTitle(c)) }, section(lines.join("\n"))];
  blocks.push({ type: "actions", block_id: `mafia_case_${c.caseId}`.slice(0, 255), elements });
  return message(caseTitle(c, SLACK), blocks);
}

/**
 * The Gazette's header: a plain-text header with the dated title, the bold headline and intro, one
 * "Needs a human" section and the spend and score as context. The fallback text names the date,
 * the headline and how many cases need a human.
 */
export function totalsBlocks(facts: GazetteFacts, prose?: GazetteProse): SlackMessage {
  const title = gazetteTitle(facts.night);
  const lead = leadOf(facts, prose);
  const blocks: SlackBlock[] = [{ type: "header", text: plain(title) }, section(`${SLACK.bold(SLACK.text(lead.headline))}\n${SLACK.text(lead.intro)}`)];
  const heading = attentionHeading(facts);
  if (heading) blocks.push(section([SLACK.bold(heading), ...attentionList(facts, SLACK).map((line) => `• ${line}`)].join("\n")));
  blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: clamp(SLACK.text(spendLine(facts)), SECTION_MAX) }] });
  const fallback = `${title}: ${SLACK.text(lead.headline)} ${heading ?? "No case needs a human."}`;
  return message(fallback, blocks);
}

export interface SlackPoster {
  postMessage(args: { channel: string } & SlackMessage): Promise<{ ts?: string }>;
}

/** Posts the header, then one message per case; returns the message timestamps. */
export async function postGazetteToSlack(facts: GazetteFacts, poster: SlackPoster, channel: string, prose?: GazetteProse): Promise<string[]> {
  const stamps = [(await poster.postMessage({ channel, ...totalsBlocks(facts, prose) })).ts ?? ""];
  for (const c of facts.cases) stamps.push((await poster.postMessage({ channel, ...caseBlocks(c, facts.night) })).ts ?? "");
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
}
export interface SlackViewArgs {
  ack(): Promise<void>;
  body: { user: SlackUser };
  view: { private_metadata: string; state: { values: Record<string, Record<string, { value?: string | null }>> } };
  client: SlackClient;
}
/** The parts of a Bolt `App` the handlers register on. */
export interface SlackApp {
  action(actionId: string, handler: (args: SlackActionArgs) => Promise<void>): unknown;
  view(callbackId: string, handler: (args: SlackViewArgs) => Promise<void>): unknown;
}

const nameOf = (user: SlackUser) => user.username ?? user.name ?? user.id;
const text = (outcome: ReviewOutcome) =>
  [`${outcome.ok ? "✅" : "⛔"} ${outcome.message}`, ...(outcome.evidencePath ? [`Evidence page: ${outcome.evidencePath}`] : [])].join("\n");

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
export function registerSlackHandlers(app: SlackApp, reviewer: Reviewer): void {
  for (const action of ["approve", "evidence"] as const) {
    app.action(ACTION_IDS[action], async ({ ack, body, action: pressed, client }) => {
      await ack();
      const target = caseOf(pressed.value);
      const channel = body.channel?.id;
      if (!target || !channel) return;
      const outcome = await reviewer.review(action, target.night, target.caseId, { by: nameOf(body.user) });
      await client.chat.postEphemeral({ channel, user: body.user.id, text: text(outcome) });
    });
  }
  app.action(ACTION_IDS.reject, async ({ ack, body, action: pressed, client }) => {
    await ack();
    const target = caseOf(pressed.value);
    const channel = body.channel?.id;
    if (!target || !channel || !body.trigger_id) return;
    const refusal = await reviewer.refusal(target.night);
    if (refusal) {
      await client.chat.postEphemeral({ channel, user: body.user.id, text: `⛔ ${refusal}` });
      return;
    }
    await client.views.open({ trigger_id: body.trigger_id, view: rejectView(target.night, target.caseId, channel) });
  });
  app.view(REJECT_VIEW_ID, async ({ ack, body, view, client }) => {
    await ack();
    const meta = JSON.parse(view.private_metadata) as { night: string; caseId: string; channel: string };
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
  client: { chat: { postMessage(args: { channel: string } & SlackMessage): Promise<{ ts?: string }> } };
  start(): Promise<unknown>;
  stop(): Promise<unknown>;
}

async function boltApp(config: SlackConfig, load: ModuleLoader): Promise<BoltApp> {
  const { App } = (await load("@slack/bolt")) as BoltModule;
  return new App({ token: config.botToken, appToken: config.appToken, socketMode: true });
}

/** A poster for the configured workspace (Web API through the app's client; no socket is opened). */
export async function connectSlack(config: SlackConfig, load: ModuleLoader = importModule): Promise<SlackPoster> {
  const app = await boltApp(config, load);
  return { postMessage: (args) => app.client.chat.postMessage(args) };
}

/** Runs the Slack app over Socket Mode: answers the Gazette's buttons until stopped. */
export async function startSlackBot(
  config: SlackConfig,
  reviewer: Reviewer,
  load: ModuleLoader = importModule,
): Promise<{ stop: () => Promise<void> }> {
  const app = await boltApp(config, load);
  registerSlackHandlers(app, reviewer);
  await app.start();
  return {
    stop: async () => {
      await app.stop();
    },
  };
}
