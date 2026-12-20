/**
 * The night's log of one case (page A2) and the night's knock-outs (page A1's "What went wrong"):
 * one line per step that ran, timed from the workflow run store (Omega's `FileWorkflowRunStore`,
 * `state/runs.json` and its `runs.json.checkpoints.jsonl`) and the runs log (`runs/<night>.jsonl`).
 * A line whose time cannot be read is left out; no time is ever estimated.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readRecords } from "../store/records.js";
import { INVESTIGATE_STEP_IDS, STEP_IDS } from "../workflow/steps.js";
import { shortReason, verdictCopy } from "./copy.js";
import type { GazetteCase } from "./gazette.js";

/** One step of a stored run, with its times. */
export interface StepTimes {
  nodeId: string;
  status: string;
  startedAt?: string;
  endedAt?: string;
}

/** A stored workflow run, reduced to what the night's log reads. */
export interface RunTimes {
  id: string;
  status?: string;
  startedAt?: string;
  endedAt?: string;
  steps: StepTimes[];
  /** Each checkpoint's time and the steps completed by then. */
  checkpoints: { createdAt?: string; completedNodeIds: string[] }[];
  /** The run's last heartbeat (`state/live/<id>.json`), when its file is still there. */
  heartbeatAt?: string;
}

export type LogKind = "scout" | "detective" | "doctor" | "judge" | "knocked-out" | "back";

/** One line of the night's log: when (ISO), whose step and the plain sentence. */
export interface LogLine {
  at: string;
  kind: LogKind;
  text: string;
}

/** The ISO time when it parses, else undefined. */
const readable = (value: unknown): string | undefined => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined);
const str = (value: unknown) => (typeof value === "string" ? value : undefined);
const latest = (times: readonly (string | undefined)[]) =>
  times.filter((t): t is string => Boolean(readable(t))).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1);

