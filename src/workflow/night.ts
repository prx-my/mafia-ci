import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  AgentWorkflowRunner,
  FileWorkflowRunStore,
  OmegaRuntime,
  ToolRegistry,
  defineWorkflow,
  tool,
  toolStep,
  workflowRunCheckpoint,
  type AgentWorkflow,
  type AgentWorkflowCheckpoint,
  type AgentWorkflowRunInput,
  type AgentWorkflowRunOutput,
  type JsonObject,
  type WorkflowRunRecord,
} from "@future-agi/omega-core";
import { withTraceSink } from "@future-agi/omega-sdk";
import type { ModelDeps } from "../agents/crew.js";
import { MDUTILS_TARGET, checkTarget, type GhRun, type GitRun, type PrTarget } from "../judge/github.js";
import type { SonarDeps } from "../judge/sonar.js";
import { listTests, prepareRepo, runOrder, workRoot, workdirName } from "../sandbox/runner.js";
import { CaseMemory } from "../store/case-memory.js";
import { EffectJournal } from "../store/effects.js";
import { ExperimentStore } from "../store/experiments.js";
import { readRecords } from "../store/records.js";
import { repairReady, tirionSignedIn } from "../tirion/auth.js";
import type { TirionExec } from "../tirion/worker.js";
import { NightBudget } from "./budget.js";
import { NightStopped, type NightStop } from "./stop.js";
import {
  INVESTIGATE_STEP_IDS,
  STEP_FUNCTIONS,
  STEP_IDS,
  STEP_TIMEOUT_MS,
  appendRunsLog,
  gitWorktrees,
  type CaseSpec,
  type CaseState,
  type SandboxDeps,
  type StepContext,
  type StepId,
  type WorkflowMode,
  type WorktreeDeps,
} from "./steps.js";
import { fileTraceSink, tracePath } from "./trace.js";

export type { CaseRecord, CaseSpec, CaseState, WorkflowMode } from "./steps.js";

const execFileAsync = promisify(execFile);

/** `fn`'s first result, reused by every later call. */
function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let result: Promise<T> | undefined;
  return () => (result ??= fn());
}

/** Workflow ids by mode; stored runs are found by them. */
export const WORKFLOW_IDS: Readonly<Record<WorkflowMode, string>> = { investigate: "mafia-investigate", full: "mafia-case" };
/** A running run with no checkpoint or heartbeat for this long is stale (as is one whose pid is dead). */
export const STALE_AFTER_MS = 60_000;
const HEARTBEAT_MS = 10_000;

export interface NightPaths {
  /** Holds runs.json (Omega's workflow run store), experiments, effects, spend and case records. */
  stateDir: string;
  /** Holds `<night>.jsonl`, the timestamped runs log. */
  runsDir: string;
}

export interface NightDeps {
  /** Docker runner (default: Task 3's real one). */
  sandbox?: SandboxDeps;
  model?: ModelDeps;
  worktrees?: WorktreeDeps;
  tirionExec?: TirionExec;
  /** The provider Tirion can send with, or undefined (default: `tirion auth status --json`). */
  tirionSignedIn?: () => Promise<string | undefined>;
  /** Environment for `MAFIA_REPAIR` (default: `process.env`). */
  env?: Readonly<Record<string, string | undefined>>;
  gh?: GhRun;
  git?: GitRun;
  sonar?: SonarDeps;
  targets?: Readonly<Record<string, PrTarget>>;
  /** Removes containers a killed worker left running for this workdir (default: `docker rm -f` by label). */
  removeContainers?: (workdir: string) => Promise<void>;
  /** The night's clean stop (SIGTERM): a case run halts before its next experiment or step. */
  stop?: NightStop;
}

/** What the live process writes for its run: its pid and its last checkpoint or heartbeat. */
export interface Liveness {
  pid: number;
  heartbeatAt: string;
}

export interface OpenRun {
  id: string;
  workflowId: string;
  caseId: string;
  /** The night (YYYY-MM-DD) the run belongs to. */
  night: string;
  status: string;
  startedAt: string;
  live: boolean;
}

/**
 * Run statuses that ended the run: a succeeded, failed or refused run is closed (a failed one is
 * resumed only by its id). `waiting` is a run in flight, or one a crash cut off.
 */
