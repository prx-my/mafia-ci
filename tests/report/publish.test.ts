import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli.js";
import type { DiscordMessage } from "../../src/notify/discord.js";
import { WAKEUP_INTRO } from "../../src/notify/narrator.js";
import { postPaperElsewhere, publishGazette, readPosted, startBots, type Connectors } from "../../src/notify/publish.js";
import type { Reviewer } from "../../src/notify/review.js";
import { appendRecord } from "../../src/store/records.js";
import { caseRecordPath } from "../../src/workflow/steps.js";
import { NIGHT, nightLog, nightRecords } from "./fixtures.js";

/** Fake values only: no real token is ever read by these tests. */
const ENV = { DISCORD_BOT_TOKEN: "fake", DISCORD_CHANNEL_ID: "d1", SLACK_BOT_TOKEN: "fake", SLACK_APP_TOKEN: "fake", SLACK_CHANNEL_ID: "s1" };

let dir: string;
let paths: { stateDir: string; runsDir: string };
const savedHome = process.env.OMEGA_HOME;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "publish-"));
  process.env.OMEGA_HOME = join(dir, "omega-home");
  paths = { stateDir: join(dir, "state"), runsDir: join(dir, "runs") };
  for (const line of nightLog()) appendRecord(join(paths.runsDir, `${NIGHT}.jsonl`), line);
  for (const record of nightRecords()) {
    const file = caseRecordPath(paths.stateDir, record.caseId);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, JSON.stringify(record));
  }
});
afterEach(() => {
  if (savedHome === undefined) delete process.env.OMEGA_HOME;
  else process.env.OMEGA_HOME = savedHome;
  rmSync(dir, { recursive: true, force: true });
});

function fakeConnectors() {
  const discord: DiscordMessage[] = [];
  const slack: unknown[] = [];
  let closed = 0;
  const connectors: Connectors = {
    discord: async () => ({
      channel: { send: async (message) => (discord.push(message), { id: `d${discord.length}` }) },
      close: async () => void closed++,
    }),
    slack: async () => ({ postMessage: async (args) => (slack.push(args), { ts: `s${slack.length}` }) }),
  };
  return { connectors, discord, slack, closed: () => closed };
}

describe("publishGazette", () => {
  it("writes the Gazette and evidence pages, then posts to Discord and Slack once", async () => {
    const lines: string[] = [];
    const fake = fakeConnectors();
    const code = await publishGazette(paths, NIGHT, { env: ENV, out: (l) => lines.push(l), connectors: fake.connectors });

    expect(code).toBe(0);
    const cases = nightRecords().length + 1;
    expect(fake.discord).toHaveLength(1 + cases);
    expect(fake.slack).toHaveLength(1 + cases);
    expect(fake.closed()).toBe(1);
    expect(readFileSync(join(paths.runsDir, NIGHT, "gazette.md"), "utf8")).toContain("Needs a human");
    expect(existsSync(join(paths.runsDir, NIGHT, "cases", "mdutils.html"))).toBe(true);
    expect(lines.join("\n")).toContain("prose: skipped: no key");

    const again = fakeConnectors();
    const second: string[] = [];
    expect(await publishGazette(paths, NIGHT, { env: ENV, out: (l) => second.push(l), connectors: again.connectors })).toBe(0);
    expect(again.discord).toEqual([]);
    expect(second.join("\n")).toMatch(/discord: already posted/);

    await publishGazette(paths, NIGHT, { env: ENV, out: () => {}, connectors: again.connectors, repost: true });
    expect(again.discord).toHaveLength(1 + cases);
  });

  it("skips a target whose env is not set and reports a failed post", async () => {
    const lines: string[] = [];
    const connectors: Partial<Connectors> = { slack: async () => Promise.reject(new Error("socket closed")) };
    const env = { SLACK_BOT_TOKEN: "fake", SLACK_APP_TOKEN: "fake", SLACK_CHANNEL_ID: "s1" };
    expect(await publishGazette(paths, NIGHT, { env, out: (l) => lines.push(l), connectors })).toBe(1);
    expect(lines.join("\n")).toMatch(/discord: skipped \(Discord is not configured: set DISCORD_BOT_TOKEN, DISCORD_CHANNEL_ID\)/);
    expect(lines.join("\n")).toMatch(/slack: failed \(socket closed\)/);
  });

  it("refuses a night that is still open", async () => {
    appendRecord(join(paths.runsDir, `${NIGHT}.jsonl`), { at: "x", event: "night-started" });
    const fake = fakeConnectors();
    const lines: string[] = [];
    expect(await publishGazette(paths, NIGHT, { env: ENV, out: (l) => lines.push(l), connectors: fake.connectors })).toBe(1);
    expect(lines[0]).toMatch(/still open/);
    expect(fake.discord).toEqual([]);
  });
});

