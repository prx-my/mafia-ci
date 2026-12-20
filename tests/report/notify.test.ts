import { describe, expect, it } from "vitest";
import {
  caseMessage,
  connectDiscord,
  discordConfig,
  importModule,
  startDiscordBot,
  handleInteraction,
  parseCustomId,
  postGazetteToDiscord,
  totalsMessage,
  type DiscordInteraction,
} from "../../src/notify/discord.js";
import type { Reviewer, ReviewOutcome } from "../../src/notify/review.js";
import {
  caseBlocks,
  connectSlack,
  postGazetteToSlack,
  registerSlackHandlers,
  slackConfig,
  startSlackBot,
  totalsBlocks,
  type SlackApp,
} from "../../src/notify/slack.js";
import { buildGazette, unknownNumbers, type GazetteFacts } from "../../src/report/gazette.js";
import { NIGHT, VICTIM, nightLog, nightRecords } from "./fixtures.js";
import { smokeFacts } from "./smoke-fixture.js";

const facts = (): GazetteFacts =>
  buildGazette({ night: NIGHT, log: nightLog(), cases: nightRecords(), experiments: 412, repeated: 0, spendUsd: 3.25 });
const byId = (id: string) => facts().cases.find((c) => c.caseId === id) as GazetteFacts["cases"][number];

/** A reviewer that records its calls; `open` makes the run guard refuse. */
function fakeReviewer(open = false) {
  const calls: unknown[][] = [];
  const reviewer: Reviewer = {
    refusal: async () => (open ? "The night run is still open; the buttons work once it ends." : undefined),
    review: async (action, night, caseId, opts): Promise<ReviewOutcome> => {
      calls.push([action, night, caseId, opts]);
      if (open) return { ok: false, message: "The night run is still open; the buttons work once it ends." };
      return { ok: true, message: `${action} done`, ...(action === "evidence" ? { evidencePath: "/tmp/mdutils.html" } : {}) };
    },
  };
  return { reviewer, calls };
}

describe("config from the environment", () => {
  it("names every missing variable and reads only the env it is given", () => {
    expect(() => discordConfig({})).toThrow(/DISCORD_BOT_TOKEN, DISCORD_CHANNEL_ID/);
    expect(() => slackConfig({ SLACK_BOT_TOKEN: "xoxb-1" })).toThrow(/SLACK_APP_TOKEN, SLACK_CHANNEL_ID/);
    expect(discordConfig({ DISCORD_BOT_TOKEN: "t", DISCORD_CHANNEL_ID: "c" })).toEqual({ token: "t", channelId: "c" });
    expect(slackConfig({ SLACK_BOT_TOKEN: "b", SLACK_APP_TOKEN: "a", SLACK_CHANNEL_ID: "c" })).toEqual({ botToken: "b", appToken: "a", channelId: "c" });
  });
});

