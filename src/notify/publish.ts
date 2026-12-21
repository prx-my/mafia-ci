import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ModelDeps } from "../agents/crew.js";
import type { PrTarget } from "../judge/github.js";
import { writeEvidencePages } from "../report/evidence-page.js";
import {
  buildGazette,
  loadNight,
  readSavedGazette,
  gazettePaths,
  saveGazette,
  writeProse,
  type GazetteFacts,
  type GazetteProse,
  type SavedGazette,
} from "../report/gazette.js";
import { NightBudget } from "../workflow/budget.js";
import { scheduleConfig, startSchedule } from "../workflow/schedule.js";
import type { NightPaths } from "../workflow/night.js";
import { connectDiscord, discordConfig, postGazetteToDiscord, startDiscordBot, type DiscordChannel, type DiscordConfig } from "./discord.js";
import { Narrator, WAKEUP_INTRO, type Posted } from "./narrator.js";
import { createReviewer, nightIsOpen, type Reviewer } from "./review.js";
import { connectSlack, postGazetteToSlack, slackConfig, startSlackBot, type SlackConfig, type SlackPoster } from "./slack.js";

type Env = Readonly<Record<string, string | undefined>>;

export interface Connectors {
  discord: (config: DiscordConfig) => Promise<{ channel: DiscordChannel; close: () => Promise<void> }>;
  slack: (config: SlackConfig) => Promise<SlackPoster>;
}

const REAL_CONNECTORS: Connectors = { discord: (config) => connectDiscord(config), slack: (config) => connectSlack(config) };

/**
 * Writes the night's Gazette files from the records: one illustrated case page per Gazette case, then
 * `runs/<night>/gazette.{json,md}` and the front page `index.html` with its `assets/`. With `model`, the prose is written once (kept in gazette.json and charged
 * to the night's budget); without it, any prose saved before is kept.
 */
export async function writeGazetteFiles(
  paths: NightPaths,
  night: string,
  opts: { model?: ModelDeps; targets?: Readonly<Record<string, PrTarget>> } = {},
): Promise<{ saved: SavedGazette; markdown: string; html: string; pages: string[] }> {
  const data = loadNight(paths, night);
  const facts = buildGazette(data);
  const before = readSavedGazette(paths.runsDir, night);
  let prose: GazetteProse | undefined = before?.prose;
  let note = before?.note;
  if (!prose && opts.model) {
    const written = await writeProse(facts, opts.model);
    new NightBudget(join(paths.stateDir, "spend.jsonl"), night).record(`gazette:${night}`, written.costUsd, "gazette prose");
    prose = written.prose;
    note = written.note;
  }
  const saved: SavedGazette = { facts, ...(prose ? { prose } : {}), ...(note ? { note } : {}) };
  const pages = writeEvidencePages(paths, night, facts, data.cases, opts.targets);
  const markdown = saveGazette(paths.runsDir, saved);
  return { saved, markdown, html: gazettePaths(paths.runsDir, facts.night).html, pages };
}

const postedFile = (runsDir: string, night: string) => join(runsDir, night, "posted.json");

/** Where the night's paper was posted (message ids by app); empty when it was not. */
export function readPosted(runsDir: string, night: string): Posted {
  const file = postedFile(runsDir, night);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Posted) : {};
}

