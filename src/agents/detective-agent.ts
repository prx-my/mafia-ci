import type { JsonObject } from "@future-agi/omega-core";
import type { EvidenceRow } from "../detective/investigate.js";
import type { LeakClass } from "./doctor.js";
import {
  AgentModelError,
  DETECTIVE_ID,
  SCOUT_ID,
  SKIPPED_NO_KEY,
  type AgentDecision,
  type ModelDeps,
  type SkippedNoKey,
  clip,
  costMeter,
  createCrewApp,
  handoffChainOf,
  resolveProvider,
} from "./crew.js";

export const LEAK_CLASSES: readonly LeakClass[] = ["cwd", "env", "mock", "global", "time", "file", "other"];

/** A leak classification and what its model run cost (0 when skipped). */
export interface LeakClassification {
  leak: LeakClass | SkippedNoKey;
  explanation: string;
  /** Ledger-priced USD of this classification run, for the workflow's night total. */
  costUsd: number;
}

const LEAK_SCHEMA: JsonObject = {
  type: "object",
  properties: {
    leak: { type: "string", enum: [...LEAK_CLASSES] },
    explanation: { type: "string", minLength: 1, maxLength: 600 },
  },
  required: ["leak", "explanation"],
  additionalProperties: false,
};

/**
 * Classifies the state the culprit leaks (cwd, env, mock, global, time, file or other) with the
 * Detective agent and a JSON-schema answer, under the $1.50 per-run cap. Without
 * `ANTHROPIC_API_KEY` no model is called and the result is `"skipped: no key"`. A failed run
 * (including a budget refusal) throws `AgentModelError` carrying the cost already spent.
 */
export async function classifyLeak(
  culpritSource: string,
  victimError: string,
  deps: ModelDeps = {},
): Promise<LeakClassification> {
  const provider = resolveProvider(deps);
  if (!provider) {
    return { leak: SKIPPED_NO_KEY, explanation: "ANTHROPIC_API_KEY is not set; no model was called", costUsd: 0 };
  }
  const prompt = [
    "Classify the shared state the culprit test leaks into the victim test.",
    "leak: cwd (working directory), env (environment variables), mock (a patch left in place),",
    "global (module or class state, caches), time (frozen or changed clock), file (files left or removed),",
    "or other. explanation: one or two sentences naming the leaking line.",
    "",
    "Culprit source:",
    "```python",
    clip(culpritSource),
    "```",
    "",
    "Victim failure:",
    "```",
    clip(victimError),
    "```",
  ].join("\n");
  const meter = costMeter();
  try {
    const { value } = await createCrewApp(provider).runJson<{ leak: LeakClass; explanation: string }>(
      DETECTIVE_ID,
      prompt,
      { output: LEAK_SCHEMA, maxHandoffs: 0, onModelResponse: meter.onModelResponse },
    );
    return { leak: value.leak, explanation: value.explanation, costUsd: meter.usd };
  } catch (error) {
    throw new AgentModelError("classifyLeak", meter.usd, error);
  }
}

/** The facts of an open case the Detective decides on: the evidence so far and how many experiments it took. */
export interface CaseFacts {
  caseId: string;
  victim: string;
  evidence: EvidenceRow[];
  experiments: number;
  /** Culprits case memory recalls for this victim from an earlier night: tested first, never a verdict. */
  priorCulprits?: string[];
}

export interface DetectiveDecision {
  action: "continue" | "inconclusive";
  reason: string;
}

/** No case runs more experiments than this; past it the case is inconclusive. */
export const MAX_CASE_EXPERIMENTS = 600;

/** The chain of a case once the Scout has handed it to the Detective. */
const CASE_CHAIN = [SCOUT_ID, DETECTIVE_ID];

const DECISION_SCHEMA: JsonObject = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["continue", "inconclusive"] },
    reason: { type: "string", minLength: 1, maxLength: 600 },
  },
  required: ["action", "reason"],
  additionalProperties: false,
};

/** Parses an evidence result such as "2/5 failed" into its counts. */
function failures(row: EvidenceRow): { failed: number; runs: number } | undefined {
  const match = /^(\d+)\/(\d+) failed$/.exec(row.result);
  return match ? { failed: Number(match[1]), runs: Number(match[2]) } : undefined;
}

/**
 * The deterministic stop rules, which no model answer overrides: the victim fails alone
 * (not order-dependent, Review Focus 4), the failing order does not reproduce N/N, or the case
 * reached {@link MAX_CASE_EXPERIMENTS}. Undefined when none applies.
 */
export function ruleDecision(facts: CaseFacts): DetectiveDecision | undefined {
  if (facts.experiments >= MAX_CASE_EXPERIMENTS) {
    return { action: "inconclusive", reason: `reached the ${MAX_CASE_EXPERIMENTS}-experiment cap per case` };
  }
  const alone = facts.evidence.find((row) => row.label === "alone");
  const aloneCounts = alone && failures(alone);
  if (aloneCounts && aloneCounts.failed > 0) {
    return { action: "inconclusive", reason: `the victim fails alone (${alone.result}): not order-dependent` };
  }
  const repro = facts.evidence.find((row) => row.label === "culprit→victim");
  const reproCounts = repro && failures(repro);
  if (reproCounts && reproCounts.failed < reproCounts.runs) {
    return { action: "inconclusive", reason: `the failing order does not reproduce (${repro.result})` };
  }
  return undefined;
}

/**
 * The Detective decides whether to keep investigating an open case or call it inconclusive.
 * Stop rules apply first and cost nothing; then the Detective agent decides (continuing the
 * Scout's handoff, so the case's chain is scout → detective). Without a key the case continues.
 */
export async function decideCase(facts: CaseFacts, deps: ModelDeps = {}): Promise<AgentDecision<DetectiveDecision>> {
  const rule = ruleDecision(facts);
  if (rule) return { decision: rule, decidedBy: "rule", handoffChain: [...CASE_CHAIN], costUsd: 0 };
  const provider = resolveProvider(deps);
  if (!provider) {
    return {
      decision: { action: "continue", reason: "default: no stop rule applies" },
      decidedBy: SKIPPED_NO_KEY,
      handoffChain: [...CASE_CHAIN],
      costUsd: 0,
    };
  }
  const prompt = [
    `Case ${facts.caseId}: decide whether to keep investigating the victim or call the case inconclusive.`,
    "Continue only if the next experiment can still prove a culprit.",
    "",
    `Victim: ${facts.victim}`,
    `Experiments run: ${facts.experiments} of at most ${MAX_CASE_EXPERIMENTS}`,
    ...(facts.priorCulprits?.length
      ? [`Prior culprits (case memory, an earlier night; tested first tonight, not a verdict): ${facts.priorCulprits.join(", ")}`]
      : []),
    "Evidence (experiment | order | victim result):",
    ...facts.evidence.map((row) => `- ${row.label} | ${row.order.join(" → ")} | ${row.result}`),
  ].join("\n");
  const meter = costMeter();
  try {
    const { value, run } = await createCrewApp(provider).runJson<DetectiveDecision>(DETECTIVE_ID, clip(prompt, 40_000), {
      output: DECISION_SCHEMA,
      maxHandoffs: 0,
      handoffResume: { chain: [SCOUT_ID] },
      onModelResponse: meter.onModelResponse,
    });
    return {
      decision: { action: value.action, reason: value.reason },
      decidedBy: "model",
      handoffChain: handoffChainOf(run.metadata, DETECTIVE_ID),
      costUsd: meter.usd,
    };
  } catch (error) {
    throw new AgentModelError("decideCase", meter.usd, error);
  }
}
