import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DISCORD_COMMANDS, EARLY_EDITION_ID, handleInteraction, startDiscordBot, type BotOptions, type DiscordInteraction } from "../../src/notify/discord.js";
import { Narrator, WAKEUP_INTRO, earlyIntro, type Posted } from "../../src/notify/narrator.js";
import { NOT_OPERATOR, operatorRefusal } from "../../src/notify/operators.js";
import type { Reviewer } from "../../src/notify/review.js";
import { EARLY_EDITION_ACTION, registerSlackCommands, registerSlackHandlers, type SlackApp, type SlackResponse } from "../../src/notify/slack.js";
import { appendRecord } from "../../src/store/records.js";
import { readRunsLog } from "../../src/workflow/night.js";

const NIGHT = "2026-12-21";
const PID = 4242;
const STARTED = new Date(2026, 11, 21, 1, 0).getTime();
const DEADLINE = new Date(2026, 11, 21, 7, 30).getTime();
const NOW = new Date(2026, 11, 21, 3, 0).getTime();
/** Fake ids only: Discord user "1" and role "R1", Slack user "U1". */
const ENV = { MAFIA_OPERATORS_DISCORD: "1,R1", MAFIA_OPERATORS_SLACK: "U1" };

let dir: string;
let paths: { stateDir: string; runsDir: string };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "commands-"));
  paths = { stateDir: join(dir, "state"), runsDir: join(dir, "runs") };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Tonight's window, with `done` cases finished of `queued`, and a live heartbeat while `running`. */
function tonight(state: "running" | "done", done = 2, queued = 7): void {
  mkdirSync(join(paths.stateDir, "live"), { recursive: true });
  writeFileSync(join(paths.stateDir, "window.json"), JSON.stringify({ night: NIGHT, startedAt: STARTED, deadline: DEADLINE }));
  const log = join(paths.runsDir, `${NIGHT}.jsonl`);
  appendRecord(log, { at: "x", event: "night-started", queued });
  for (let i = 0; i < done; i++) appendRecord(log, { at: "x", event: "finished", caseId: `case-${i}`, status: "succeeded" });
  if (state === "running") {
    writeFileSync(join(paths.stateDir, "live", "night.json"), JSON.stringify({ pid: PID, heartbeatAt: new Date(NOW).toISOString(), night: NIGHT }));
  } else {
    appendRecord(log, { at: "x", event: "night-finished", stopReason: "queue empty" });
  }
}

function fakeNarrator(posted: Posted = {}) {
  const calls = { started: [] as number[], published: [] as [string, string][], signalled: [] as number[] };
  const out: Posted = posted;
  const narrator = new Narrator({
    paths,
    benchmarkDir: join(dir, "benchmark"),
    now: () => NOW,
    alive: (pid) => pid === PID,
    queued: () => 7,
    start: (hours) => {
      calls.started.push(hours);
      return { night: NIGHT, pid: PID, deadline: NOW + hours * 3_600_000, command: [], log: "night.log" };
    },
    publish: async (night, intro) => {
      calls.published.push([night, intro]);
      out.discord = ["m1"];
      out.slack = ["1734750000.000100"];
      return 0;
    },
    posted: () => out,
    signal: (pid) => void calls.signalled.push(pid),
    waitForEnd: async () => true,
  });
  return { narrator, calls };
}

const clock = (t: number) => new Date(t).toTimeString().slice(0, 5);

