import { appendRunsLog } from "../workflow/steps.js";
import { isProcessAlive, type NightPaths } from "../workflow/night.js";
import type { ScheduleAction } from "../workflow/schedule.js";
import {
  clockTime,
  nightStatus,
  NightRunning,
  parseHours,
  queueSize,
  readNightLiveness,
  startNight,
  type NightStatus,
  type StartedNight,
} from "../workflow/start.js";

/** Where the paper was posted: message ids by app (`runs/<night>/posted.json`). */
export interface Posted {
  discord?: string[];
  slack?: string[];
  /** Copies posted by /wakeup in other channels (other servers): message ids by channel id. */
  elsewhere?: Record<string, string[]>;
}

export const NOT_OUT_YET = "Today's paper isn't out yet. Try /wakeup again after the morning edition.";
export const CANNOT_POST_HERE = "I couldn't post in this channel. Give Mafia CI permission to view it and send messages, then try again.";

/** One answer to a command or button. */
export interface Reply {
  text: string;
  /** Only the person who asked sees it. */
  ephemeral: boolean;
  /** Offer the Print the early edition button. */
  earlyEdition?: boolean;
}

/** The first reply, and for slow work (posting the paper) the reply that follows it. */
export interface Answer {
  reply: Reply;
  follow?: () => Promise<Reply>;
}

/** Who is asking: why they may not act (not an operator), and how to link a posted paper. */
export interface Asker {
  refusal?: string;
  by?: string;
  /** A link to the posted paper on the asker's app, if it was posted there. */
  link?: (posted: Posted) => string | undefined;
}

export const WAKEUP_INTRO = "☀️ Town, wake up. Here is what happened while you slept.";
export const earlyIntro = (at: number) => `Early edition: the night shift was called in at ${clockTime(at)}.`;

export interface NarratorDeps {
  paths: NightPaths;
  benchmarkDir: string;
  now?: () => number;
  alive?: (pid: number) => boolean;
  /** Starts the night (default: `startNight`, a detached `night` process). */
  start?: (hours: number, by?: string) => StartedNight;
  /** Cases in the queue (default: counted from the benchmark directory). */
  queued?: () => number;
  /** Posts the night's paper after `intro` to every configured app; 0 when it went out. */
  publish: (night: string, intro: string) => Promise<number>;
  /** Where the night's paper went, if anywhere. */
  posted: (night: string) => Posted;
  /** Asks the night process to stop cleanly (default: SIGTERM). */
  signal?: (pid: number) => void;
  /** Resolves once the night process has stopped and written its Gazette (default: polls the heartbeat). */
  waitForEnd?: (pid: number) => Promise<boolean>;
  log?: (line: string) => void;
}

const isPosted = (posted: Posted) => Boolean(posted.discord?.length || posted.slack?.length);

const statusLine = (status: NightStatus & { state: "running" | "done" }) => `${status.done} of ${status.total} cases done`;

/**
 * The Mafia narrator behind /goodnight, /wakeup, /nightshift, the early edition and the daily
 * schedule, the same for Discord and Slack. The apps check who is asking (`Asker.refusal`) and
 * render the replies; this decides what to say and do.
 */
export class Narrator {
  private readonly now: () => number;
  private calledIn: number | undefined;
  /** `<night>:<channel>` copies being posted now, so two quick /wakeups post once. */
  private readonly copying = new Set<string>();

  constructor(private readonly deps: NarratorDeps) {
    this.now = deps.now ?? Date.now;
  }

  status(): NightStatus {
    return nightStatus(this.deps.paths, this.now(), this.deps.alive ?? isProcessAlive);
  }

  /** Whether tonight's paper is out. */
  paperIsOut(status: NightStatus = this.status()): boolean {
    return status.state !== "none" && isPosted(this.deps.posted(status.night));
  }

  /** /nightshift: the status line alone, for anyone, privately. */
  nightshift(): Reply {
    const status = this.status();
    if (status.state === "none") return { text: "There is no night shift tonight. Say /goodnight to start one.", ephemeral: true };
    if (status.state === "running") {
      return { text: `The night shift is out: ${statusLine(status)}, back by ${clockTime(status.deadline)}.`, ephemeral: true };
    }
    const paper = this.paperIsOut(status) ? "The paper is out." : "Say /wakeup for the paper.";
    return { text: `The night shift is back: ${statusLine(status)}. ${paper}`, ephemeral: true };
  }

  /** /goodnight [hours]: starts the night (operators), or says why not. */
  goodnight(hours: string | number | undefined | null, asker: Asker): Reply {
    const status = this.status();
    if (status.state === "running") {
      return { text: `The night shift is already out: ${statusLine(status)}, back by ${clockTime(status.deadline)}.`, ephemeral: true };
    }
    if (status.state === "done" && !this.paperIsOut(status)) return { text: "Tonight's shift is done. Say /wakeup for the paper.", ephemeral: true };
    if (asker.refusal) return { text: asker.refusal, ephemeral: true };
    let h: number;
    try {
      h = parseHours(hours);
    } catch (error) {
      return { text: (error as Error).message, ephemeral: true };
    }
    try {
      const queued = (this.deps.queued ?? (() => queueSize(this.deps.benchmarkDir)))();
      const started = this.startNight(h, asker.by);
      return {
        text: `🌙 Night falls on the build. Everyone close your eyes. The night shift is out with ${queued} cases in the queue and will be back by ${clockTime(started.deadline)}.`,
        ephemeral: false,
      };
    } catch (error) {
      if (error instanceof NightRunning) return this.goodnight(hours, asker);
      return { text: `The night shift could not start: ${(error as Error).message}`, ephemeral: true };
    }
  }

