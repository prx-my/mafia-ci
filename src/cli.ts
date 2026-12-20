import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Night, type CaseRecord, type CaseRunResult, type NightPaths, type WorkflowMode } from "./workflow/night.js";
import { WorkQueue } from "./queue/queue.js";
import { openWindow, runNightly } from "./workflow/nightly.js";
import { claimNight, queueSize } from "./workflow/start.js";
import { NightStop, stopOnSigterm } from "./workflow/stop.js";
import { caseRecordPath } from "./workflow/steps.js";
import { checkSubdir } from "./sandbox/runner.js";
import { publishGazette, startBots, writeGazetteFiles } from "./notify/publish.js";
import { latestNight, readSavedGazette } from "./report/gazette.js";
import { scoreNight, scoreTable } from "./report/score.js";
import { loadEnvFile } from "./envfile.js";

/** Kill the worker once this many experiments are recorded (plan, Task 6). */
export const PLUG_TEST_KILL_AFTER = 20;

export interface ParsedArgs {
  command: string;
  flags: Record<string, string | true>;
}

/** `<command> [--flag value | --switch]...`; no command reads as `help`. */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const [command = "help", ...rest] = argv;
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] as string;
    if (!arg.startsWith("--")) throw new Error(`unexpected argument: ${arg}`);
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[arg.slice(2)] = next;
      i++;
    } else {
      flags[arg.slice(2)] = true;
    }
  }
  return { command, flags };
}

/** The directory holding package.json, found upwards from this module (src or dist). */
function projectRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, "package.json"))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error("package.json not found above the cli module");
    dir = parent;
  }
  return dir;
}

export interface CaseFile {
  repo: string;
  commit: string;
  python: string;
  /** A monorepo's Python package directory, run from there. */
  subdir?: string;
}

/** Reads `cases/<id>.json`. */
export function loadCaseFile(caseId: string, casesDir = join(projectRoot(), "cases")): CaseFile {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(caseId)) throw new Error(`invalid case id: ${JSON.stringify(caseId)}`);
  const file = join(casesDir, `${caseId}.json`);
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<CaseFile>;
  for (const key of ["repo", "commit", "python"] as const) {
    if (typeof parsed[key] !== "string") throw new Error(`${file}: "${key}" must be a string`);
  }
  const subdir = parsed.subdir === undefined ? undefined : checkSubdir(typeof parsed.subdir === "string" ? parsed.subdir : "");
  return { repo: parsed.repo as string, commit: parsed.commit as string, python: parsed.python as string, ...(subdir ? { subdir } : {}) };
}

const row = (label: string, value: string | number) => `${label.padEnd(22)}${String(value).padStart(5)}`;
const list = (items: readonly string[]) => (items.length ? items.join(", ") : "none");

/** The evidence of a case record, as `npm run evidence` prints it. */
export function formatEvidence(record: CaseRecord): string {
  const lines = [`Case ${record.caseId}: ${record.verdict}`, `${"Repo".padEnd(13)}${record.repo} @ ${record.commit}`];
  if (record.reason) lines.push(`${"Reason".padEnd(13)}${record.reason.split("\n").join(`\n${" ".repeat(13)}`)}`);
  for (const note of record.notes ?? []) lines.push(`${"Note".padEnd(13)}${note}`);
  if (record.victim) lines.push(`${"Victim".padEnd(13)}${record.victim}`);
  if (record.culprits.length) lines.push(`${"Culprit".padEnd(13)}${list(record.culprits)}`);
  if (record.victim) lines.push(`${"Accomplices".padEnd(13)}${list(record.accomplices)}`);
  if (record.leak) lines.push(`${"Leak".padEnd(13)}${record.leak.leak}: ${record.leak.explanation}`);
  if (record.repair) {
    lines.push(`${"Repair".padEnd(13)}${record.repair.status === "attempted" ? `${record.repair.attempts.length} attempt(s)` : `not attempted (${record.repair.reason})`}`);
  }
  if (record.judgement) lines.push(`${"Judgement".padEnd(13)}${record.judgement.verdict}`);
  lines.push("", `${"experiment".padEnd(16)}order  →  result`);
  for (const evidence of record.evidence) {
    lines.push(`${evidence.label.padEnd(16)}${evidence.order.join(" → ")}   ${evidence.result}`);
  }
  return lines.join("\n");
}