/** A fake discord.js chat-input or button interaction that records what the bot answered. */
function discord(opts: { command?: string; hours?: number | null; customId?: string; user?: string; roles?: string[]; channel?: string }) {
  const said: { how: string; payload: Record<string, unknown> }[] = [];
  const record = (how: string) => async (payload: object) => void said.push({ how, payload: payload as Record<string, unknown> });
  const fake: DiscordInteraction = {
    ...(opts.customId ? { customId: opts.customId } : {}),
    user: { id: opts.user ?? "1", username: "prakhar" },
    member: { roles: opts.roles ?? [] },
    guildId: "G1",
    channelId: opts.channel ?? "C9",
    isButton: () => Boolean(opts.customId),
    isModalSubmit: () => false,
    isChatInputCommand: () => Boolean(opts.command),
    ...(opts.command ? { commandName: opts.command } : {}),
    options: { getNumber: () => opts.hours ?? null },
    reply: record("reply"),
    deferReply: record("deferReply"),
    editReply: record("editReply"),
    showModal: record("showModal"),
  };
  return { fake, said, last: () => said.at(-1)?.payload ?? {} };
}

const noReviewer: Reviewer = { refusal: async () => undefined, review: async () => ({ ok: true, message: "reviewed" }) };
const bot = (narrator: Narrator, env: Record<string, string> = ENV): BotOptions => ({ env, narrator, channelId: "C9" });
const EPHEMERAL = 64;

describe("operators", () => {
  it("lets operators in by user or role, refuses others, and names the variable when none are set", () => {
    expect(operatorRefusal(ENV, "discord", "1")).toBeUndefined();
    expect(operatorRefusal(ENV, "discord", "9", ["R1"])).toBeUndefined();
    expect(operatorRefusal(ENV, "discord", "9", ["R2"])).toBe(NOT_OPERATOR);
    expect(operatorRefusal(ENV, "slack", "U1")).toBeUndefined();
    expect(operatorRefusal(ENV, "slack", "R1")).toBe(NOT_OPERATOR);
    expect(operatorRefusal({}, "discord", "1")).toMatch(/set MAFIA_OPERATORS_DISCORD in \.env/);
    expect(operatorRefusal({ MAFIA_OPERATORS_SLACK: " , " }, "slack", "U1")).toMatch(/set MAFIA_OPERATORS_SLACK in \.env/);
  });
});

describe("Discord /goodnight", () => {
  it("starts the night and says so in the channel", async () => {
    const { narrator, calls } = fakeNarrator();
    const { fake, said, last } = discord({ command: "goodnight", hours: 5 });
    await handleInteraction(fake, noReviewer, bot(narrator));
    expect(calls.started).toEqual([5]);
    expect(said.map((s) => s.how)).toEqual(["reply"]);
    expect(last().content).toBe(
      `🌙 Night falls on the build. Everyone close your eyes. The night shift is out with 7 cases in the queue and will be back by ${clock(NOW + 5 * 3_600_000)}.`,
    );
    expect(last().flags).toBeUndefined();
  });

  it("defaults to 6.5 hours and refuses more than 8", async () => {
    const { narrator, calls } = fakeNarrator();
    await handleInteraction(discord({ command: "goodnight" }).fake, noReviewer, bot(narrator));
    const over = discord({ command: "goodnight", hours: 9 });
    await handleInteraction(over.fake, noReviewer, bot(narrator));
    expect(calls.started).toEqual([6.5]);
    expect(over.last().content).toMatch(/at most 8 hours/);
    expect(over.last().flags).toBe(EPHEMERAL);
  });

  it("says the night shift is already out, privately", async () => {
    tonight("running");
    const { narrator, calls } = fakeNarrator();
    const { fake, last } = discord({ command: "goodnight" });
    await handleInteraction(fake, noReviewer, bot(narrator));
    expect(calls.started).toEqual([]);
    expect(last().content).toBe(`The night shift is already out: 2 of 7 cases done, back by ${clock(DEADLINE)}.`);
    expect(last().flags).toBe(EPHEMERAL);
  });

  it("says tonight's shift is done when the paper is not out yet", async () => {
    tonight("done");
    const { narrator, calls } = fakeNarrator();
    const { fake, last } = discord({ command: "goodnight" });
    await handleInteraction(fake, noReviewer, bot(narrator));
    expect(calls.started).toEqual([]);
    expect(last()).toMatchObject({ content: "Tonight's shift is done. Say /wakeup for the paper.", flags: EPHEMERAL });
  });

  it("refuses a non-operator, and everyone when no operators are set", async () => {
    const { narrator, calls } = fakeNarrator();
    const stranger = discord({ command: "goodnight", user: "2" });
    await handleInteraction(stranger.fake, noReviewer, bot(narrator));
    expect(stranger.last()).toMatchObject({ content: NOT_OPERATOR, flags: EPHEMERAL });
    const unset = discord({ command: "goodnight" });
    await handleInteraction(unset.fake, noReviewer, bot(narrator, {}));
    expect(unset.last().content).toMatch(/MAFIA_OPERATORS_DISCORD/);
    expect(calls.started).toEqual([]);
  });

  it("lets an operator role start the night", async () => {
    const { narrator, calls } = fakeNarrator();
    await handleInteraction(discord({ command: "goodnight", user: "2", roles: ["R1"] }).fake, noReviewer, bot(narrator));
    expect(calls.started).toEqual([6.5]);
  });
});