/** "03:12": the time of day on this machine's clock (its time zone), or undefined. */
export function clockTime(iso: string): string | undefined {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return undefined;
  const date = new Date(time);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** The time a step finished in `run`: its recorded end, else the first checkpoint that lists it as completed. */
function stepTime(run: RunTimes, id: string): string | undefined {
  const step = run.steps.find((s) => s.nodeId === id && s.status === "succeeded");
  if (!step) return undefined;
  return readable(step.endedAt) ?? readable(run.checkpoints.find((cp) => cp.completedNodeIds.includes(id))?.createdAt);
}

/** "the failing test still failed after the fix": a reason as a clause. */
function clause(text: string): string {
  const sentence = text.trim().replace(/\.$/, "");
  return sentence ? `${sentence.charAt(0).toLowerCase()}${sentence.slice(1)}` : "";
}

/** The sentence for a step that ran, from the case's facts; undefined when the facts say nothing. */
function stepSentence(c: GazetteCase, kind: LogKind): string | undefined {
  const proven = Boolean(c.victim) && c.culprits.length > 0;
  if (kind === "scout") return c.victim ? "The Scout found the failing test" : c.verdict === "no victims" ? "The Scout found no failing test" : undefined;
  if (kind === "detective") return proven ? "The Detective proved which test broke it" : "The Detective couldn’t prove which test broke it";
  if (kind === "doctor") {
    if (c.verdict.startsWith("repair-rejected")) {
      const reason = clause(shortReason(c.reasons[0], verdictCopy(c.verdict).explanation));
      return reason ? `The Doctor’s fix was rejected: ${reason}` : "The Doctor’s fix was rejected";
    }
    if (c.fix || c.attempts > 0) return "The Doctor wrote the fix";
    return undefined;
  }
  if (kind === "judge") {
    const total = c.checkList?.length || c.checks?.total;
    const passed = c.checkList?.length ? c.checkList.filter((ch) => ch.pass).length : c.checks?.passed;
    return total && passed !== undefined ? `The Judge ruled: ${passed} of ${total} passed` : undefined;
  }
  return undefined;
}

const ROLES: readonly (readonly [string, LogKind])[] = [
  ["discover", "scout"],
  ["investigate", "detective"],
  ["doctor", "doctor"],
  ["judge", "judge"],
];

/** The key of a case's experiments in `repeats`. */
export const repeatKey = (repo: string, commit: string) => `${repo}@${commit}`;

/**
 * The night's log of case `c`: its last run of the night (the last `started` line in the runs log and
 * the `resumed` lines after it), one line per step that ran, and for each resume the knock-out (the
 * interrupted run's last checkpoint or heartbeat) and the return (the resumed run's start and the
 * first step it ran). "No test was repeated" only when `repeats` shows 0 for the case's experiments.
 * Ordered by time.
 */
export function nightLog(
  c: GazetteCase,
  log: readonly Record<string, unknown>[],
  runs: readonly RunTimes[],
  repeats?: Readonly<Record<string, number>>,
): LogLine[] {
  const byId = new Map(runs.map((run) => [run.id, run]));
  const mine = log.filter((line) => line.caseId === c.caseId && (line.event === "started" || line.event === "resumed") && str(line.runId));
  const lastStart = mine.map((line) => line.event).lastIndexOf("started");
  const chain = lastStart >= 0 ? mine.slice(lastStart) : mine;
  const chainRuns = chain.map((line) => byId.get(line.runId as string)).filter((run): run is RunTimes => Boolean(run));
  const out: LogLine[] = [];

  for (const [id, kind] of ROLES) {
    const at = chainRuns.map((run) => stepTime(run, id)).find(Boolean);
    const text = at ? stepSentence(c, kind) : undefined;
    if (at && text) out.push({ at, kind, text });
  }

  for (const line of chain) {
    if (line.event !== "resumed") continue;
    const before = byId.get(str(line.resumed_from) ?? "");
    const knockedOut = before ? latest([...before.checkpoints.map((cp) => cp.createdAt), before.endedAt, before.heartbeatAt]) : undefined;
    if (knockedOut) out.push({ at: knockedOut, kind: "knocked-out", text: "The night shift was knocked out" });
    const run = byId.get(line.runId as string);
    const back = readable(line.at) ?? readable(run?.startedAt);
    if (!back) continue;
    const ids = line.mode === "investigate" ? INVESTIGATE_STEP_IDS : STEP_IDS;
    const startedAt = readable(run?.startedAt) ?? back;
    const first = (run?.steps ?? [])
      .filter((step) => readable(step.startedAt) && Date.parse(step.startedAt as string) >= Date.parse(startedAt) && (ids as readonly string[]).includes(step.nodeId))
      .sort((a, b) => Date.parse(a.startedAt as string) - Date.parse(b.startedAt as string))[0];
    const k = first ? (ids as readonly string[]).indexOf(first.nodeId) + 1 : 0;
    const repeated = repeats?.[repeatKey(c.repo, c.commit)];
    const text = `${k ? `Back on the case at step ${k} of ${ids.length}` : "Back on the case"}${repeated === 0 ? "; no test was repeated" : ""}`;
    out.push({ at: back, kind: "back", text });
  }
  return out.map((entry, i) => ({ entry, i })).sort((a, b) => Date.parse(a.entry.at) - Date.parse(b.entry.at) || a.i - b.i).map(({ entry }) => entry);
}

/** Repeated experiments (a key recorded more than once) by `repo@commit`, from `state/experiments.jsonl`. */
export function repeatsByCase(experimentsFile: string): Record<string, number> {
  const seen = new Set<string>();
  const repeats: Record<string, number> = {};
  for (const record of readRecords(experimentsFile) as { key?: unknown; spec?: { repo?: unknown; commit?: unknown } }[]) {
    const repo = str(record.spec?.repo);
    const commit = str(record.spec?.commit);
    const key = str(record.key);
    if (!repo || !commit || !key) continue;
    const at = repeatKey(repo, commit);
    repeats[at] ??= 0;
    if (seen.has(key)) repeats[at] += 1;
    else seen.add(key);
  }
  return repeats;
}

/** Reads the stored runs through Omega's public `FileWorkflowRunStore` (which decrypts the store), times only. */
const READ_RUNS = `
const { FileWorkflowRunStore } = await import("@future-agi/omega-core");
const records = await new FileWorkflowRunStore(process.argv.at(-1)).list();
const iso = (v) => (typeof v === "string" ? v : undefined);
process.stdout.write(JSON.stringify(records.map((r) => ({
  id: r.id, status: r.status, startedAt: iso(r.startedAt), endedAt: iso(r.endedAt),
  steps: (r.run?.steps ?? []).map((s) => ({ nodeId: s.nodeId, status: s.status, startedAt: iso(s.startedAt), endedAt: iso(s.endedAt) })),
  checkpoints: (r.run?.checkpoints ?? []).map((c) => ({ createdAt: iso(c.createdAt), completedNodeIds: Array.isArray(c.completedNodeIds) ? c.completedNodeIds : [] })),
}))));
`;

/** The project root (the folder with package.json), found upwards from this module. */
function projectRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, "package.json"))) {
    const parent = dirname(dir);
    if (parent === dir) return process.cwd();
    dir = parent;
  }
  return dir;
}

/**
 * The runs `ids` as the workflow run store keeps them, with their last heartbeats; empty when the
 * store is missing or can't be read (the night's log then leaves its lines out). The store's API is
 * asynchronous and the paper is written synchronously, so a short child process reads it.
 */
export function readRunTimes(stateDir: string, ids: ReadonlySet<string>): RunTimes[] {
  const file = join(stateDir, "runs.json");
  if (!ids.size || (!existsSync(file) && !existsSync(`${file}.checkpoints.jsonl`))) return [];
  let runs: RunTimes[];
  try {
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", READ_RUNS, file], {
      cwd: projectRoot(),
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      timeout: 60_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    runs = (JSON.parse(out) as RunTimes[]).filter((run) => ids.has(run.id));
  } catch {
    return [];
  }
  return runs.map((run) => {
    try {
      const live = JSON.parse(readFileSync(join(stateDir, "live", `${run.id}.json`), "utf8")) as { heartbeatAt?: unknown };
      const heartbeatAt = readable(live.heartbeatAt);
      return heartbeatAt ? { ...run, heartbeatAt } : run;
    } catch {
      return run;
    }
  });
}