const CLOSED_STATUSES: ReadonlySet<string> = new Set(["succeeded", "failed", "refused"]);

export interface CaseRunResult {
  runId: string;
  status: string;
  /** The steps this execution ran (a resume does not list the ones finished before). */
  steps: string[];
  state: CaseState;
  resumedFrom?: string;
  experiments: {
    /** Recorded before this execution started (for a resume: before the kill). */
    completedAtStart: number;
    completed: number;
    repeated: number;
    /** Started but never recorded before this execution: cut off by the crash, so run again. */
    interrupted: number;
  };
  effects: { tirionReused: number; duplicatePatches: number; duplicatePrs: number };
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Our stale-run check: no liveness record, a dead pid, or 60 s without a checkpoint or heartbeat. */
export function isStale(live: Liveness | undefined, now: number, alive: (pid: number) => boolean = isProcessAlive): boolean {
  if (!live) return true;
  if (!alive(live.pid)) return true;
  return now - Date.parse(live.heartbeatAt) > STALE_AFTER_MS;
}

/** The lines of `runs/<night>.jsonl`. */
export function readRunsLog(runsDir: string, night: string): Record<string, unknown>[] {
  return readRecords(join(runsDir, `${night}.jsonl`)) as Record<string, unknown>[];
}

const toolName = (id: StepId) => `mafia_${id}`;
const stepsOf = (mode: WorkflowMode) => (mode === "full" ? STEP_IDS : INVESTIGATE_STEP_IDS);

/**
 * The case workflow: one tool step per step id, in order, each taking the previous step's case
 * state and bounded by its `timeoutMs`. `investigate` mode stops after the investigation.
 */
export function buildWorkflow(mode: WorkflowMode): AgentWorkflow {
  const ids = stepsOf(mode);
  return defineWorkflow({
    id: WORKFLOW_IDS[mode],
    name: mode === "full" ? "Mafia CI case" : "Mafia CI investigation",
    version: "1",
    steps: ids.map((id, i) =>
      toolStep(id, toolName(id), {
        inputFrom: i === 0 ? "input" : `nodes.${ids[i - 1]}.content`,
        config: { timeoutMs: STEP_TIMEOUT_MS[id] },
      }),
    ),
  }).workflow;
}

const toJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The case state of a workflow input. */
function caseOf(input: AgentWorkflowRunInput): CaseState {
  return (input.input as unknown as { case: CaseState }).case;
}

/** The last case state a step returned in `output`, else `fallback`. */
function lastState(output: AgentWorkflowRunOutput, fallback: CaseState): CaseState {
  for (const step of [...output.steps].reverse()) {
    const content = (step.output as { content?: { case?: CaseState } } | undefined)?.content;
    if (step.status === "succeeded" && content?.case) return content.case;
  }
  return fallback;
}

/** Removes the containers labelled with `workdir` (none left, or no Docker, is fine). */
export async function dockerRemoveContainers(workdir: string): Promise<void> {
  try {
    const { stdout } = await execFileAsync("docker", ["ps", "-q", "--filter", `label=mafia-ci.workdir=${workdir}`]);
    const ids = stdout.split("\n").map((id) => id.trim()).filter(Boolean);
    if (ids.length) await execFileAsync("docker", ["rm", "-f", ...ids]);
  } catch {
    // no docker, or nothing left
  }
}

/**
 * One night's durable case runs on Omega's workflow-native checkpointing: `AgentWorkflowRunner`
 * with `onCheckpoint` appending each superstep's checkpoint to `FileWorkflowRunStore(state/runs.json)`.
 * A restart resumes from `workflowRunCheckpoint(record, "latest")` under a new run id, with
 * `metadata.resumedFromRunId` and a `resumed_from` line in `runs/<night>.jsonl`. Experiments and
 * external effects are keyed records, so a re-run step serves what was recorded.
 */
export class Night {
  readonly store: ExperimentStore;
  readonly journal: EffectJournal;
  readonly runs: FileWorkflowRunStore;
  /** Solved cases of earlier nights (`state/case-memory/`): hints for discovery and ddmin. */
  readonly caseMemory: CaseMemory;
  private readonly sandbox: SandboxDeps;
  private readonly removeContainers: (workdir: string) => Promise<void>;
  /** Each target repo's existence check, once per Night (every case of the night shares it). */
  private readonly targetChecks = new Map<string, Promise<string | undefined>>();