/** The recovery table of spec §7.5, from a resumed run. */
export function recoveryTable(result: CaseRunResult): string {
  const { completedAtStart, completed, repeated, interrupted } = result.experiments;
  const primary = result.state.investigations?.[result.state.primary ?? -1];
  const verdict = [`${"Verdict".padEnd(22)}${result.state.verdict ?? result.status}`];
  if (primary) {
    verdict.push(`victim ${primary.victim}`, `culprit ${list(primary.culprits)}`, `accomplices ${list(primary.accomplices)}`);
  }
  return [
    result.resumedFrom ? `Investigation recovered (resumed_from ${result.resumedFrom})` : `Investigation ${result.runId} (no restart)`,
    `${row("Completed experiments", completedAtStart)}   Repeated: ${repeated}`,
    `${row("Interrupted", interrupted)}   ${interrupted ? "(re-run: no result had been recorded)" : "(none in flight at the kill)"}`,
    `${row("Pending", completed - completedAtStart)}   (run after the restart)`,
    `${row("Tirion calls reused", result.effects.tirionReused)}   Duplicate patches: ${result.effects.duplicatePatches}   Duplicate PRs: ${result.effects.duplicatePrs}`,
    verdict.join("   "),
  ].join("\n");
}

/** Complete (newline-terminated) records in a JSONL file. */
function countRecords(file: string): number {
  try {
    return readFileSync(file).reduce((n, byte) => (byte === 0x0a ? n + 1 : n), 0);
  } catch {
    return 0;
  }
}

export interface PlugTestOptions {
  stateDir: string;
  killAfter: number;
  /** Starts the investigation in a child process (the worker). */
  spawnWorker: () => ChildProcess;
  /** Restarts after the kill: resumes the killed run. */
  resume: () => Promise<CaseRunResult>;
  out: (line: string) => void;
  pollMs?: number;
}

/**
 * The pull-the-plug test: start the worker, SIGKILL it (and its process group) once
 * `killAfter` experiments are recorded, resume, and print the recovery table. Exit code 1
 * if any experiment was repeated or the resumed run did not succeed.
 */