describe("Discord /wakeup", () => {
  it("posts the paper with the narrator's line once the night is done", async () => {
    tonight("done");
    const { narrator, calls } = fakeNarrator();
    const { fake, said, last } = discord({ command: "wakeup" });
    await handleInteraction(fake, noReviewer, bot(narrator));
    expect(calls.published).toEqual([[NIGHT, WAKEUP_INTRO]]);
    expect(WAKEUP_INTRO).toBe("☀️ Town, wake up. Here is what happened while you slept.");
    expect(said.map((s) => s.how)).toEqual(["deferReply", "editReply", "editReply"]);
    expect(last().content).toBe("The paper is out.");
  });

  it("links the paper already posted today instead of posting again", async () => {
    tonight("done");
    const { narrator, calls } = fakeNarrator({ discord: ["m7", "m8"] });
    const { fake, last } = discord({ command: "wakeup", user: "2" });
    await handleInteraction(fake, noReviewer, bot(narrator));
    expect(calls.published).toEqual([]);
    expect(last()).toMatchObject({ content: "Today's paper is already out: https://discord.com/channels/G1/C9/m7", flags: EPHEMERAL });
  });

  it("offers the early edition while the night is still out", async () => {
    tonight("running");
    const { narrator, calls } = fakeNarrator();
    const { fake, last } = discord({ command: "wakeup", user: "2" });
    await handleInteraction(fake, noReviewer, bot(narrator));
    expect(calls.published).toEqual([]);
    expect(last().content).toBe(`The night shift is still out: 2 of 7 cases done. The paper will be ready around ${clock(DEADLINE)}.`);
    expect(last().flags).toBe(EPHEMERAL);
    expect(JSON.stringify(last().components)).toContain(EARLY_EDITION_ID);
    expect(JSON.stringify(last().components)).toContain("Print the early edition");
  });

  it("says there was no night shift", async () => {
    const { narrator } = fakeNarrator();
    const { fake, last } = discord({ command: "wakeup" });
    await handleInteraction(fake, noReviewer, bot(narrator));
    expect(last()).toMatchObject({ content: "There was no night shift last night. Say /goodnight to start one.", flags: EPHEMERAL });
  });

  it("refuses a non-operator's post, and everyone's when no operators are set", async () => {
    tonight("done");
    const { narrator, calls } = fakeNarrator();
    const stranger = discord({ command: "wakeup", user: "2" });
    await handleInteraction(stranger.fake, noReviewer, bot(narrator));
    expect(stranger.last()).toMatchObject({ content: NOT_OPERATOR, flags: EPHEMERAL });
    const unset = discord({ command: "wakeup" });
    await handleInteraction(unset.fake, noReviewer, bot(narrator, {}));
    expect(unset.last().content).toMatch(/MAFIA_OPERATORS_DISCORD/);
    expect(calls.published).toEqual([]);
  });
});