function markPosted(runsDir: string, night: string, posted: Posted): void {
  const file = postedFile(runsDir, night);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(posted, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/**
 * Posts a copy of a night's published paper to another Discord channel (another server's
 * /wakeup) from the saved Gazette, so no model is called, and records it in posted.json.
 */
export async function postPaperElsewhere(paths: NightPaths, night: string, where: string, channel: DiscordChannel): Promise<string[]> {
  const saved = readSavedGazette(paths.runsDir, night);
  if (!saved) throw new Error(`night ${night} has no saved Gazette to copy`);
  const ids = await postGazetteToDiscord(saved.facts, channel, saved.prose, { intro: WAKEUP_INTRO });
  const posted = readPosted(paths.runsDir, night);
  markPosted(paths.runsDir, night, { ...posted, elsewhere: { ...posted.elsewhere, [where]: ids } });
  return ids;
}

export interface PublishOptions {
  env: Env;
  out: (line: string) => void;
  /** Post again even if this night was posted before. */
  repost?: boolean;
  connectors?: Partial<Connectors>;
  targets?: Readonly<Record<string, PrTarget>>;
  /** A line posted before the paper (the narrator's "Town, wake up", or the early edition's). */
  intro?: string;
}

/**
 * The morning Gazette for a night that has ended: writes its files, then posts it to Discord and to
 * Slack, each where its env is set and only once per night (posted.json), unless `repost`.
 * Returns 1 if the night is still open or a post failed.
 */
export async function publishGazette(paths: NightPaths, night: string, opts: PublishOptions): Promise<number> {
  if (await nightIsOpen(paths, night)) {
    opts.out(`Night ${night} is still open (or has no runs log); the Gazette is posted once it ends.`);
    return 1;
  }
  const { saved, markdown, html, pages } = await writeGazetteFiles(paths, night, { model: { env: opts.env }, targets: opts.targets });
  opts.out(`Gazette: ${markdown}; front page: ${html}; ${pages.length} evidence page(s)${saved.note ? ` (prose: ${saved.note})` : ""}`);
  const connectors = { ...REAL_CONNECTORS, ...opts.connectors };
  const posted = readPosted(paths.runsDir, night);
  let code = 0;

  const post = async (where: "discord" | "slack", configure: () => unknown, send: () => Promise<string[]>) => {
    try {
      configure();
    } catch (error) {
      opts.out(`${where}: skipped (${(error as Error).message})`);
      return;
    }
    if (posted[where] && !opts.repost) {
      opts.out(`${where}: already posted for ${night} (use --repost to post again)`);
      return;
    }
    try {
      posted[where] = await send();
      markPosted(paths.runsDir, night, posted);
      opts.out(`${where}: posted ${posted[where]?.length} message(s)`);
    } catch (error) {
      code = 1;
      opts.out(`${where}: failed (${(error as Error).message})`);
    }
  };

  const facts: GazetteFacts = saved.facts;
  await post(
    "discord",
    () => discordConfig(opts.env),
    async () => {
      const { channel, close } = await connectors.discord(discordConfig(opts.env));
      try {
        return await postGazetteToDiscord(facts, channel, saved.prose, opts.intro ? { intro: opts.intro } : {});
      } finally {
        await close();
      }
    },
  );
  await post(
    "slack",
    () => slackConfig(opts.env),
    async () => {
      const config = slackConfig(opts.env);
      return postGazetteToSlack(facts, await connectors.slack(config), config.channelId, saved.prose, opts.intro ? { intro: opts.intro } : {});
    },
  );
  return code;
}

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export interface Bots {
  discord: typeof startDiscordBot;
  slack: typeof startSlackBot;
}

/**
 * Starts the Discord bot and the Slack app (Socket Mode), each where its env is set. Resolves to a
 * stop function, or throws when neither is configured.
 */
export async function startBots(
  paths: NightPaths,
  opts: {
    env: Env;
    out: (line: string) => void;
    bots?: Partial<Bots>;
    reviewer?: Reviewer;
    targets?: Readonly<Record<string, PrTarget>>;
    /** The queue the bot's nights work (`--benchmark`); with it, the bots answer /goodnight, /wakeup and /nightshift. */
    benchmarkDir?: string;
    narrator?: Narrator;
    connectors?: Partial<Connectors>;
    /** Run the daily schedule (default: when there is a narrator, per `MAFIA_SCHEDULE`). */
    schedule?: boolean;
  },
): Promise<() => Promise<void>> {
  const reviewer = opts.reviewer ?? createReviewer({ paths, ...(opts.targets ? { targets: opts.targets } : {}) });
  const narrator =
    opts.narrator ??
    (opts.benchmarkDir
      ? new Narrator({
          paths,
          benchmarkDir: opts.benchmarkDir,
          publish: (night, intro) =>
            publishGazette(paths, night, { env: opts.env, out: opts.out, intro, ...(opts.targets ? { targets: opts.targets } : {}), ...(opts.connectors ? { connectors: opts.connectors } : {}) }),
          posted: (night) => readPosted(paths.runsDir, night),
          log: opts.out,
        })
      : undefined);
  const bot = {
    env: opts.env,
    ...(narrator ? { narrator } : {}),
    paperElsewhere: (night: string, where: string, channel: DiscordChannel) => postPaperElsewhere(paths, night, where, channel),
  };
  const bots: Bots = { discord: startDiscordBot, slack: startSlackBot, ...opts.bots };
  const stops: (() => Promise<void>)[] = [];
  const problems: string[] = [];
  for (const [name, start] of [
    ["Discord", () => bots.discord(discordConfig(opts.env), reviewer, undefined, undefined, bot)],
    ["Slack", () => bots.slack(slackConfig(opts.env), reviewer, undefined, bot)],
  ] as const) {
    try {
      stops.push((await start()).stop);
      opts.out(`${name} bot: running`);
    } catch (error) {
      problems.push(`${name}: ${(error as Error).message}`);
      opts.out(`${name} bot: not running (${(error as Error).message})`);
    }
  }
  if (!stops.length) throw new Error(`no bot could start. ${problems.join("; ")}`);
  if (narrator && opts.schedule !== false) {
    const config = scheduleConfig(opts.env);
    if (config.on) {
      const schedule = startSchedule({
        config,
        view: () => {
          const status = narrator.status();
          return { status, posted: narrator.paperIsOut(status) };
        },
        act: (action) => narrator.scheduled(action),
        log: opts.out,
      });
      stops.push(async () => schedule.stop());
      opts.out(`Schedule: the night at ${clock(config.nightAt)}, the paper at ${clock(config.paperAt)} (MAFIA_SCHEDULE=off turns it off)`);
      void schedule.tick();
    } else {
      opts.out("Schedule: off");
    }
  }
  return async () => {
    for (const stop of stops) await stop();
  };
}