export async function runPlugTest(opts: PlugTestOptions): Promise<{ result: CaseRunResult; exitCode: number; killedAt: number }> {
  const file = join(opts.stateDir, "experiments.jsonl");
  const child = opts.spawnWorker();
  let exited = false;
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((done) =>
    child.once("exit", (code, signal) => {
      exited = true;
      done({ code, signal });
    }),
  );
  while (!exited) {
    if (countRecords(file) >= opts.killAfter) {
      try {
        process.kill(-(child.pid as number), "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
      break;
    }
    await new Promise((wake) => setTimeout(wake, opts.pollMs ?? 200));
  }
  const { code, signal } = await exit;
  if (signal !== "SIGKILL") {
    throw new Error(`the worker ended (exit ${code}) before ${opts.killAfter} experiments were recorded: nothing to pull the plug on`);
  }
  const killedAt = countRecords(file);
  opts.out(`Pulled the plug: SIGKILL after ${killedAt} recorded experiments. Restarting.`);
  const result = await opts.resume();
  opts.out(`resumed_from: ${result.resumedFrom}`);
  opts.out(recoveryTable(result));
  const exitCode = result.experiments.repeated > 0 || result.status !== "succeeded" ? 1 : 0;
  return { result, exitCode, killedAt };
}

const today = () => new Date().toLocaleDateString("en-CA");

function stringFlag(flags: ParsedArgs["flags"], name: string): string | undefined {
  const value = flags[name];
  if (value === true) throw new Error(`--${name} needs a value`);
  return value;
}

function requireCase(flags: ParsedArgs["flags"]): string {
  const caseId = stringFlag(flags, "case");
  if (!caseId) throw new Error("--case <id> is required");
  return caseId;
}

const HELP = `Mafia CI
  npm run investigate -- --case <id>   prepare, discover and investigate (Docker, no keys)
  npm run resume [-- --run <id>]       continue the latest (or the named) open run
  npm run plug-test [-- --case <id> --after <n>]
                                       kill the investigation mid-way, resume, print the recovery table
  npm run evidence -- --case <id>      print the case's evidence rows
  node dist/src/cli.js run --case <id> the full case: investigate, then repair with Tirion, judge and
                                       record (after npm run build; no npm script)
  npm run night -- --hours <h>         work the queue (benchmark, backlog, extras) for h hours (default 6.5),
                                       2 cases at a time; a restart resumes the same window; SIGTERM stops
                                       it cleanly after the experiments in progress
  npm run gazette [-- --night <date> --repost]
                                       write the latest (or the named) ended night's Gazette and evidence
                                       pages, then post it to Discord and Slack (where configured), once
  npm run score [-- --night <date>]    score the latest (or the named) ended night against the benchmark
                                       ground truth; writes runs/<date>/score.{json,md}
  npm run bots                         answer the Gazette's Approve / Reject / Evidence buttons and the
                                       /goodnight, /wakeup and /nightshift commands; runs the daily schedule
Options: --state <dir> (default state), --runs <dir> (default runs), --cases <dir> (default cases),
         --benchmark <dir> (default benchmark)`;

function printResult(result: CaseRunResult, paths: NightPaths, out: (line: string) => void): void {
  out(`Case ${result.state.input.caseId}: ${result.state.verdict ?? "open"} (run ${result.runId}, ${result.status})`);
  if (result.state.reason) out(`Reason: ${result.state.reason}`);
  out(`Experiments: ${result.experiments.completed} recorded, ${result.experiments.repeated} repeated`);
  const file = caseRecordPath(paths.stateDir, result.state.input.caseId);
  if (existsSync(file)) out(formatEvidence(JSON.parse(readFileSync(file, "utf8")) as CaseRecord));
}

let envFileLoaded = false;

/**
 * Omega's OSS telemetry is off unless the user opts in (`OMEGA_TELEMETRY=1`): Mafia CI runs on
 * people's own projects. An explicit value, from the shell or `.env`, is left alone.
 */
export function defaultTelemetryOff(env: Record<string, string | undefined> = process.env): void {
  if (env.OMEGA_TELEMETRY === undefined) env.OMEGA_TELEMETRY = "0";
}

/** Runs one CLI command; returns the exit code. */
export async function main(
  argv: readonly string[],
  out: (line: string) => void = console.log,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<number> {
  // The real run reads `<project root>/.env` once; a caller passing its own env keeps it untouched.
  if (env === process.env && !envFileLoaded) {
    envFileLoaded = true;
    const file = join(projectRoot(), ".env");
    const keys = loadEnvFile(file);
    if (keys.length > 0) out(`Loaded ${keys.length} key(s) from ${file}`);
  }
  defaultTelemetryOff();
  const { command, flags } = parseArgs(argv);
  const paths: NightPaths = {
    stateDir: resolve(stringFlag(flags, "state") ?? "state"),
    runsDir: resolve(stringFlag(flags, "runs") ?? "runs"),
  };
  const casesDir = stringFlag(flags, "cases");

  if (command === "investigate" || command === "run") {
    const caseId = requireCase(flags);
    const mode: WorkflowMode = command === "run" ? "full" : "investigate";
    const file = loadCaseFile(caseId, casesDir ? resolve(casesDir) : undefined);
    const result = await new Night(paths).start({ caseId, ...file, mode, night: today() });
    printResult(result, paths, out);
    return result.status === "succeeded" ? 0 : 1;
  }
  if (command === "resume") {
    const result = await new Night(paths).resume(stringFlag(flags, "run"));
    out(`resumed_from: ${result.resumedFrom}`);
    out(recoveryTable(result));
    printResult(result, paths, out);
    return result.experiments.repeated > 0 || result.status !== "succeeded" ? 1 : 0;
  }
  if (command === "plug-test") {
    const caseId = stringFlag(flags, "case") ?? "mdutils";
    const killAfter = Number(stringFlag(flags, "after") ?? PLUG_TEST_KILL_AFTER);
    if (!Number.isInteger(killAfter) || killAfter < 1) throw new Error("--after must be a positive integer");
    // A fresh state directory, so the kill lands among experiments that really run.
    const plug: NightPaths = { stateDir: join(paths.stateDir, "plug-test"), runsDir: paths.runsDir };
    if (!flags.keep) rmSync(plug.stateDir, { recursive: true, force: true });
    const args = ["investigate", "--case", caseId, "--state", plug.stateDir, "--runs", plug.runsDir];
    if (casesDir) args.push("--cases", resolve(casesDir));
    out(`Plug test: investigating ${caseId}; the worker is killed after ${killAfter} recorded experiments.`);
    const { exitCode } = await runPlugTest({
      stateDir: plug.stateDir,
      killAfter,
      spawnWorker: () => spawn(process.execPath, [fileURLToPath(import.meta.url), ...args], { stdio: "inherit", detached: true }),
      resume: () => new Night(plug).resume(),
      out,
    });
    return exitCode;
  }
  if (command === "night") {
    const window = openWindow(paths.stateDir, Number(stringFlag(flags, "hours") ?? 6.5));
    const hours = (window.deadline - window.startedAt) / 3_600_000;
    const benchmarkDir = resolve(stringFlag(flags, "benchmark") ?? join(projectRoot(), "benchmark"));
    const queue = WorkQueue.load(benchmarkDir, join(paths.stateDir, "queue", `${window.night}.jsonl`));
    const release = claimNight(paths.stateDir, window.night);
    // SIGTERM (the early edition) stops the night cleanly: the experiments in progress finish and
    // are checkpointed, no new one starts, and the Gazette is written as at the deadline.
    const stop = new NightStop();
    const unhook = stopOnSigterm(stop, out);
    try {
      out(
        `Night ${window.night}: window until ${new Date(window.deadline).toISOString()} (${hours} h)${window.resumed ? ", resumed after a restart" : ""}`,
      );
      const result = await runNightly({
        night: window.night,
        ...paths,
        queue,
        runner: new Night(paths, { stop }),
        deadline: window.deadline,
        stop,
        queued: queueSize(benchmarkDir),
      });
      for (const done of result.finished) {
        out(`  ${done.caseId}: ${done.verdict ?? done.status}${done.error ? ` (${done.error})` : ""}`);
      }
      out(
        `Stopped: ${result.stopReason}. Started ${result.started.length}, resumed ${result.resumed.length}, finished ${result.finished.length}.`,
      );
      try {
        const { markdown, html } = await writeGazetteFiles(paths, window.night);
        out(`Gazette: ${markdown}; front page: ${html} (post it with npm run gazette)`);
      } catch (error) {
        out(`Gazette: not written (${(error as Error).message})`);
      }
      return 0;
    } finally {
      unhook();
      release();
    }
  }
  if (command === "gazette") {
    const night = stringFlag(flags, "night") ?? latestNight(paths.runsDir);
    if (!night) throw new Error(`no night to report: ${paths.runsDir} has no runs log`);
    return publishGazette(paths, night, { env, out, repost: flags.repost === true });
  }
  if (command === "score") {
    const night = stringFlag(flags, "night") ?? latestNight(paths.runsDir);
    if (!night) throw new Error(`no night to score: ${paths.runsDir} has no runs log`);
    const benchmarkDir = resolve(stringFlag(flags, "benchmark") ?? join(projectRoot(), "benchmark"));
    const { score, markdown } = await scoreNight(paths, night, join(benchmarkDir, "ground-truth"));
    out(scoreTable(score));
    out(`Score: ${markdown}`);
    if (readSavedGazette(paths.runsDir, night)) {
      const gazette = await writeGazetteFiles(paths, night);
      out(`Gazette: ${gazette.markdown}; front page: ${gazette.html} (score line added; post it with npm run gazette -- --repost)`);
    }
    return 0;
  }
  if (command === "bots") {
    const benchmarkDir = resolve(stringFlag(flags, "benchmark") ?? join(projectRoot(), "benchmark"));
    const stop = await startBots(paths, { env, out, benchmarkDir });
    out("Answering the Gazette's buttons and /goodnight, /wakeup, /nightshift; Ctrl-C stops.");
    await new Promise<void>((done) => {
      process.once("SIGINT", done);
      process.once("SIGTERM", done);
    });
    await stop();
    return 0;
  }
  if (command === "evidence") {
    const caseId = requireCase(flags);
    const file = caseRecordPath(paths.stateDir, caseId);
    if (!existsSync(file)) throw new Error(`no case record for ${caseId} at ${file}`);
    out(formatEvidence(JSON.parse(readFileSync(file, "utf8")) as CaseRecord));
    return 0;
  }
  out(HELP);
  return command === "help" ? 0 : 1;
}

/** `line`, prefixed with the time when `MAFIA_LOG_TIMESTAMPS=1` (a night the bot started logs to night.log). */
export function logLine(line: string, env: Readonly<Record<string, string | undefined>> = process.env, now = new Date()): string {
  return env.MAFIA_LOG_TIMESTAMPS === "1" ? `${now.toISOString()} ${line}` : line;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2), (line) => console.log(logLine(line))).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(logLine(String(error instanceof Error ? error.message : error)));
      process.exit(1);
    },
  );
}