  constructor(
    readonly paths: NightPaths,
    private readonly deps: NightDeps = {},
  ) {
    this.store = new ExperimentStore(join(paths.stateDir, "experiments.jsonl"));
    this.journal = new EffectJournal(join(paths.stateDir, "effects.jsonl"));
    this.runs = new FileWorkflowRunStore(join(paths.stateDir, "runs.json"));
    this.caseMemory = new CaseMemory(paths.stateDir);
    this.sandbox = deps.sandbox ?? { prepareRepo, listTests, runOrder };
    // A fake sandbox starts no containers.
    this.removeContainers = deps.removeContainers ?? (deps.sandbox ? async () => {} : dockerRemoveContainers);
  }

  /** Starts a new run of the case. */
  async start(spec: CaseSpec): Promise<CaseRunResult> {
    const state: CaseState = { input: spec, decisions: [] };
    return this.execute(buildWorkflow(spec.mode), { input: toJson({ case: state }) as unknown as JsonObject });
  }

  /**
   * Continues `runId` (an open run, or a failed one that was not resumed yet), or else the latest
   * open run, from its latest checkpoint. Refuses a live run.
   */
  async resume(runId?: string): Promise<CaseRunResult> {
    const open = runId ? await this.resumableRuns() : await this.openRuns();
    const target = runId ? open.find((run) => run.id === runId) : open.at(-1);
    if (!target) throw new Error(runId ? `run ${runId} is not open` : "nothing to resume: every run finished");
    if (target.live) throw new Error(`run ${target.id} is still running; it is stale after ${STALE_AFTER_MS / 1000} s without a checkpoint`);
    const record = (await this.runs.get(target.id)) as WorkflowRunRecord;
    const checkpoint = workflowRunCheckpoint(record, "latest");
    const spec = caseOf(record.input).input;
    await this.removeContainers(join(workRoot(), workdirName(spec.repo, spec.commit, spec.python)));
    return this.execute(
      buildWorkflow(spec.mode),
      { input: record.input.input, metadata: { resumedFromRunId: record.id } },
      { runId: record.id, checkpoint },
    );
  }

  /**
   * Runs that are still running or were cut off (a crash, a kill) and not resumed yet, oldest
   * first, with whether their process is alive; only `night`'s when it is given. A run that ended,
   * succeeded or failed, is closed.
   */
  async openRuns(night?: string): Promise<OpenRun[]> {
    return (await this.resumableRuns(night)).filter((run) => !CLOSED_STATUSES.has(run.status));
  }

  /** Runs that did not succeed and were not resumed (open ones and failed ones), oldest first. */
  private async resumableRuns(night?: string): Promise<OpenRun[]> {
    const ours = new Set(Object.values(WORKFLOW_IDS));
    const records = (await this.runs.list()).filter((record) => ours.has(record.workflowId));
    const resumed = new Set(records.map((record) => record.metadata?.resumedFromRunId).filter((id) => typeof id === "string"));
    const now = Date.now();
    return records
      .filter((record) => record.status !== "succeeded" && !resumed.has(record.id))
      .map((record) => {
        const spec = caseOf(record.input).input;
        return {
          id: record.id,
          workflowId: record.workflowId,
          caseId: spec.caseId,
          night: spec.night,
          status: record.status,
          startedAt: record.startedAt,
          live: !isStale(this.liveness(record.id), now),
        };
      })
      .filter((run) => night === undefined || run.night === night);
  }

  private liveFile(runId: string): string {
    return join(this.paths.stateDir, "live", `${runId}.json`);
  }

  private liveness(runId: string): Liveness | undefined {
    try {
      return JSON.parse(readFileSync(this.liveFile(runId), "utf8")) as Liveness;
    } catch {
      return undefined;
    }
  }

  private beat(runId: string): void {
    mkdirSync(join(this.paths.stateDir, "live"), { recursive: true });
    const live: Liveness = { pid: process.pid, heartbeatAt: new Date().toISOString() };
    writeFileSync(this.liveFile(runId), JSON.stringify(live));
  }

