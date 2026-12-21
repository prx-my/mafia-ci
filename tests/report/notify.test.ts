import { describe, expect, it } from "vitest";
import {
  caseMessage,
  componentCount,
  connectDiscord,
  discordConfig,
  importModule,
  startDiscordBot,
  handleInteraction,
  parseCustomId,
  postGazetteToDiscord,
  textLength,
  totalsMessage,
  type DiscordButton,
  type DiscordInteraction,
  type DiscordMessage,
  type DiscordText,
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
  withoutImages,
  type SlackApp,
} from "../../src/notify/slack.js";
import { buildGazette, unknownNumbers, type GazetteFacts } from "../../src/report/gazette.js";
import { NIGHT, VICTIM, nightLog, nightRecords } from "./fixtures.js";
import { smokeFacts } from "./smoke-fixture.js";

/** The tally's ANSI colour codes (not text a reader sees). */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[\\d+m`, "g");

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

/** Every button of a Components V2 message, nested ones included. */
const buttonsOf = (m: DiscordMessage): DiscordButton[] => {
  const out: DiscordButton[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      if ((v as { type?: number }).type === 2) out.push(v as DiscordButton);
      for (const x of Object.values(v)) walk(x);
    }
  };
  walk(m.components);
  return out;
};
/** The text displays of a message, joined (what a reader sees, besides the button labels). */
const textOf = (m: DiscordMessage): string => {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      const c = v as { type?: number; content?: string; label?: string };
      if (c.type === 10 && c.content !== undefined) out.push(c.content);
      if (c.type === 2 && c.label) out.push(c.label);
      for (const x of Object.values(v)) walk(x);
    }
  };
  walk(m.components);
  return out.join("\n");
};

describe("Discord messages", () => {
  it("gives a repaired case a V2 card with the evidence, all three review buttons and its pull request", () => {
    const message = caseMessage(byId("mdutils"), NIGHT);
    expect(message.flags).toBe(1 << 15);
    expect(message).not.toHaveProperty("embeds");
    expect(message).not.toHaveProperty("content");
    expect(message.components[0]?.accent_color).toBe(0x8957e5);
    const text = textOf(message);
    expect(text).toContain("## One test was breaking another");
    expect(text).toContain("🟣 **Fix approved by SonarQube**");
    expect(text).toContain("tools.py");
    expect(text).toContain("fileutils.py");
    expect(text).not.toContain(VICTIM);
    expect(text).toContain("-# Approved by SonarQube");
    expect(message.allowedMentions).toEqual({ parse: [] });
    expect(text).not.toMatch(/(?<!\d)\d+\/\d+ failed/);
    const buttons = buttonsOf(message);
    expect(buttons.map((b) => b.custom_id ?? b.url)).toEqual([
      `mafia:approve:${NIGHT}:mdutils`,
      `mafia:reject:${NIGHT}:mdutils`,
      `mafia:evidence:${NIGHT}:mdutils`,
      "https://github.com/prx-my/mdutils-mafia/pull/42",
    ]);
    expect(buttons.map((b) => b.label)).toEqual(["Approve", "Reject", "Show evidence", "View pull request"]);
  });

  it("offers only Show evidence for a case without a PR", () => {
    const ids = buttonsOf(caseMessage(byId("flaky"), NIGHT)).map((button) => button.custom_id);
    expect(ids).toEqual([`mafia:evidence:${NIGHT}:flaky`]);
  });

  it("keeps a long test name within Discord's limits", () => {
    const big = caseMessage({ ...byId("mdutils"), victim: `${VICTIM}${"x".repeat(3000)}` }, NIGHT);
    expect(textLength(big)).toBeLessThanOrEqual(4000);
  });

  it("prints the totals and the attention list, with only the facts' numbers", () => {
    // The ANSI colour codes of the tally are not numbers a reader sees.
    const text = textOf(totalsMessage(facts())).replace(ANSI, "");
    expect(text).toContain("**👀 Needs a human**");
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
    expect(posted).toContain("3 flaky tests solved overnight");
    expect(posted).toContain("Run it after the culprit");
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

  it("gives Discord the art, the dated masthead, cobalt accent, plain headline and sentence, the tally and the link", () => {
    const smoke = smokeFacts();
    const message = totalsMessage(smoke);
    expect(message.flags).toBe(1 << 15);
    const container = message.components[0];
    expect(container?.accent_color).toBe(0x2056b8);
    expect(container?.components.map((c) => c.type)).toEqual([12, 10, 14, 10, 10, 10, 1]);
    expect(message.files?.map((f) => f.name)).toEqual(["title.webp"]);
    const [, masthead, , lead, tally, attention] = container?.components as DiscordText[];
    expect(masthead?.content).toBe("# The Night Shift Gazette\n-# Sunday, 20 December 2026");
    expect(lead?.content).toBe(
      "## 🕵️ 3 flaky tests solved overnight\nWhile you slept, Mafia CI ran your tests **813 times in different orders** and caught **3 tests that were breaking other tests**.",
    );
    expect(tally?.content.replace(ANSI, "")).toBe("```ansi\n✔ 3 causes found   ✔ 1 fix ready   $2.80 AI cost\n```");
    expect(attention?.content.split("\n")[1]).toBe("**beam**: The tests couldn't start: the Python package \"google\" isn't installed.");
    expect(buttonsOf(message)).toEqual([{ type: 2, style: 5, label: "Read the full Gazette", url: "https://prx-my.github.io/mafia-ci/2026-12-20/", emoji: { name: "📰" } }]);
    expect(textOf(message)).not.toMatch(/SonarQube|culprit|victim|judge/i);
  });

  it("names at most 5 cases, then counts the rest, on both platforms", () => {
    const facts = crowded(4);
    const attention = (m: DiscordMessage) => (m.components[0]?.components.filter((c): c is DiscordText => c.type === 10).at(-1)?.content ?? "").split("\n");
    const lines = attention(totalsMessage(facts));
    expect(lines).toHaveLength(7);
    expect(lines[6]).toBe("and 4 more cases");
    expect(attention(totalsMessage(crowded(1))).at(-1)).toBe("and 1 more case");
    expect(JSON.stringify(totalsBlocks(facts).blocks)).toContain("• and 4 more cases");
    expect(textOf(totalsMessage(smokeFacts()))).not.toContain("more case");
  });

  it("neutralises a hostile case id and reason on Discord", () => {
    const facts = crowded(1);
    const hostile = facts.cases.at(-1) as GazetteFacts["cases"][number];
    const messages = [totalsMessage(facts), caseMessage({ ...hostile, reasons: [`boom ${HOSTILE}`] }, facts.night)];
    for (const m of messages) {
      const text = textOf(m);
      expect(text).toContain(`@${ZWSP}everyone`);
      expect(text).not.toMatch(/@everyone|@here|<@\d|<!/);
      expect(text).not.toContain("**x**");
      expect(text).toContain("\\*\\*x\\*\\*");
      expect(m.allowedMentions).toEqual({ parse: [] });
    }
    // The interaction ids still carry the real case id.
    expect(buttonsOf(messages[1] as DiscordMessage).at(-1)?.custom_id).toBe(`mafia:evidence:${facts.night}:${HOSTILE}`);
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
    const card = caseMessage(big, NIGHT);
    expect(textLength(card)).toBeLessThanOrEqual(4000);
    expect(componentCount(card)).toBeLessThanOrEqual(40);
    expect(textOf(card)).toContain("…");
    const facts = { ...crowded(1), needsAttention: Array.from({ length: 200 }, (_, i) => ({ caseId: `c${i}`, reason: long })) };
    const totals = totalsMessage(facts);
    expect(textLength(totals)).toBeLessThanOrEqual(4000);
    expect(componentCount(totals)).toBeLessThanOrEqual(40);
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
    const { text, blocks: [title, ...blocks] } = totalsBlocks(smokeFacts());
    expect(text).toBe("The Night Shift Gazette · 20 Dec 2026: 3 flaky tests solved overnight Needs a human · 5 cases");
    expect(title).toMatchObject({ type: "image", image_url: expect.stringMatching(/\/assets\/title\.png$/) });
    expect(blocks.map((b) => b.type)).toEqual(["header", "context", "section", "section", "section", "section", "actions"]);
    expect(blocks[0]).toEqual({ type: "header", text: { type: "plain_text", text: "The Night Shift Gazette", emoji: true } });
    expect(JSON.stringify(blocks[1])).toContain("Sunday, 20 December 2026");
    expect(blocks[2]).toEqual({ type: "section", text: { type: "mrkdwn", text: "*🕵️ 3 flaky tests solved overnight*" } });
    expect(JSON.stringify(blocks[3])).toContain("• Ran your tests *813 times* in different orders");
    expect(JSON.stringify(blocks)).not.toContain("✔");
    expect(JSON.stringify(blocks[5])).toContain("*👀 Needs a human*");
    const mdutils = caseBlocks(smokeFacts().cases[1] as GazetteFacts["cases"][number], NIGHT, { n: 2 });
    expect(mdutils.blocks[0]).toMatchObject({ type: "header", text: { text: "One test was breaking another" } });
    expect(mdutils.text).toBe("CASE #2 · didix21/mdutils: Fix ready for review");
    expect(JSON.stringify(mdutils.blocks)).toContain("✅ *All checks have passed* · 8 successful checks");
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

/** Fake operator ids: Discord user "1" and Slack user "U1", the fakes' presser. */
const OPERATORS = { env: { MAFIA_OPERATORS_DISCORD: "1", MAFIA_OPERATORS_SLACK: "U1" } };

describe("Discord buttons", () => {
  it("approves through the reviewer after deferring", async () => {
    const { reviewer, calls } = fakeReviewer();
    const { fake, said } = interaction(`mafia:approve:${NIGHT}:mdutils`);
    await handleInteraction(fake, reviewer, OPERATORS);
    expect(calls).toEqual([["approve", NIGHT, "mdutils", { by: "prakhar" }]]);
    expect(said.map((s) => s.how)).toEqual(["deferReply", "editReply"]);
    expect(JSON.stringify(said[1]?.payload)).toContain("approve done");
  });

  it("asks for a reason before rejecting, then rejects with it", async () => {
    const { reviewer, calls } = fakeReviewer();
    const button = interaction(`mafia:reject:${NIGHT}:odrepo`);
    await handleInteraction(button.fake, reviewer, OPERATORS);
    expect(button.said.map((s) => s.how)).toEqual(["showModal"]);
    expect(calls).toEqual([]);

    const modal = interaction(`mafia:reject:${NIGHT}:odrepo`, "modal", "wrong fix");
    await handleInteraction(modal.fake, reviewer, OPERATORS);
    expect(calls).toEqual([["reject", NIGHT, "odrepo", { by: "prakhar", reason: "wrong fix" }]]);
  });

  it("refuses Reject without a modal while the run is open", async () => {
    const { reviewer, calls } = fakeReviewer(true);
    const { fake, said } = interaction(`mafia:reject:${NIGHT}:odrepo`);
    await handleInteraction(fake, reviewer, OPERATORS);
    expect(said.map((s) => s.how)).toEqual(["reply"]);
    expect(JSON.stringify(said[0]?.payload)).toContain("still open");
    expect(calls).toEqual([]);
  });

  it("never prints the evidence page's local path (a missing file is not attached)", async () => {
    const { reviewer } = fakeReviewer();
    const { fake, said } = interaction(`mafia:evidence:${NIGHT}:mdutils`);
    await handleInteraction(fake, reviewer);
    expect(JSON.stringify(said.at(-1)?.payload)).not.toContain("/tmp/mdutils.html");
    expect(said.at(-1)?.payload).not.toHaveProperty("files");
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
    expect(text).toContain("example/mdutils");
    const json = JSON.stringify(blocks);
    expect(json).toContain("Run it alone              ✔ passes 5 of 5");
    expect(json).toContain("pull/42");
    const actions = blocks.find((block) => block.type === "actions") as unknown as { elements: { action_id?: string; value?: string; url?: string }[] };
    expect(actions.elements.map((e) => e.action_id ?? e.url)).toEqual(["mafia_approve", "mafia_reject", "mafia_evidence", "https://github.com/prx-my/mdutils-mafia/pull/42"]);
    expect(JSON.parse(actions.elements[0]?.value ?? "{}")).toEqual({ night: NIGHT, caseId: "mdutils" });
  });

  it("keeps every section within Slack's 3000 characters and uses only the facts' numbers", () => {
    const { blocks } = totalsBlocks(facts());
    for (const block of blocks) {
      const text = (block as { text?: { text: string } }).text?.text ?? "";
      expect(text.length).toBeLessThanOrEqual(3000);
    }
    expect(JSON.stringify(blocks)).toContain("*👀 Needs a human*");
    expect(JSON.stringify(blocks)).toContain("*mdutils*: Approve or reject the fix. <https://github.com/prx-my/mdutils-mafia/pull/42|Pull request #42>");
    expect(unknownNumbers(JSON.stringify(blocks), facts())).toEqual([]);
  });

  it("never posts a traceback or a long order", () => {
    const smoke = smokeFacts();
    const posted = JSON.stringify([totalsBlocks(smoke), ...smoke.cases.map((c) => caseBlocks(c, smoke.night))]);
    expect(posted).toContain('The tests couldn\'t start: the Python package \\"typing_extensions\\" isn\'t installed.');
    expect(posted).toContain("The fix made 2 other tests fail: test_loading and test_reloading.");
    expect(posted).toContain("Run it after the culprit  ✘ fails 5 of 5");
    expect(posted).not.toContain("98 tests");
    expect(posted).not.toContain("conftest.py:10");
    expect(posted).not.toContain("test_case_17");
  });

  /** The smoke night reduced to mdutils, its one proven case, fixed and checked on this machine. */
  const oneCase = (): GazetteFacts => {
    const smoke = smokeFacts();
    const mdutils = smoke.cases.find((c) => c.caseId === "mdutils") as GazetteFacts["cases"][number];
    const fix = { files: 1, additions: 11, deletions: 3, excerpt: "+os.chdir(cwd)" };
    return { ...smoke, counts: { ...smoke.counts, experiments: 131, proven: 1, verifiedLocally: 1, costUsd: 0.33 }, cases: [{ ...mdutils, fix }], needsAttention: [] };
  };
  const sectionTexts = (m: { blocks: unknown[] }) =>
    m.blocks.filter((b) => (b as { type: string }).type === "section").map((b) => (b as { text: { text: string } }).text.text);

  it("builds the front page as headed bullets from the facts, never the model's prose", () => {
    const prose = { night: "2026-12-20", headline: "Quiet night at the station", intro: "The repair count stands at 0." };
    const m = totalsBlocks(oneCase(), prose as never);
    expect(sectionTexts(m)).toEqual([
      "*🕵️ 1 flaky test solved overnight*",
      ["*What happened*", "• Ran your tests *131 times* in different orders", "• Caught *1 test* breaking another: *fileutils.py*", "• *1 fix* ready to review (+11 −3)"].join("\n"),
      ["*Where it stands*", "• Checked on this machine only, not sent upstream", "• AI cost *$0.33*"].join("\n"),
    ]);
    expect(JSON.stringify(m.blocks)).not.toContain("repair count");
    expect(JSON.stringify(m.blocks)).not.toContain("Quiet night");
    expect(m.text).toBe("The Night Shift Gazette · 20 Dec 2026: 1 flaky test solved overnight No case needs a human.");
    expect(m.blocks.some((b) => b.type === "header" && JSON.stringify(b).includes("What happened"))).toBe(false);
  });

  it("says where a fix stands on its pull request", () => {
    const facts = oneCase();
    const fixed = { ...(facts.cases[0] as GazetteFacts["cases"][number]), verdict: "repaired", pr: { number: 1, url: "https://github.com/o/r/pull/1" }, gate: "OK" as const };
    const m = totalsBlocks({ ...facts, counts: { ...facts.counts, verifiedLocally: 0, repaired: 1 }, cases: [fixed] });
    expect(sectionTexts(m)[2]).toBe(["*Where it stands*", "• Passed the gate on pull request #1", "• AI cost *$0.33*"].join("\n"));
  });

  it("says no flaky tests were found, with no fix line and no check line, on a night with no case", () => {
    const facts = oneCase();
    const m = totalsBlocks({ ...facts, counts: { ...facts.counts, proven: 0, verifiedLocally: 0, repaired: 0 }, cases: [] });
    expect(sectionTexts(m)).toEqual([
      "*🕵️ No flaky tests found tonight*",
      ["*What happened*", "• Ran your tests *131 times* in different orders", "• No test was caught breaking another"].join("\n"),
      ["*Where it stands*", "• AI cost *$0.33*"].join("\n"),
    ]);
  });

  it("names no test when several were caught", () => {
    const smoke = smokeFacts();
    const [, whatHappened] = sectionTexts(totalsBlocks(smoke));
    expect(whatHappened).toContain("• Caught *3 tests* breaking others\n");
    expect(whatHappened).not.toMatch(/fileutils|test_server|test_merger/);
    expect(whatHappened).toContain("• *1 fix* ready to review");
    expect(whatHappened).not.toContain("(+");
  });

  /** A poster that refuses the first `refusals` posts with `error`, and records every post. */
  function refusingPoster(refusals: number, error = "An API error occurred: invalid_blocks") {
    const posted: unknown[] = [];
    const waits: number[] = [];
    const poster = {
      postMessage: async (args: unknown) => {
        posted.push(structuredClone(args));
        if (posted.length <= refusals) throw new Error(error);
        return { ts: String(posted.length) };
      },
      uploadImage: async (_file: string, name: string) => (uploads.push(name), "F_CAT"),
    };
    const uploads: string[] = [];
    return { poster, posted, waits, uploads, wait: async (ms: number) => void waits.push(ms) };
  }

  const TITLE_BLOCK = { type: "image", image_url: "https://prx-my.github.io/mafia-ci/assets/title.png", alt_text: "The Night Shift Gazette" };

  it("links the front page's title art from the Pages site and uploads only the cat", async () => {
    const { poster, posted, uploads, wait } = refusingPoster(0);
    await postGazetteToSlack(oneCase(), poster, "C1", undefined, { wait });
    expect((posted[0] as { blocks: unknown[] }).blocks[0]).toEqual(TITLE_BLOCK);
    expect(uploads).toEqual(["cat-avatar.png"]);
  });

  it("drops the linked title art with the other images", () => {
    const front = totalsBlocks(oneCase());
    expect(front.blocks[0]).toEqual(TITLE_BLOCK);
    const bare = withoutImages(front);
    expect(bare.blocks).toEqual(front.blocks.slice(1));
    expect(JSON.stringify(bare)).not.toContain("image_url");
  });

  it("sends a refused message once more after a pause, unchanged", async () => {
    const { poster, posted, waits, wait } = refusingPoster(1);
    const facts = oneCase();
    await postGazetteToSlack(facts, poster, "C1", undefined, { wait });
    expect(posted).toHaveLength(3);
    expect(posted[1]).toEqual(posted[0]);
    expect(JSON.stringify(posted[0])).toContain("assets/title.png");
    expect(waits).toEqual([2000]);
  });

  it("sends a twice-refused message without its images", async () => {
    const { poster, posted, waits, wait } = refusingPoster(2);
    await postGazetteToSlack({ ...oneCase(), cases: [] }, poster, "C1", undefined, { wait });
    expect(posted).toHaveLength(3);
    expect(JSON.stringify(posted[1])).toContain("image_url");
    expect(JSON.stringify(posted[2])).not.toContain("image_url");
    expect(JSON.stringify(posted[2])).toContain("What happened");
    expect(waits).toEqual([2000]);
  });

  it("drops the cat beside a twice-refused case card", async () => {
    const { poster, posted, wait } = refusingPoster(0);
    let refusals = 0;
    const refusing = {
      ...poster,
      postMessage: async (args: { blocks: unknown[] }) => {
        if (JSON.stringify(args.blocks).includes("F_CAT") && refusals++ < 2) throw new Error("An API error occurred: invalid_blocks");
        return poster.postMessage(args);
      },
    };
    await postGazetteToSlack(oneCase(), refusing, "C1", undefined, { wait });
    const card = JSON.stringify(posted.at(-1));
    expect(card).toContain("Who did it");
    expect(card).not.toContain("slack_file");
  });

  it("throws any other error without a retry", async () => {
    const { poster, posted, waits, wait } = refusingPoster(1, "An API error occurred: channel_not_found");
    await expect(postGazetteToSlack(oneCase(), poster, "C1", undefined, { wait })).rejects.toThrow("channel_not_found");
    expect(posted).toHaveLength(1);
    expect(waits).toEqual([]);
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
    registerSlackHandlers(app, reviewer, OPERATORS);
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
    registerSlackHandlers(app, reviewer, OPERATORS);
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
    registerSlackHandlers(app, reviewer, OPERATORS);
    const { client, opened, ephemeral } = slackClient();
    await actions.get("mafia_reject")?.({ ack: async () => {}, body, action: { value }, client } as never);
    expect(opened).toEqual([]);
    expect(ephemeral[0]?.text).toContain("still open");
    expect(calls).toEqual([]);
  });
});

/** A fake discord.js module: a client that is ready on login and has one channel. */
function fakeDiscord(channel: unknown) {
  const seen = {
    token: "",
    intents: [] as number[],
    makeRequest: undefined as unknown,
    listeners: new Map<string, (...args: never[]) => void>(),
    destroyed: 0,
  };
  class Client {
    private ready?: () => void;
    channels = { fetch: async () => channel };
    constructor(options: { intents: number[]; rest?: { makeRequest: unknown } }) {
      seen.intents = options.intents;
      seen.makeRequest = options.rest?.makeRequest;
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
    expect(seen.makeRequest).toBe(globalThis.fetch);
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
    const bot = await startDiscordBot(discord, reviewer, load, undefined, OPERATORS);
    const { fake } = interaction(`mafia:approve:${NIGHT}:mdutils`);
    seen.listeners.get("interactionCreate")?.(fake as never);
    await new Promise((wake) => setTimeout(wake, 0));
    expect(calls).toHaveLength(1);
    expect(seen.makeRequest).toBe(globalThis.fetch);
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
    expect(posted[0]).toEqual({ channel: "C1", text: "x", blocks: [], unfurl_links: false, unfurl_media: false });
  });

  it("explains a library that is not installed", async () => {
    await expect(importModule("mafia-ci-no-such-package")).rejects.toThrow(/not installed \(run npm install\)/);
  });
});