describe("Discord /wakeup in another server's channel", () => {
  /** A bot whose home channel is C9; copies elsewhere are recorded in `posted.elsewhere` as a real post would. */
  function elsewhere(posted: Posted, fail = false) {
    const { narrator, calls } = fakeNarrator(posted);
    const copies: [string, string, unknown][] = [];
    const options: BotOptions = {
      ...bot(narrator),
      channelFor: async (id) => ({ send: async () => ({ id: `sent-in-${id}` }) }),
      paperElsewhere: async (night, where, channel) => {
        copies.push([night, where, channel]);
        if (fail) throw new Error("Missing Permissions");
        posted.elsewhere = { ...posted.elsewhere, [where]: ["c1", "c2"] };
        return ["c1", "c2"];
      },
    };
    return { options, copies, calls };
  }

  it("posts a copy of today's paper there for anyone, then links it instead of posting again", async () => {
    tonight("done");
    const posted: Posted = { discord: ["m1"] };
    const { options, copies, calls } = elsewhere(posted);
    const first = discord({ command: "wakeup", user: "2", channel: "C2" });
    await handleInteraction(first.fake, noReviewer, options);
    expect(copies.map(([night, where]) => [night, where])).toEqual([[NIGHT, "C2"]]);
    expect(first.last().content).toBe("The paper is out.");
    const again = discord({ command: "wakeup", user: "3", channel: "C2" });
    await handleInteraction(again.fake, noReviewer, options);
    expect(copies).toHaveLength(1);
    expect(again.last()).toMatchObject({ content: "Today's paper is already out: https://discord.com/channels/G1/C2/c1", flags: EPHEMERAL });
    expect(calls.published).toEqual([]);
  });

  it("posts once when two people ask at the same time", async () => {
    tonight("done");
    const { options, copies } = elsewhere({ discord: ["m1"] });
    await Promise.all([1, 2].map((n) => handleInteraction(discord({ command: "wakeup", user: String(n + 1), channel: "C2" }).fake, noReviewer, options)));
    expect(copies).toHaveLength(1);
  });

  it("says the paper isn't out yet until the home channel has it", async () => {
    tonight("done");
    const { options, copies } = elsewhere({});
    const { fake, last } = discord({ command: "wakeup", user: "2", channel: "C2" });
    await handleInteraction(fake, noReviewer, options);
    expect(copies).toEqual([]);
    expect(last()).toMatchObject({ content: "Today's paper isn't out yet. Try /wakeup again after the morning edition.", flags: EPHEMERAL });
  });

  it("gives the same status while the night is out", async () => {
    tonight("running");
    const { options, copies } = elsewhere({});
    const { fake, last } = discord({ command: "wakeup", user: "2", channel: "C2" });
    await handleInteraction(fake, noReviewer, options);
    expect(copies).toEqual([]);
    expect(last().content).toBe(`The night shift is still out: 2 of 7 cases done. The paper will be ready around ${clock(DEADLINE)}.`);
  });

  it("says how to fix a channel it can't post in, and records nothing", async () => {
    tonight("done");
    const posted: Posted = { discord: ["m1"] };
    const { options } = elsewhere(posted, true);
    const { fake, last } = discord({ command: "wakeup", user: "2", channel: "C2" });
    await handleInteraction(fake, noReviewer, options);
    expect(last().content).toBe("I couldn't post in this channel. Give Mafia CI permission to view it and send messages, then try again.");
    expect(posted.elsewhere).toBeUndefined();
  });
});