describe("Discord messages", () => {
  it("gives a repaired case an embed with the evidence and all three buttons", () => {
    const message = caseMessage(byId("mdutils"), NIGHT);
    const embed = message.embeds[0];
    expect(embed?.title).toBe("Case mdutils: Fixed and approved by SonarQube");
    const text = JSON.stringify(embed);
    expect(text).toContain("test_new_header");
    expect(text).toContain("On its own: Passed 5 of 5 · Right after `test_create_file`: Failed 1 of 1 · Failing test first: Passed 1 of 1");
    expect(text).toContain('"name":"Checks of the fix","value":"2 of 2 passed"');
    expect(embed?.color).toBe(0xbeff46);
    expect(message.allowedMentions).toEqual({ parse: [] });
    expect(text).not.toMatch(/(?<!\d)\d+\/\d+ failed/);
    expect(text).toContain("pull/42");
    const ids = message.components[0]?.components.map((button) => button.custom_id);
    expect(ids).toEqual([`mafia:approve:${NIGHT}:mdutils`, `mafia:reject:${NIGHT}:mdutils`, `mafia:evidence:${NIGHT}:mdutils`]);
  });

  it("offers only Evidence for a case without a PR", () => {
    const ids = caseMessage(byId("flaky"), NIGHT).components[0]?.components.map((button) => button.custom_id);
    expect(ids).toEqual([`mafia:evidence:${NIGHT}:flaky`]);
  });

  it("keeps embed fields within Discord's limits", () => {
    const big = { ...byId("mdutils"), victim: `${VICTIM}${"x".repeat(3000)}` };
    for (const field of caseMessage(big, NIGHT).embeds[0]?.fields ?? []) expect(field.value.length).toBeLessThanOrEqual(1024);
  });

  it("prints the totals and the attention list, with only the facts' numbers", () => {
    const embed = totalsMessage(facts()).embeds[0];
    const text = [embed?.title, embed?.description, ...(embed?.fields ?? []).flatMap((f) => [f.name, f.value])].join("\n");
    expect(text).toContain("Needs a human · 3 cases");
    // The repaired case's open pull request waits on a human, linked like the Gazette lists it.
    expect(text).toContain("**mdutils**: Approve or reject the fix. [Pull request #42](https://github.com/prx-my/mdutils-mafia/pull/42)");
    expect(unknownNumbers(text, facts())).toEqual([]);
  });

  it("parses its own button ids and nothing else", () => {
    expect(parseCustomId(`mafia:reject:${NIGHT}:my.case-1`)).toEqual({ action: "reject", night: NIGHT, caseId: "my.case-1" });
    expect(parseCustomId("mafia:merge:x:y")).toBeUndefined();
    expect(parseCustomId("other")).toBeUndefined();
  });

  it("never posts a traceback or a long order", () => {
    const smoke = smokeFacts();
    const posted = JSON.stringify([totalsMessage(smoke), ...smoke.cases.map((c) => caseMessage(c, smoke.night))]);
    expect(posted).toContain('The tests couldn\'t start: the Python package \\"google\\" isn\'t installed.');
    expect(posted).toContain("By dawn, 3 failing tests had a proven cause.");
    expect(posted).toContain("Right after `test_create_file`: Failed 1 of 1");
    expect(posted).not.toContain("98 tests");
    expect(posted).not.toContain("conftest.py:26");
    expect(posted).not.toContain("ModuleNotFoundError");
    expect(posted).not.toContain("test_case_17");
  });

  it("posts the totals, then one message per case", async () => {
    const sent: unknown[] = [];
    const ids = await postGazetteToDiscord(facts(), { send: async (payload) => (sent.push(payload), { id: String(sent.length) }) });
    expect(sent).toHaveLength(1 + facts().cases.length);
    expect(ids).toHaveLength(sent.length);
  });
});