  /** Why `target` cannot take PRs (it does not exist), asked of gh once per repo. */
  private checkTarget(target: PrTarget): Promise<string | undefined> {
    let check = this.targetChecks.get(target.repo);
    if (!check) {
      check = checkTarget(target, this.deps.gh);
      this.targetChecks.set(target.repo, check);
    }
    return check;
  }

  /** Started experiments with no recorded result. */
  private interrupted(): number {
    const keys = new Set(
      (readRecords(join(this.paths.stateDir, "inflight.jsonl")) as { key: string }[]).map((record) => record.key),
    );
    return [...keys].filter((key) => !this.store.get(key)).length;
  }

  /** Effect ids completed more than once, by kind (each would be a duplicate patch or PR). */
  private duplicateEffects(): { tirion: number; pr: number } {
    const kinds = new Map<string, string>();
    const completes = new Map<string, number>();
    for (const record of readRecords(join(this.paths.stateDir, "effects.jsonl")) as { id: string; event: string; kind?: string }[]) {
      if (record.event === "begin" && record.kind) kinds.set(record.id, record.kind);
      if (record.event === "complete") completes.set(record.id, (completes.get(record.id) ?? 0) + 1);
    }
    const count = (kind: string) => [...completes].filter(([id, n]) => n > 1 && kinds.get(id) === kind).length;
    return { tirion: count("tirion"), pr: count("pr") };
  }

  private async execute(
    workflow: AgentWorkflow,
    input: AgentWorkflowRunInput,
    from?: { runId: string; checkpoint: AgentWorkflowCheckpoint },
  ): Promise<CaseRunResult> {
    const initial = caseOf(input);
    const spec = initial.input;
    const completedAtStart = this.store.counters().completed;
    const interrupted = this.interrupted();
    const ctx: StepContext = {
      stateDir: this.paths.stateDir,
      runsDir: this.paths.runsDir,
      store: this.store,
      journal: this.journal,
      caseMemory: this.caseMemory,
      budget: new NightBudget(join(this.paths.stateDir, "spend.jsonl"), spec.night),
      sandbox: this.sandbox,
      model: this.deps.model ?? {},
      worktrees: this.deps.worktrees ?? gitWorktrees(),
      tirionExec: this.deps.tirionExec,
      tirionReady: once(() => repairReady(this.deps.env ?? process.env, this.deps.tirionSignedIn ?? (() => tirionSignedIn()))),
      gh: this.deps.gh,
      git: this.deps.git,
      sonar: this.deps.sonar,
      targets: this.deps.targets ?? { mdutils: MDUTILS_TARGET },
      checkTarget: (target) => this.checkTarget(target),
      ...(this.deps.stop ? { stop: this.deps.stop } : {}),
    };
    // Set once a step met the stop request: from then on nothing is checkpointed, so the latest
    // checkpoint is the last finished step and a resume runs the halted step again.
    let halted = false;
    const metadata: JsonObject = {
      caseId: spec.caseId,
      mode: spec.mode,
      night: spec.night,
      pid: process.pid,
      ...(from ? { resumedFromRunId: from.runId } : {}),
    };

    const tools = new ToolRegistry();
    for (const id of stepsOf(spec.mode)) {
      tools.register(
        tool({
          name: toolName(id),
          description: `Mafia CI step ${id}`,
          inputSchema: { type: "object", additionalProperties: true },
          execute: async (args: JsonObject) => {
            const state = (args as unknown as { case: CaseState }).case;
            try {
              // Before the first checkpoint there is nothing to resume from, so that step runs.
              if (!first) this.deps.stop?.check();
              return { case: toJson(await STEP_FUNCTIONS[id](state, ctx)) } as unknown as JsonObject;
            } catch (error) {
              if (error instanceof NightStopped) halted = true;
              throw error;
            }
          },
        }),
      );
    }

    let runId: string | undefined;
    let startedAt = new Date().toISOString();
    let first = true;
    let timer: NodeJS.Timeout | undefined;
    const runner = new AgentWorkflowRunner({
      runtime: new OmegaRuntime({ tools }),
      // Our steps are idempotent through the experiment store and effect journal, so a step
      // in flight at a crash simply runs again.
      journal: false,
      onEvent: (event) => {
        if (event.kind !== "workflow.started" || event.path?.length || runId) return;
        runId = event.workflowRunId;
        ctx.runId = runId;
        startedAt = event.timestamp;
        this.beat(runId);
        const id = runId;
        timer = setInterval(() => this.beat(id), HEARTBEAT_MS);
        timer.unref();
        appendRunsLog(this.paths.runsDir, spec.night, {
          event: from ? "resumed" : "started",
          runId,
          ...(from ? { resumed_from: from.runId, interrupted } : {}),
          caseId: spec.caseId,
          mode: spec.mode,
          workflowId: workflow.id,
          pid: process.pid,
        });
      },
      onCheckpoint: async (checkpoint, context) => {
        if (context.workflowRunId !== runId || halted) return;
        await this.runs.appendCheckpoint({
          workflow,
          input,
          runId,
          workflowId: context.workflowId,
          traceId: context.traceId,
          // In flight: not succeeded, so `workflowRunCheckpoint(record, "latest")` can resume it.
          status: "waiting",
          startedAt,
          endedAt: new Date().toISOString(),
          supersteps: checkpoint.superstep + 1,
          metadata,
          checkpoint,
          isFirst: first,
        });
        first = false;
        this.beat(runId);
      },
    });

    let output: AgentWorkflowRunOutput;
    try {
      // Every traced step and agent call of the case appends its span to runs/<night>/trace.jsonl.
      output = await withTraceSink(fileTraceSink(tracePath(this.paths.runsDir, spec.night)), () =>
        from ? runner.resume(workflow, input, { checkpoint: from.checkpoint, runId: from.runId }) : runner.run(workflow, input),
      );
    } finally {
      if (timer) clearInterval(timer);
    }
    if (halted && this.deps.stop) return this.halt(output, initial, spec, { completedAtStart, interrupted }, startedAt, from);
    await this.runs.save({ workflow, input, run: output, metadata });
    rmSync(this.liveFile(output.id), { force: true });

    const state = lastState(output, initial);
    const steps = output.steps
      .filter((step) => step.kind === "tool" && step.status === "succeeded" && step.startedAt >= startedAt)
      .map((step) => step.nodeId);
    const { completed, repeated } = this.store.counters();
    const duplicates = this.duplicateEffects();
    const attempts = state.repair?.status === "attempted" ? state.repair.attempts : [];
    appendRunsLog(this.paths.runsDir, spec.night, {
      event: "finished",
      runId: output.id,
      caseId: spec.caseId,
      status: output.status,
      verdict: state.verdict,
      experiments: completed,
      repeated,
      ...(output.status === "succeeded" ? {} : { error: output.steps.find((step) => step.status === "failed")?.error }),
    });
    return {
      runId: output.id,
      status: output.status,
      steps,
      state,
      ...(from ? { resumedFrom: from.runId } : {}),
      experiments: { completedAtStart, completed, repeated, interrupted },
      effects: {
        tirionReused: attempts.filter((attempt) => attempt.reused).length,
        duplicatePatches: duplicates.tirion,
        duplicatePrs: duplicates.pr,
      },
    };
  }

