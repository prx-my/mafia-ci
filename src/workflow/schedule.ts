import { DEFAULT_NIGHT_HOURS, localDate, type NightStatus } from "./start.js";

type Env = Readonly<Record<string, string | undefined>>;

/** Minutes after local midnight. */
type Minutes = number;

export interface ScheduleConfig {
  on: boolean;
  /** `MAFIA_NIGHT_AT` (default 01:00): start the night if none ran tonight. */
  nightAt: Minutes;
  /** `MAFIA_PAPER_AT` (default 09:00): post the paper if it was not posted today. */
  paperAt: Minutes;
}

/** A missed paper is caught up until noon (or three hours after a paper time past noon). */
const NOON: Minutes = 12 * 60;
/** A night is started only with at least this long before the paper. */
const MIN_NIGHT_MINUTES = 60;
/** A caught-up night ends this long before the paper. */
const PAPER_MARGIN_MINUTES = 15;

function parseClock(name: string, value: string | undefined, fallback: Minutes): Minutes {
  if (value === undefined || !value.trim()) return fallback;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  const hours = Number(match?.[1]);
  const minutes = Number(match?.[2]);
  if (!match || hours > 23 || minutes > 59) throw new Error(`${name} must be a local time HH:MM, got ${JSON.stringify(value)}`);
  return hours * 60 + minutes;
}

/** Reads `MAFIA_SCHEDULE` (on|off, default on), `MAFIA_NIGHT_AT` (01:00) and `MAFIA_PAPER_AT` (09:00). */
export function scheduleConfig(env: Env): ScheduleConfig {
  const flag = (env.MAFIA_SCHEDULE ?? "").trim().toLowerCase();
  if (flag && flag !== "on" && flag !== "off") throw new Error(`MAFIA_SCHEDULE must be on or off, got ${JSON.stringify(env.MAFIA_SCHEDULE)}`);
  const nightAt = parseClock("MAFIA_NIGHT_AT", env.MAFIA_NIGHT_AT, 60);
  const paperAt = parseClock("MAFIA_PAPER_AT", env.MAFIA_PAPER_AT, 9 * 60);
  if (nightAt >= paperAt) throw new Error("MAFIA_NIGHT_AT must come before MAFIA_PAPER_AT");
  return { on: flag !== "off", nightAt, paperAt };
}

/** The local dates the schedule last handled each time on. */
export interface ScheduleState {
  night?: string;
  paper?: string;
}

export type ScheduleAction = { kind: "start-night"; hours: number } | { kind: "post-paper"; night: string };

/** What the schedule sees: tonight's night shift and whether its paper is out. */
export interface ScheduleView {
  status: NightStatus;
  posted: boolean;
}

/**
 * One tick of the daily schedule (pure). Between the night time and the paper time, it starts the
 * night once if no night ran tonight (ending it before the paper, at most 6.5 hours); from the paper
 * time until noon it posts the paper once, if a night finished and its paper is not out, and waits
 * while the night is still running. The same windows make a bot started late catch up once.
 */
export function scheduleTick(now: number, config: ScheduleConfig, state: ScheduleState, view: ScheduleView): { actions: ScheduleAction[]; state: ScheduleState } {
  if (!config.on) return { actions: [], state };
  const date = new Date(now);
  const today = localDate(now);
  const minute = date.getHours() * 60 + date.getMinutes();
  const actions: ScheduleAction[] = [];
  const next: ScheduleState = { ...state };

  if (state.night !== today && minute >= config.nightAt && minute < config.paperAt) {
    next.night = today;
    const left = config.paperAt - PAPER_MARGIN_MINUTES - minute;
    if (view.status.state === "none" && left >= MIN_NIGHT_MINUTES) {
      actions.push({ kind: "start-night", hours: Math.min(DEFAULT_NIGHT_HOURS, Math.floor(left / 15) / 4) });
    }
  }

  const paperUntil = config.paperAt < NOON ? NOON : config.paperAt + 3 * 60;
  if (state.paper !== today && minute >= config.paperAt && minute < paperUntil && view.status.state !== "running") {
    next.paper = today;
    if (view.status.state === "done" && !view.posted) actions.push({ kind: "post-paper", night: view.status.night });
  }
  return { actions, state: next };
}

export interface ScheduleRunner {
  stop(): void;
  /** One tick now (the bot calls it at start for the catch-up). */
  tick(): Promise<void>;
}

/** Runs `scheduleTick` every minute (and once at start), handing each action to `act`. */
export function startSchedule(opts: {
  config: ScheduleConfig;
  view: () => ScheduleView;
  act: (action: ScheduleAction) => Promise<void>;
  now?: () => number;
  log?: (line: string) => void;
  intervalMs?: number;
}): ScheduleRunner {
  let state: ScheduleState = {};
  let busy = false;
  const tick = async () => {
    if (busy || !opts.config.on) return;
    busy = true;
    try {
      const result = scheduleTick((opts.now ?? Date.now)(), opts.config, state, opts.view());
      state = result.state;
      for (const action of result.actions) await opts.act(action);
    } catch (error) {
      opts.log?.(`schedule: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      busy = false;
    }
  };
  const timer = opts.config.on ? setInterval(() => void tick(), opts.intervalMs ?? 60_000) : undefined;
  timer?.unref();
  return { stop: () => clearInterval(timer), tick };
}