describe("the morning notification (handoff §7)", () => {
  const HOSTILE = "@everyone <@123> **x**";
  const ZWSP = "\u200b";
  /** Many cases needing a human, the first with a hostile id. */
  function crowded(n: number): GazetteFacts {
    const smoke = smokeFacts();
    const extra = Array.from({ length: n }, (_, i) => ({ ...(smoke.cases[0] as GazetteFacts["cases"][number]), caseId: i ? `extra-${i}` : HOSTILE }));
    return { ...smoke, cases: [...smoke.cases, ...extra], needsAttention: [...extra.map((c) => ({ caseId: c.caseId, reason: `boom ${HOSTILE}` })), ...smoke.needsAttention] };
  }
  const visibleDiscord = (m: ReturnType<typeof totalsMessage>) =>
    m.embeds.flatMap((e) => [e.title, e.description ?? "", e.footer?.text ?? "", ...e.fields.flatMap((f) => [f.name, f.value])]).join("\n");
  const visibleSlack = (blocks: unknown) => {
    const out: string[] = [];
    const walk = (v: unknown, key = ""): void => {
      // plain_text shows asterisks literally; only mrkdwn can turn them into formatting.
      if (v && typeof v === "object" && (v as { type?: string }).type === "plain_text") {
        expect((v as { text: string }).text).not.toMatch(/@everyone|<@\d/);
        return;
      }
      if (typeof v === "string" && key === "text") out.push(v);
      else if (Array.isArray(v)) v.forEach((x) => walk(x));
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
    };
    walk(blocks);
    return out.join("\n");
  };

  it("gives Discord the dated title, cobalt colour, headline and intro, and the spend footer", () => {
    const smoke = { ...smokeFacts(), score: { cases: 9, notRun: 0, victims: 11, found: 5, wrongCulprit: 0, missed: 6, falsePositive: 0, outOfScope: 11, unlabelled: 2 } };
    const embed = totalsMessage(smoke).embeds[0];
    expect(embed?.title).toBe("The Night Shift Gazette · 20 Dec 2026");
    expect(embed?.color).toBe(0x2056b8);
    expect(embed?.description).toBe(
      "**By dawn, 3 failing tests had a proven cause.**\nMafia CI ran tests 813 times across 13 projects. 1 fix was checked on this machine and awaits SonarQube review. 2 fixes were rejected. 3 runs stopped before reaching a result.",
    );
    expect(embed?.fields).toHaveLength(1);
    expect(embed?.fields[0]?.name).toBe("Needs a human · 5 cases");
    expect(embed?.fields[0]?.value.split("\n")[0]).toBe("**beam**: The tests couldn't start: the Python package \"google\" isn't installed.");
    expect(embed?.footer?.text).toBe("$2.80 spent on AI · Score against known answers: found 5 of 11 known failing tests");
  });

  it("names at most 5 cases, then counts the rest, on both platforms", () => {
    const facts = crowded(4);
    const lines = totalsMessage(facts).embeds[0]?.fields[0]?.value.split("\n") ?? [];
    expect(lines).toHaveLength(6);
    expect(lines[5]).toBe("and 4 more cases");
    expect(totalsMessage(crowded(1)).embeds[0]?.fields[0]?.value.split("\n").at(-1)).toBe("and 1 more case");
    expect(JSON.stringify(totalsBlocks(facts).blocks)).toContain("• and 4 more cases");
    expect(totalsMessage(smokeFacts()).embeds[0]?.fields[0]?.value).not.toContain("more case");
  });

  it.each([
    ["repaired", 0xbeff46],
    ["verified-locally:no-gate", 0x8bc7ff],
    ["proven", 0x8bc7ff],
    ["repair-rejected:fresh-orders", 0xff9f97],
    ["failed", 0xff9f97],
    ["inconclusive:no-repro", 0xa7c3ef],
    ["no victims", 0xa7c3ef],
  ])("colours a %s case %s", (verdict, color) => {
    expect(caseMessage({ ...byId("mdutils"), verdict }, NIGHT).embeds[0]?.color).toBe(color);
  });

  it("neutralises a hostile case id and reason on Discord", () => {
    const facts = crowded(1);
    const hostile = facts.cases.at(-1) as GazetteFacts["cases"][number];
    const messages = [totalsMessage(facts), caseMessage({ ...hostile, reasons: [`boom ${HOSTILE}`] }, facts.night)];
    for (const m of messages) {
      const text = visibleDiscord(m);
      expect(text).toContain(`@${ZWSP}everyone`);
      expect(text).not.toMatch(/@everyone|@here|<@\d|<!/);
      expect(text).not.toContain("**x**");
      expect(text).toContain("\\*\\*x\\*\\*");
      expect(m.allowedMentions).toEqual({ parse: [] });
    }
    // The interaction ids still carry the real case id.
    expect(messages[1]?.components[0]?.components.at(-1)?.custom_id).toBe(`mafia:evidence:${facts.night}:${HOSTILE}`);
  });

  it("neutralises a hostile case id and reason on Slack", () => {
    const facts = crowded(1);
    const hostile = facts.cases.at(-1) as GazetteFacts["cases"][number];
    for (const m of [totalsBlocks(facts), caseBlocks({ ...hostile, reasons: [`boom ${HOSTILE}`] }, facts.night)]) {
      const text = `${m.text}\n${visibleSlack(m.blocks)}`;
      expect(text).not.toMatch(/@everyone|@here|<@|<!/);
      expect(text).not.toContain("**x**");
      expect(text).toContain("&amp;lt;@");
    }
  });

  it("clips to each platform's limits", () => {
    const long = "x".repeat(5000);
    const big = { ...byId("odrepo"), caseId: long, reasons: Array.from({ length: 40 }, () => long) };
    const embed = caseMessage(big, NIGHT).embeds[0] as NonNullable<ReturnType<typeof caseMessage>["embeds"][number]>;
    expect(Array.from(embed.title).length).toBeLessThanOrEqual(256);
    expect(embed.title.endsWith("…")).toBe(true);
    expect(embed.fields.length).toBeLessThanOrEqual(25);
    for (const f of embed.fields) expect(Array.from(f.value).length).toBeLessThanOrEqual(1024);
    const size = [embed.title, embed.description ?? "", ...embed.fields.flatMap((f) => [f.name, f.value])].join("").length;
    expect(size).toBeLessThanOrEqual(6000);
    const facts = { ...crowded(1), needsAttention: Array.from({ length: 200 }, (_, i) => ({ caseId: `c${i}`, reason: long })) };
    const totals = totalsMessage(facts).embeds[0];
    expect(Array.from(totals?.fields[0]?.value ?? "").length).toBeLessThanOrEqual(1024);
    const slack = [totalsBlocks(facts), caseBlocks(big, NIGHT)];
    for (const m of slack) {
      expect(m.blocks.length).toBeLessThanOrEqual(50);
      expect(m.text.length).toBeLessThanOrEqual(3000);
      for (const block of m.blocks) {
        const text = (block as { text?: { type: string; text: string } }).text;
        if (text?.type === "mrkdwn") expect(Array.from(text.text).length).toBeLessThanOrEqual(3000);
        if (text?.type === "plain_text") expect(Array.from(text.text).length).toBeLessThanOrEqual(150);
      }
    }
  });

  it("gives Slack the same story and a fallback text with date, headline and attention count", () => {
    const { text, blocks } = totalsBlocks(smokeFacts());
    expect(text).toBe("The Night Shift Gazette · 20 Dec 2026: By dawn, 3 failing tests had a proven cause. Needs a human · 5 cases");
    expect(blocks[0]).toEqual({ type: "header", text: { type: "plain_text", text: "The Night Shift Gazette · 20 Dec 2026", emoji: true } });
    expect(JSON.stringify(blocks[1])).toContain("*By dawn, 3 failing tests had a proven cause.*\\nMafia CI ran tests 813 times");
    expect(JSON.stringify(blocks[2])).toContain("*Needs a human · 5 cases*");
    const mdutils = caseBlocks(smokeFacts().cases[1] as GazetteFacts["cases"][number], NIGHT);
    expect(mdutils.blocks[0]).toMatchObject({ type: "header", text: { text: "Case mdutils: Fixed, awaiting review" } });
    expect(JSON.stringify(mdutils.blocks)).toContain("*Checks of the fix:* 8 of 8 passed");
  });
});