describe("Discord early edition and /nightshift", () => {
  it("calls the night in, then posts the early edition", async () => {
    tonight("running");
    const { narrator, calls } = fakeNarrator();
    const { fake, said, last } = discord({ customId: EARLY_EDITION_ID });
    await handleInteraction(fake, noReviewer, bot(narrator));
    expect(calls.signalled).toEqual([PID]);
    expect(calls.published).toEqual([[NIGHT, earlyIntro(NOW)]]);
    expect(earlyIntro(NOW)).toBe(`Early edition: the night shift was called in at ${clock(NOW)}.`);
    expect(said.map((s) => s.how)).toEqual(["deferReply", "editReply", "editReply"]);
    expect(last().content).toBe("The paper is out.");
    expect(readRunsLog(paths.runsDir, NIGHT).find((line) => line.event === "called-in")).toMatchObject({ by: "prakhar", pid: PID });
  });

  it("refuses the early edition to a non-operator", async () => {
    tonight("running");
    const { narrator, calls } = fakeNarrator();
    const { fake, last } = discord({ customId: EARLY_EDITION_ID, user: "2" });
    await handleInteraction(fake, noReviewer, bot(narrator));
    expect(calls.signalled).toEqual([]);
    expect(last()).toMatchObject({ content: NOT_OPERATOR, flags: EPHEMERAL });
  });

  it("gives anyone the status line", async () => {
    const { narrator } = fakeNarrator();
    const none = discord({ command: "nightshift", user: "2" });
    await handleInteraction(none.fake, noReviewer, bot(narrator, {}));
    expect(none.last()).toMatchObject({ content: "There is no night shift tonight. Say /goodnight to start one.", flags: EPHEMERAL });
    tonight("running");
    const running = discord({ command: "nightshift", user: "2" });
    await handleInteraction(running.fake, noReviewer, bot(narrator, {}));
    expect(running.last().content).toBe(`The night shift is out: 2 of 7 cases done, back by ${clock(DEADLINE)}.`);
  });
});

describe("Approve and Reject for operators only", () => {
  const night = "2026-12-20";

  it("refuses Discord's Approve and Reject to a non-operator, and keeps Evidence open", async () => {
    const calls: string[] = [];
    const reviewer: Reviewer = { refusal: async () => undefined, review: async (action) => (calls.push(action), { ok: true, message: "done" }) };
    for (const action of ["approve", "reject"]) {
      const { fake, said } = discord({ customId: `mafia:${action}:${night}:mdutils`, user: "2" });
      await handleInteraction(fake, reviewer, { env: ENV });
      expect(said).toEqual([{ how: "reply", payload: { content: `⛔ ${NOT_OPERATOR}`, flags: EPHEMERAL } }]);
    }
    const unset = discord({ customId: `mafia:approve:${night}:mdutils` });
    await handleInteraction(unset.fake, reviewer, { env: {} });
    expect(String(unset.last().content)).toMatch(/MAFIA_OPERATORS_DISCORD/);
    const evidence = discord({ customId: `mafia:evidence:${night}:mdutils`, user: "2" });
    await handleInteraction(evidence.fake, reviewer, { env: ENV });
    expect(calls).toEqual(["evidence"]);
  });

  it("refuses Slack's Approve and Reject to a non-operator, and keeps Evidence open", async () => {
    const calls: string[] = [];
    const reviewer: Reviewer = { refusal: async () => undefined, review: async (action) => (calls.push(action), { ok: true, message: "done" }) };
    const { app, actions, views } = slackApp();
    registerSlackHandlers(app, reviewer, { env: ENV });
    const ephemeral: string[] = [];
    const opened: unknown[] = [];
    const client = { chat: { postEphemeral: async (args: { text: string }) => void ephemeral.push(args.text) }, views: { open: async (v: unknown) => void opened.push(v) } };
    const body = { user: { id: "U2" }, channel: { id: "C1" }, trigger_id: "T1" };
    const value = JSON.stringify({ night, caseId: "mdutils" });
    for (const id of ["mafia_approve", "mafia_reject", "mafia_evidence"]) {
      await actions.get(id)?.({ ack: async () => {}, body, action: { value }, client } as never);
    }
    await views.get("mafia_reject")?.({
      ack: async () => {},
      body: { user: { id: "U2" } },
      view: { private_metadata: JSON.stringify({ night, caseId: "mdutils", channel: "C1" }), state: { values: { reason: { value: { value: "no" } } } } },
      client,
    } as never);
    expect(opened).toEqual([]);
    expect(calls).toEqual(["evidence"]);
    expect(ephemeral.filter((text) => text === `⛔ ${NOT_OPERATOR}`)).toHaveLength(3);
  });
});