  private startNight(hours: number, by?: string): StartedNight {
    const start =
      this.deps.start ?? ((h: number, who?: string) => startNight({ paths: this.deps.paths, benchmarkDir: this.deps.benchmarkDir, hours: h, ...(who ? { by: who } : {}) }));
    const started = start(hours, by);
    this.deps.log?.(`night ${started.night} started by ${by ?? "someone"}: pid ${started.pid}, log ${started.log}`);
    return started;
  }

  /** /wakeup: posts the paper (operators), links the one already out, or says where the night stands. */
  wakeup(asker: Asker): Answer {
    const status = this.status();
    if (status.state === "none") return { reply: { text: "There was no night shift last night. Say /goodnight to start one.", ephemeral: true } };
    if (status.state === "running") {
      return {
        reply: {
          text: `The night shift is still out: ${statusLine(status)}. The paper will be ready around ${clockTime(status.deadline)}.`,
          ephemeral: true,
          earlyEdition: true,
        },
      };
    }
    const posted = this.deps.posted(status.night);
    if (isPosted(posted)) {
      const link = asker.link?.(posted);
      return { reply: { text: link ? `Today's paper is already out: ${link}` : "Today's paper is already out in the channel.", ephemeral: true } };
    }
    if (asker.refusal) return { reply: { text: asker.refusal, ephemeral: true } };
    return {
      reply: { text: "☀️ Printing the paper…", ephemeral: true },
      follow: () => this.print(status.night, this.calledIn !== undefined ? earlyIntro(this.calledIn) : WAKEUP_INTRO),
    };
  }

  /**
   * /wakeup in a channel other than the home one (another server): once the home paper is out,
   * anyone gets a copy posted there, once per channel per night; until then, the usual status.
   */
  wakeupElsewhere(where: string, asker: Asker, post: (night: string) => Promise<string[]>): Answer {
    const status = this.status();
    if (status.state !== "done") return this.wakeup(asker);
    const posted = this.deps.posted(status.night);
    if (!isPosted(posted)) return { reply: { text: NOT_OUT_YET, ephemeral: true } };
    if (posted.elsewhere?.[where]?.length) {
      const link = asker.link?.(posted);
      return { reply: { text: link ? `Today's paper is already out: ${link}` : "Today's paper is already out in this channel.", ephemeral: true } };
    }
    const key = `${status.night}:${where}`;
    if (this.copying.has(key)) return { reply: { text: "The paper is being posted here now.", ephemeral: true } };
    this.copying.add(key);
    return {
      reply: { text: "☀️ Printing the paper…", ephemeral: true },
      follow: async () => {
        try {
          await post(status.night);
          return { text: "The paper is out.", ephemeral: true };
        } catch (error) {
          this.deps.log?.(`paper copy for ${where} failed: ${(error as Error).message}`);
          return { text: CANNOT_POST_HERE, ephemeral: true };
        } finally {
          this.copying.delete(key);
        }
      },
    };
  }

  /**
   * Print the early edition (operators): stops the night cleanly (SIGTERM: the experiments in
   * progress finish and are checkpointed), waits for it to write its Gazette, then posts it.
   */
  earlyEdition(asker: Asker): Answer {
    if (asker.refusal) return { reply: { text: asker.refusal, ephemeral: true } };
    const status = this.status();
    if (status.state !== "running") return this.wakeup(asker);
    const pid = status.pid ?? readNightLiveness(this.deps.paths.stateDir)?.pid;
    if (pid === undefined) return { reply: { text: "The night shift is out, but its process could not be found.", ephemeral: true } };
    const at = this.now();
    this.calledIn = at;
    try {
      (this.deps.signal ?? ((p: number) => process.kill(p, "SIGTERM")))(pid);
    } catch (error) {
      return { reply: { text: `The night shift could not be called in: ${(error as Error).message}`, ephemeral: true } };
    }
    appendRunsLog(this.deps.paths.runsDir, status.night, { event: "called-in", by: asker.by ?? "someone", pid });
    return {
      reply: { text: `Calling the night shift in (${statusLine(status)}). The early edition follows once the experiments in progress finish.`, ephemeral: true },
      follow: async () => {
        const ended = await (this.deps.waitForEnd ?? ((p: number) => this.waitForEnd(p)))(pid);
        if (!ended) return { text: "The night shift has not come back yet; say /wakeup in a few minutes for the paper.", ephemeral: true };
        return this.print(status.night, earlyIntro(at));
      },
    };
  }

  /** Polls until the night heartbeat is gone or stale (the process exited). */
  private async waitForEnd(pid: number, timeoutMs = 60 * 60_000, pollMs = 2_000): Promise<boolean> {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (this.status().state !== "running" && !(this.deps.alive ?? isProcessAlive)(pid)) return true;
      await new Promise((wake) => setTimeout(wake, pollMs));
    }
    return false;
  }

  private async print(night: string, intro: string): Promise<Reply> {
    const code = await this.deps.publish(night, intro);
    if (code === 0 && isPosted(this.deps.posted(night))) return { text: "The paper is out.", ephemeral: true };
    return { text: "The paper could not be posted; the bot's log says why.", ephemeral: true };
  }

  /** Carries out one action of the daily schedule, logged as `scheduled-night` or `scheduled-paper`. */
  async scheduled(action: ScheduleAction): Promise<void> {
    if (action.kind === "start-night") {
      const started = this.startNight(action.hours, "the schedule");
      appendRunsLog(this.deps.paths.runsDir, started.night, { event: "scheduled-night", hours: action.hours, pid: started.pid });
      return;
    }
    const code = await this.deps.publish(action.night, WAKEUP_INTRO);
    appendRunsLog(this.deps.paths.runsDir, action.night, { event: "scheduled-paper", ok: code === 0 });
  }
}