/** A fake discord.js interaction that records what the bot answered. */
function interaction(customId: string, kind: "button" | "modal" = "button", reason = "") {
  const said: { how: string; payload: unknown }[] = [];
  const record = (how: string) => async (payload: unknown) => {
    said.push({ how, payload });
  };
  const fake: DiscordInteraction = {
    customId,
    user: { id: "1", username: "prakhar" },
    isButton: () => kind === "button",
    isModalSubmit: () => kind === "modal",
    reply: record("reply"),
    deferReply: record("deferReply"),
    editReply: record("editReply"),
    showModal: record("showModal"),
    fields: { getTextInputValue: () => reason },
  };
  return { fake, said };
}

describe("Discord buttons", () => {
  it("approves through the reviewer after deferring", async () => {
    const { reviewer, calls } = fakeReviewer();
    const { fake, said } = interaction(`mafia:approve:${NIGHT}:mdutils`);
    await handleInteraction(fake, reviewer);
    expect(calls).toEqual([["approve", NIGHT, "mdutils", { by: "prakhar" }]]);
    expect(said.map((s) => s.how)).toEqual(["deferReply", "editReply"]);
    expect(JSON.stringify(said[1]?.payload)).toContain("approve done");
  });

  it("asks for a reason before rejecting, then rejects with it", async () => {
    const { reviewer, calls } = fakeReviewer();
    const button = interaction(`mafia:reject:${NIGHT}:odrepo`);
    await handleInteraction(button.fake, reviewer);
    expect(button.said.map((s) => s.how)).toEqual(["showModal"]);
    expect(calls).toEqual([]);

    const modal = interaction(`mafia:reject:${NIGHT}:odrepo`, "modal", "wrong fix");
    await handleInteraction(modal.fake, reviewer);
    expect(calls).toEqual([["reject", NIGHT, "odrepo", { by: "prakhar", reason: "wrong fix" }]]);
  });

  it("refuses Reject without a modal while the run is open", async () => {
    const { reviewer, calls } = fakeReviewer(true);
    const { fake, said } = interaction(`mafia:reject:${NIGHT}:odrepo`);
    await handleInteraction(fake, reviewer);
    expect(said.map((s) => s.how)).toEqual(["reply"]);
    expect(JSON.stringify(said[0]?.payload)).toContain("still open");
    expect(calls).toEqual([]);
  });

  it("attaches the evidence page", async () => {
    const { reviewer } = fakeReviewer();
    const { fake, said } = interaction(`mafia:evidence:${NIGHT}:mdutils`);
    await handleInteraction(fake, reviewer);
    expect(JSON.stringify(said.at(-1)?.payload)).toContain("/tmp/mdutils.html");
  });

  it("ignores interactions that are not its own", async () => {
    const { reviewer, calls } = fakeReviewer();
    const { fake, said } = interaction("someone-else");
    await handleInteraction(fake, reviewer);
    expect(said).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe("Slack messages", () => {
  it("builds the same case report with buttons carrying the case", () => {
    const { text, blocks } = caseBlocks(byId("mdutils"), NIGHT);
    expect(text).toContain("mdutils");
    const json = JSON.stringify(blocks);
    expect(json).toContain("On its own: Passed 5 of 5");
    expect(json).toContain("pull/42");
    const actions = blocks.find((block) => block.type === "actions") as unknown as { elements: { action_id: string; value: string }[] };
    expect(actions.elements.map((e) => e.action_id)).toEqual(["mafia_approve", "mafia_reject", "mafia_evidence"]);
    expect(JSON.parse(actions.elements[0]?.value ?? "{}")).toEqual({ night: NIGHT, caseId: "mdutils" });
  });

  it("keeps every section within Slack's 3000 characters and uses only the facts' numbers", () => {
    const { blocks } = totalsBlocks(facts());
    for (const block of blocks) {
      const text = (block as { text?: { text: string } }).text?.text ?? "";
      expect(text.length).toBeLessThanOrEqual(3000);
    }
    expect(JSON.stringify(blocks)).toContain("Needs a human · 3 cases");
    expect(JSON.stringify(blocks)).toContain("*mdutils*: Approve or reject the fix. <https://github.com/prx-my/mdutils-mafia/pull/42|Pull request #42>");
    expect(unknownNumbers(JSON.stringify(blocks), facts())).toEqual([]);
  });

  it("never posts a traceback or a long order", () => {
    const smoke = smokeFacts();
    const posted = JSON.stringify([totalsBlocks(smoke), ...smoke.cases.map((c) => caseBlocks(c, smoke.night))]);
    expect(posted).toContain('The tests couldn\'t start: the Python package \\"typing_extensions\\" isn\'t installed.');
    expect(posted).toContain("The fix made 2 other tests fail: test_loading and test_reloading.");
    expect(posted).toContain("Right after `test_create_file`: Failed 1 of 1");
    expect(posted).not.toContain("98 tests");
    expect(posted).not.toContain("conftest.py:10");
    expect(posted).not.toContain("test_case_17");
  });

  it("posts the totals and every case to the channel", async () => {
    const posted: { channel: string }[] = [];
    const stamps = await postGazetteToSlack(facts(), { postMessage: async (args) => (posted.push(args), { ts: String(posted.length) }) }, "C1");
    expect(posted).toHaveLength(1 + facts().cases.length);
    expect(posted.every((p) => p.channel === "C1")).toBe(true);
    expect(stamps).toHaveLength(posted.length);
  });
});

/** A fake Bolt app: keeps the registered handlers so the test can call them. */
function fakeApp() {
  const actions = new Map<string, (args: never) => Promise<void>>();
  const views = new Map<string, (args: never) => Promise<void>>();
  const app: SlackApp = {
    action: (id, handler) => void actions.set(id, handler as never),
    view: (id, handler) => void views.set(id, handler as never),
  };
  return { app, actions, views };
}

function slackClient() {
  const ephemeral: { text: string }[] = [];
  const opened: unknown[] = [];
  return {
    ephemeral,
    opened,
    client: {
      chat: { postEphemeral: async (args: { text: string }) => void ephemeral.push(args) },
      views: { open: async (args: unknown) => void opened.push(args) },
    },
  };
}

describe("Slack buttons", () => {
  const body = { user: { id: "U1", name: "prakhar" }, channel: { id: "C1" }, trigger_id: "T1" };
  const value = JSON.stringify({ night: NIGHT, caseId: "mdutils" });

  it("acks, approves and answers privately", async () => {
    const { reviewer, calls } = fakeReviewer();
    const { app, actions } = fakeApp();
    registerSlackHandlers(app, reviewer);
    const { client, ephemeral } = slackClient();
    let acked = 0;
    await actions.get("mafia_approve")?.({ ack: async () => void acked++, body, action: { value }, client } as never);
    expect(acked).toBe(1);
    expect(calls).toEqual([["approve", NIGHT, "mdutils", { by: "prakhar" }]]);
    expect(ephemeral[0]?.text).toContain("approve done");
  });

  it("opens a reason modal for Reject and rejects on submit", async () => {
    const { reviewer, calls } = fakeReviewer();
    const { app, actions, views } = fakeApp();
    registerSlackHandlers(app, reviewer);
    const { client, opened, ephemeral } = slackClient();
    await actions.get("mafia_reject")?.({ ack: async () => {}, body, action: { value }, client } as never);
    expect(opened).toHaveLength(1);
    const view = (opened[0] as { view: { private_metadata: string } }).view;
    await views.get("mafia_reject")?.({
      ack: async () => {},
      body: { user: { id: "U1", name: "prakhar" } },
      view: { private_metadata: view.private_metadata, state: { values: { reason: { value: { value: "wrong fix" } } } } },
      client,
    } as never);
    expect(calls).toEqual([["reject", NIGHT, "mdutils", { by: "prakhar", reason: "wrong fix" }]]);
    expect(ephemeral[0]?.text).toContain("reject done");
  });

  it("ignores a button whose value is not a case", async () => {
    const { reviewer, calls } = fakeReviewer();
    const { app, actions } = fakeApp();
    registerSlackHandlers(app, reviewer);
    const { client, ephemeral } = slackClient();
    await actions.get("mafia_evidence")?.({ ack: async () => {}, body, action: { value: "not json" }, client } as never);
    expect(calls).toEqual([]);
    expect(ephemeral).toEqual([]);
  });

  it("refuses Reject without a modal while the run is open", async () => {
    const { reviewer, calls } = fakeReviewer(true);
    const { app, actions } = fakeApp();
    registerSlackHandlers(app, reviewer);
    const { client, opened, ephemeral } = slackClient();
    await actions.get("mafia_reject")?.({ ack: async () => {}, body, action: { value }, client } as never);
    expect(opened).toEqual([]);
    expect(ephemeral[0]?.text).toContain("still open");
    expect(calls).toEqual([]);
  });
});

/** A fake discord.js module: a client that is ready on login and has one channel. */
function fakeDiscord(channel: unknown) {
  const seen = { token: "", intents: [] as number[], listeners: new Map<string, (...args: never[]) => void>(), destroyed: 0 };
  class Client {
    private ready?: () => void;
    channels = { fetch: async () => channel };
    constructor(options: { intents: number[] }) {
      seen.intents = options.intents;
    }
    once(_event: string, listener: () => void) {
      this.ready = listener;
    }
    on(event: string, listener: (...args: never[]) => void) {
      seen.listeners.set(event, listener);
    }
    async login(token: string) {
      seen.token = token;
      this.ready?.();
    }
    destroy() {
      seen.destroyed++;
    }
  }
  const mod = { Client, GatewayIntentBits: { Guilds: 1 }, Events: { ClientReady: "ready", InteractionCreate: "interactionCreate" } };
  return { load: async (name: string) => (name === "discord.js" ? mod : Promise.reject(new Error(name))), seen };
}

describe("connecting with a fake library", () => {
  const discord = { token: "t", channelId: "c" };

  it("posts through the fetched Discord channel and disconnects", async () => {
    const sent: unknown[] = [];
    const { load, seen } = fakeDiscord({ send: async (message: unknown) => (sent.push(message), { id: "m1" }) });
    const { channel, close } = await connectDiscord(discord, load);
    expect(await channel.send(totalsMessage(facts()))).toEqual({ id: "m1" });
    await close();
    expect(seen).toMatchObject({ token: "t", intents: [1], destroyed: 1 });
    expect(sent).toHaveLength(1);
  });

  it("refuses a channel it cannot post in", async () => {
    const { load, seen } = fakeDiscord(null);
    await expect(connectDiscord(discord, load)).rejects.toThrow(/channel c/);
    expect(seen.destroyed).toBe(1);
  });

  it("runs the Discord bot on interactions", async () => {
    const { load, seen } = fakeDiscord(null);
    const { reviewer, calls } = fakeReviewer();
    const bot = await startDiscordBot(discord, reviewer, load);
    const { fake } = interaction(`mafia:approve:${NIGHT}:mdutils`);
    seen.listeners.get("interactionCreate")?.(fake as never);
    await new Promise((wake) => setTimeout(wake, 0));
    expect(calls).toHaveLength(1);
    await bot.stop();
    expect(seen.destroyed).toBe(1);
  });

  it("starts the Slack app in Socket Mode and posts through its client", async () => {
    const made: unknown[] = [];
    const posted: unknown[] = [];
    let started = 0;
    class App {
      client = { chat: { postMessage: async (args: unknown) => (posted.push(args), { ts: "1" }) } };
      constructor(options: unknown) {
        made.push(options);
      }
      action() {}
      view() {}
      async start() {
        started++;
      }
      async stop() {
        started--;
      }
    }
    const load = async () => ({ App });
    const config = { botToken: "b", appToken: "a", channelId: "C1" };
    const poster = await connectSlack(config, load);
    await poster.postMessage({ channel: "C1", text: "x", blocks: [] });
    const bot = await startSlackBot(config, fakeReviewer().reviewer, load);
    expect(started).toBe(1);
    await bot.stop();
    expect(started).toBe(0);
    expect(made[0]).toEqual({ token: "b", appToken: "a", socketMode: true });
    expect(posted).toHaveLength(1);
  });

  it("explains a library that is not installed", async () => {
    await expect(importModule("mafia-ci-no-such-package")).rejects.toThrow(/not installed \(run npm install\)/);
  });
});