/** A fake Bolt app keeping its command, action and view handlers. */
function slackApp() {
  const commands = new Map<string, (args: never) => Promise<void>>();
  const actions = new Map<string, (args: never) => Promise<void>>();
  const views = new Map<string, (args: never) => Promise<void>>();
  const app: SlackApp = {
    action: (id, handler) => void actions.set(id, handler as never),
    view: (id, handler) => void views.set(id, handler as never),
    command: (name, handler) => void commands.set(name, handler as never),
  };
  return { app, commands, actions, views };
}

/** Runs a Slack slash command as `user`; returns every `respond` message. */
async function slack(narrator: Narrator, name: string, opts: { user?: string; text?: string; env?: Record<string, string> } = {}) {
  const { app, commands } = slackApp();
  registerSlackCommands(app, { env: opts.env ?? ENV, narrator, channelId: "C9" });
  const said: SlackResponse[] = [];
  let acked = 0;
  await commands.get(name)?.({
    ack: async () => void acked++,
    command: { user_id: opts.user ?? "U1", user_name: "prakhar", channel_id: "C1", text: opts.text ?? "" },
    respond: async (message: SlackResponse) => void said.push(message),
  } as never);
  expect(acked).toBe(1);
  return said;
}

describe("Slack commands", () => {
  it("/goodnight starts the night in the channel, or refuses", async () => {
    const { narrator, calls } = fakeNarrator();
    const [started] = await slack(narrator, "/goodnight", { text: "4" });
    expect(calls.started).toEqual([4]);
    expect(started).toMatchObject({ response_type: "in_channel" });
    expect(started?.text).toMatch(/^🌙 Night falls on the build\. Everyone close your eyes\. The night shift is out with 7 cases in the queue/);
    expect((await slack(narrator, "/goodnight", { text: "lots" }))[0]?.text).toMatch(/at most 8 hours/);
    expect((await slack(narrator, "/goodnight", { user: "U2" }))[0]).toMatchObject({ response_type: "ephemeral", text: NOT_OPERATOR });
    expect((await slack(narrator, "/goodnight", { env: {} }))[0]?.text).toMatch(/set MAFIA_OPERATORS_SLACK/);
    expect(calls.started).toEqual([4]);
  });

  it("/goodnight says the night is running, or done", async () => {
    tonight("running");
    const { narrator } = fakeNarrator();
    expect((await slack(narrator, "/goodnight"))[0]).toMatchObject({
      response_type: "ephemeral",
      text: `The night shift is already out: 2 of 7 cases done, back by ${clock(DEADLINE)}.`,
    });
    rmSync(join(paths.stateDir, "live", "night.json"));
    expect((await slack(narrator, "/goodnight"))[0]?.text).toBe("Tonight's shift is done. Say /wakeup for the paper.");
  });

  it("/wakeup posts the paper, then links it", async () => {
    tonight("done");
    const { narrator, calls } = fakeNarrator();
    const first = await slack(narrator, "/wakeup");
    expect(calls.published).toEqual([[NIGHT, WAKEUP_INTRO]]);
    expect(first.map((r) => r.text)).toEqual(["☀️ Printing the paper…", "The paper is out."]);
    const again = await slack(narrator, "/wakeup", { user: "U2" });
    expect(again).toEqual([expect.objectContaining({ response_type: "ephemeral", text: "Today's paper is already out: https://slack.com/archives/C9/p1734750000000100" })]);
    expect(calls.published).toHaveLength(1);
  });

  it("/wakeup offers the early edition, says there was no night, and refuses non-operators", async () => {
    const { narrator, calls } = fakeNarrator();
    expect((await slack(narrator, "/wakeup"))[0]?.text).toBe("There was no night shift last night. Say /goodnight to start one.");
    tonight("running");
    const [running] = await slack(narrator, "/wakeup", { user: "U2" });
    expect(running?.text).toBe(`The night shift is still out: 2 of 7 cases done. The paper will be ready around ${clock(DEADLINE)}.`);
    expect(JSON.stringify(running?.blocks)).toContain(EARLY_EDITION_ACTION);
    rmSync(join(paths.stateDir, "live", "night.json"));
    expect((await slack(narrator, "/wakeup", { user: "U2" }))[0]?.text).toBe(NOT_OPERATOR);
    expect((await slack(narrator, "/wakeup", { env: {} }))[0]?.text).toMatch(/MAFIA_OPERATORS_SLACK/);
    expect(calls.published).toEqual([]);
  });

  it("prints the early edition for an operator and refuses anyone else", async () => {
    tonight("running");
    const { narrator, calls } = fakeNarrator();
    const { app, actions } = slackApp();
    registerSlackCommands(app, { env: ENV, narrator, channelId: "C9" });
    const press = async (user: string) => {
      const said: SlackResponse[] = [];
      await actions.get(EARLY_EDITION_ACTION)?.({
        ack: async () => {},
        body: { user: { id: user }, channel: { id: "C1" } },
        action: { value: "early" },
        client: { chat: { postEphemeral: async () => {} }, views: { open: async () => {} } },
        respond: async (message: SlackResponse) => void said.push(message),
      } as never);
      return said;
    };
    expect((await press("U2"))[0]?.text).toBe(NOT_OPERATOR);
    expect(calls.signalled).toEqual([]);
    const said = await press("U1");
    expect(calls.signalled).toEqual([PID]);
    expect(calls.published).toEqual([[NIGHT, earlyIntro(NOW)]]);
    expect(said.at(-1)?.text).toBe("The paper is out.");
  });

  it("/nightshift gives anyone the status line", async () => {
    tonight("done");
    const { narrator } = fakeNarrator({ slack: ["1.2"] });
    expect((await slack(narrator, "/nightshift", { user: "U2", env: {} }))[0]).toMatchObject({
      response_type: "ephemeral",
      text: "The night shift is back: 2 of 7 cases done. The paper is out.",
    });
  });
});

