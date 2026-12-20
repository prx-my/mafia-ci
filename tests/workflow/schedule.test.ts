import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Narrator } from "../../src/notify/narrator.js";
import { readRunsLog } from "../../src/workflow/night.js";
import { scheduleConfig, scheduleTick, startSchedule, type ScheduleConfig, type ScheduleView } from "../../src/workflow/schedule.js";
import type { NightStatus } from "../../src/workflow/start.js";

const at = (hour: number, minute = 0, day = 21) => new Date(2026, 11, day, hour, minute).getTime();
const CONFIG: ScheduleConfig = scheduleConfig({});
const NONE: ScheduleView = { status: { state: "none" }, posted: false };
const night = (state: "running" | "done"): NightStatus => ({ state, night: "2026-12-21", done: 3, total: 7, deadline: at(7, 30) });
const DONE: ScheduleView = { status: night("done"), posted: false };

describe("scheduleConfig", () => {
  it("defaults to on, 01:00 and 09:00, and reads the env", () => {
    expect(CONFIG).toEqual({ on: true, nightAt: 60, paperAt: 540 });
    expect(scheduleConfig({ MAFIA_SCHEDULE: "off", MAFIA_NIGHT_AT: "23:30", MAFIA_PAPER_AT: "23:45" })).toEqual({ on: false, nightAt: 1410, paperAt: 1425 });
  });

  it("refuses times it cannot read", () => {
    expect(() => scheduleConfig({ MAFIA_NIGHT_AT: "1am" })).toThrow(/MAFIA_NIGHT_AT must be a local time HH:MM/);
    expect(() => scheduleConfig({ MAFIA_PAPER_AT: "25:00" })).toThrow(/MAFIA_PAPER_AT/);
    expect(() => scheduleConfig({ MAFIA_SCHEDULE: "maybe" })).toThrow(/MAFIA_SCHEDULE must be on or off/);
    expect(() => scheduleConfig({ MAFIA_NIGHT_AT: "10:00" })).toThrow(/before MAFIA_PAPER_AT/);
  });
});

describe("the 01:00 decision", () => {
  it("starts the night once when none ran tonight", () => {
    expect(scheduleTick(at(0, 59), CONFIG, {}, NONE).actions).toEqual([]);
    const first = scheduleTick(at(1), CONFIG, {}, NONE);
    expect(first.actions).toEqual([{ kind: "start-night", hours: 6.5 }]);
    expect(scheduleTick(at(1, 1), CONFIG, first.state, NONE).actions).toEqual([]);
  });

  it("leaves a night that is running or done alone", () => {
    expect(scheduleTick(at(1), CONFIG, {}, { status: night("running"), posted: false }).actions).toEqual([]);
    expect(scheduleTick(at(1), CONFIG, {}, DONE).actions).toEqual([]);
  });

  it("catches up a missed night before the paper, ending it before 09:00", () => {
    expect(scheduleTick(at(5), CONFIG, {}, NONE).actions).toEqual([{ kind: "start-night", hours: 3.75 }]);
    expect(scheduleTick(at(8, 30), CONFIG, {}, NONE).actions).toEqual([]);
    expect(scheduleTick(at(9, 30), CONFIG, {}, NONE).actions).toEqual([]);
  });
});

describe("the 09:00 decision", () => {
  it("posts the paper once if a night finished and it is not out", () => {
    expect(scheduleTick(at(8, 59), CONFIG, {}, DONE).actions).toEqual([]);
    const first = scheduleTick(at(9), CONFIG, {}, DONE);
    expect(first.actions).toEqual([{ kind: "post-paper", night: "2026-12-21" }]);
    expect(scheduleTick(at(9, 1), CONFIG, first.state, DONE).actions).toEqual([]);
    expect(scheduleTick(at(9), CONFIG, {}, { ...DONE, posted: true }).actions).toEqual([]);
    expect(scheduleTick(at(9), CONFIG, {}, NONE).actions).toEqual([]);
  });

  it("waits while the night is still running, then posts", () => {
    const waiting = scheduleTick(at(9), CONFIG, {}, { status: night("running"), posted: false });
    expect(waiting.actions).toEqual([]);
    expect(scheduleTick(at(9, 40), CONFIG, waiting.state, DONE).actions).toEqual([{ kind: "post-paper", night: "2026-12-21" }]);
  });

  it("catches up once when the bot starts the same morning, and not after noon", () => {
    expect(scheduleTick(at(11, 59), CONFIG, {}, DONE).actions).toEqual([{ kind: "post-paper", night: "2026-12-21" }]);
    expect(scheduleTick(at(12), CONFIG, {}, DONE).actions).toEqual([]);
  });

  it("does nothing when the schedule is off", () => {
    const off = { ...CONFIG, on: false };
    expect(scheduleTick(at(1), off, {}, NONE).actions).toEqual([]);
    expect(scheduleTick(at(9), off, {}, DONE).actions).toEqual([]);
  });
});

describe("running the schedule", () => {
  it("hands each decision to the narrator, which logs scheduled-night and scheduled-paper", async () => {
    const dir = mkdtempSync(join(tmpdir(), "schedule-"));
    try {
      const paths = { stateDir: join(dir, "state"), runsDir: join(dir, "runs") };
      const published: string[] = [];
      const narrator = new Narrator({
        paths,
        benchmarkDir: dir,
        start: (hours) => ({ night: "2026-12-21", pid: 99, deadline: at(1) + hours * 3_600_000, command: [], log: "" }),
        publish: async (n) => (published.push(n), 0),
        posted: () => ({}),
      });
      let now = at(1);
      let view: ScheduleView = NONE;
      const schedule = startSchedule({ config: CONFIG, view: () => view, act: (action) => narrator.scheduled(action), now: () => now, intervalMs: 3_600_000 });
      await schedule.tick();
      now = at(9);
      view = DONE;
      await schedule.tick();
      schedule.stop();
      expect(published).toEqual(["2026-12-21"]);
      const events = readRunsLog(paths.runsDir, "2026-12-21").map((line) => line.event);
      expect(events).toEqual(["scheduled-night", "scheduled-paper"]);
      expect(readRunsLog(paths.runsDir, "2026-12-21")[0]).toMatchObject({ hours: 6.5, pid: 99 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