  /**
   * A run that met the stop request: waits for the experiments still running (so they are recorded),
   * leaves the run record at its last checkpoint (open, `waiting`, for a later resume), drops its
   * liveness and logs a `stopped` line, which tells the morning paper the run is not still going.
   */
  private async halt(
    output: AgentWorkflowRunOutput,
    initial: CaseState,
    spec: CaseSpec,
    counts: { completedAtStart: number; interrupted: number },
    startedAt: string,
    from?: { runId: string },
  ): Promise<CaseRunResult> {
    await this.deps.stop?.settled();
    rmSync(this.liveFile(output.id), { force: true });
    const { completed, repeated } = this.store.counters();
    appendRunsLog(this.paths.runsDir, spec.night, { event: "stopped", runId: output.id, caseId: spec.caseId, experiments: completed, repeated });
    return {
      runId: output.id,
      status: "stopped",
      steps: output.steps
        .filter((step) => step.kind === "tool" && step.status === "succeeded" && step.startedAt >= startedAt)
        .map((step) => step.nodeId),
      state: lastState(output, initial),
      ...(from ? { resumedFrom: from.runId } : {}),
      experiments: { ...counts, completed, repeated },
      effects: { tirionReused: 0, duplicatePatches: 0, duplicatePrs: 0 },
    };
  }
}