describe("registering the Discord commands", () => {
  it("registers the commands globally and clears the home server's copies on start", async () => {
    const set: unknown[] = [];
    const global: unknown[] = [];
    const channel = { guild: { commands: { set: async (data: unknown) => void set.push(data) } } };
    const made: unknown[] = [];
    class Client {
      private ready?: () => void;
      application = { commands: { set: async (data: unknown) => void global.push(data) } };
      channels = { fetch: async () => channel };
      constructor(options: unknown) {
        made.push(options);
      }
      once(_event: string, listener: () => void) {
        this.ready = listener;
      }
      on() {}
      async login() {
        this.ready?.();
      }
      destroy() {}
    }
    const load = async () => ({ Client, GatewayIntentBits: { Guilds: 1 }, Events: { ClientReady: "ready", InteractionCreate: "interactionCreate" } });
    const { narrator } = fakeNarrator();
    const started = await startDiscordBot({ token: "fake", channelId: "C9" }, noReviewer, load, () => {}, { env: ENV, narrator });
    expect(global).toEqual([DISCORD_COMMANDS]);
    expect(set).toEqual([[]]);
    expect(made).toEqual([{ intents: [1], rest: { makeRequest: globalThis.fetch } }]);
    expect(DISCORD_COMMANDS.map((c) => c.name)).toEqual(["goodnight", "wakeup", "nightshift"]);
    await started.stop();
  });
});