describe("postPaperElsewhere", () => {
  it("posts a copy of the published paper with the wake-up line and records it next to the home ids", async () => {
    const fake = fakeConnectors();
    await publishGazette(paths, NIGHT, { env: ENV, out: () => {}, connectors: fake.connectors });
    const sent: DiscordMessage[] = [];
    const ids = await postPaperElsewhere(paths, NIGHT, "C2", { send: async (m) => (sent.push(m), { id: `c${sent.length}` }) });
    expect(sent).toHaveLength(fake.discord.length + 1);
    expect(JSON.stringify(sent[0])).toContain(WAKEUP_INTRO);
    const posted = readPosted(paths.runsDir, NIGHT);
    expect(posted.elsewhere).toEqual({ C2: ids });
    expect(posted.discord).toHaveLength(fake.discord.length);
  });

  it("refuses a night with no saved paper", async () => {
    await expect(postPaperElsewhere(paths, "2026-01-01", "C2", { send: async () => ({ id: "x" }) })).rejects.toThrow(/no saved Gazette/);
  });
});

describe("startBots", () => {
  const reviewer: Reviewer = { refusal: async () => undefined, review: async () => ({ ok: true, message: "" }) };

  it("starts each configured bot and stops them all", async () => {
    let running = 0;
    const start = async () => (running++, { stop: async () => void running-- });
    const lines: string[] = [];
    const stop = await startBots(paths, { env: ENV, out: (l) => lines.push(l), reviewer, bots: { discord: start, slack: start } });
    expect(running).toBe(2);
    await stop();
    expect(running).toBe(0);
  });

  it("refuses when neither bot is configured", async () => {
    await expect(startBots(paths, { env: {}, out: () => {}, reviewer })).rejects.toThrow(/no bot could start/);
  });
});

describe("the gazette and bots commands", () => {
  const run = async (env: Record<string, string>, ...argv: string[]) => {
    const lines: string[] = [];
    const code = await main([...argv, "--state", paths.stateDir, "--runs", paths.runsDir], (l) => lines.push(l), env);
    return { code, text: lines.join("\n") };
  };

  it("writes the latest night's Gazette and skips unconfigured targets", async () => {
    const { code, text } = await run({}, "gazette");
    expect(code).toBe(0);
    expect(text).toContain(join(paths.runsDir, NIGHT, "gazette.md"));
    expect(text).toContain(`front page: ${join(paths.runsDir, NIGHT, "index.html")}`);
    const html = readFileSync(join(paths.runsDir, NIGHT, "index.html"), "utf8");
    expect(html).toContain('href="cases/mdutils.html"');
    // Every case gets a page, the log-only "crashed" too, and every register row links to it.
    expect(html).toContain('href="cases/crashed.html"');
    expect(html).not.toContain('<details id="report-');
    const jumps = [...html.matchAll(/<a href="([^"]+)" class="jump">/g)];
    expect(jumps).toHaveLength(7);
    for (const href of jumps) expect(existsSync(join(paths.runsDir, NIGHT, href[1] as string))).toBe(true);
    expect(readFileSync(join(paths.runsDir, NIGHT, "cases", "crashed.html"), "utf8")).toContain("Docker died.");
    expect(existsSync(join(paths.runsDir, NIGHT, "assets", "night-office.webp"))).toBe(true);
    expect(text).toMatch(/discord: skipped/);
    expect(text).toMatch(/slack: skipped/);
  });

  it("explains a runs directory without any night", async () => {
    rmSync(paths.runsDir, { recursive: true, force: true });
    await expect(run({}, "gazette")).rejects.toThrow(/no night to report/);
  });

  it("refuses to run the bots without any token", async () => {
    await expect(run({}, "bots")).rejects.toThrow(/no bot could start/);
  });
});
