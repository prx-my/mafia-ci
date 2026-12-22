import type { JsonObject } from "@future-agi/omega-core";
import {
  AgentModelError,
  DETECTIVE_ID,
  SCOUT_ID,
  SKIPPED_NO_KEY,
  type AgentDecision,
  type ModelDeps,
  clip,
  costMeter,
  createCrewApp,
  handoffChainOf,
  resolveProvider,
} from "./crew.js";
import type { DetectiveDecision } from "./detective-agent.js";

/** Shuffled discovery orders per repo, at most (plan default S). */
export const MAX_DISCOVERY_ORDERS = 8;

/** What the Scout knows about one repo at one commit. */
export interface RepoFacts {
  repo: string;
  commit: string;
  /** Whether install triage succeeded. */
  installed: boolean;
  testCount: number;
  /** Shuffled full-suite orders already run for this repo and commit. */
  ordersRun: number;
  /** Tests whose outcome depended on the order so far (suspected victims). */
  suspects: string[];
  /** Victims solved on earlier nights (case memory), with their last verdict and gate. Facts, not verdicts. */
  knownCases?: KnownVictim[];
}

/** A victim case memory recalls: its last verdict, the gate its fix met (`none`: no gate) and its PR. */
export interface KnownVictim {
  victim: string;
  verdict: string;
  gate: string;
  pr?: string;
}

/** A known victim whose fix passed the gate, or whose PR is open, needs no night's budget. */
export function settled(known: KnownVictim): boolean {
  return known.gate === "OK" || (known.pr !== undefined && !known.verdict.startsWith("repair-rejected"));
}

/**
 * The suspects in the order the night should spend its budget on them: new victims first, then
 * known victims still open, then settled ones (fix passed the gate or PR open). Stable otherwise.
 */
export function rankSuspects(suspects: readonly string[], knownCases: readonly KnownVictim[] = []): string[] {
  const rank = (victim: string) => {
    const known = knownCases.find((k) => k.victim === victim);
    return known === undefined ? 0 : settled(known) ? 2 : 1;
  };
  return suspects.map((victim, i) => ({ victim, i, r: rank(victim) })).sort((a, b) => a.r - b.r || a.i - b.i).map((s) => s.victim);
}

export type ScoutDecision =
  | { action: "shuffle"; orders: number; reason: string }
  | { action: "skip"; reason: string }
  | { action: "handoff"; suspects: string[]; reason: string };

/** The Scout's decision; after a handoff, also the Detective's first decision on the case. */
export interface ScoutResult extends AgentDecision<ScoutDecision> {
  detective?: DetectiveDecision;
}

/** The answer of a routed scout run: the Scout's own (shuffle, skip) or, after a handoff, the Detective's. */
interface CrewAnswer {
  action: "shuffle" | "skip" | "continue" | "inconclusive";
  orders: number;
  reason: string;
}

const CREW_SCHEMA: JsonObject = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["shuffle", "skip", "continue", "inconclusive"] },
    orders: { type: "integer", minimum: 0, maximum: MAX_DISCOVERY_ORDERS },
    reason: { type: "string", minLength: 1, maxLength: 600 },
  },
  required: ["action", "orders", "reason"],
  additionalProperties: false,
};

const handoff = (suspects: string[], reason: string): ScoutDecision => ({ action: "handoff", suspects, reason });

/** The handoff of `facts`' suspects, new victims first. */
const handoffOf = (facts: RepoFacts, reason: string): ScoutDecision => handoff(rankSuspects(facts.suspects, facts.knownCases), reason);

/** Rules that need no model: an uninstallable or trivial repo is skipped, and S orders are the most. */
function ruleDecision(facts: RepoFacts): ScoutDecision | undefined {
  if (!facts.installed) return { action: "skip", reason: "skipped: won't install" };
  if (facts.testCount < 2) return { action: "skip", reason: "fewer than two tests: no order to shuffle" };
  if (facts.ordersRun >= MAX_DISCOVERY_ORDERS) {
    return facts.suspects.length
      ? handoffOf(facts, `${facts.suspects.length} suspected victim(s) after ${facts.ordersRun} orders`)
      : { action: "skip", reason: `no order-dependent victims in ${facts.ordersRun} orders` };
  }
  return undefined;
}

/** The deterministic default once no rule applies: hand off any suspects, else run the remaining orders. */
function defaultDecision(facts: RepoFacts): ScoutDecision {
  if (facts.suspects.length) return handoffOf(facts, `${facts.suspects.length} suspected victim(s)`);
  const orders = MAX_DISCOVERY_ORDERS - facts.ordersRun;
  return { action: "shuffle", orders, reason: `default: run the remaining ${orders} of ${MAX_DISCOVERY_ORDERS} orders` };
}

const DEFAULT_DETECTIVE: DetectiveDecision = { action: "continue", reason: "default: investigate the suspects" };

/** Records a decision taken without a model run. */
function unpaid(decision: ScoutDecision, decidedBy: ScoutResult["decidedBy"]): ScoutResult {
  const handedOff = decision.action === "handoff";
  return {
    decision,
    decidedBy,
    handoffChain: handedOff ? [SCOUT_ID, DETECTIVE_ID] : [SCOUT_ID],
    costUsd: 0,
    ...(handedOff ? { detective: DEFAULT_DETECTIVE } : {}),
  };
}

/**
 * The Scout decides how many more shuffled discovery orders to run for a repo (capped at
 * S = 8 in total), when to skip it, and when to hand its suspected victims to the Detective.
 * A handoff is routed by Omega in the same run, and the Detective's first decision and the
 * routed `handoffChain` are recorded. Without a key the deterministic defaults apply.
 */
export async function scout(facts: RepoFacts, deps: ModelDeps = {}): Promise<ScoutResult> {
  const rule = ruleDecision(facts);
  if (rule) return unpaid(rule, "rule");
  const provider = resolveProvider(deps);
  if (!provider) return unpaid(defaultDecision(facts), SKIPPED_NO_KEY);

  const remaining = MAX_DISCOVERY_ORDERS - facts.ordersRun;
  const prompt = [
    `Repository ${facts.repo} at ${facts.commit}: ${facts.testCount} tests installed.`,
    `Shuffled orders run: ${facts.ordersRun}; you may ask for at most ${remaining} more.`,
    facts.suspects.length
      ? `Suspected victims (outcome depended on the order):\n${facts.suspects.map((t) => `- ${t}`).join("\n")}`
      : "No suspected victims yet.",
    facts.knownCases?.length
      ? `Known cases from earlier nights (victim | last verdict | SonarQube gate | PR):\n${facts.knownCases
          .map((k) => `- ${k.victim} | ${k.verdict} | ${k.gate} | ${k.pr ?? "none"}${settled(k) ? " (low priority)" : ""}`)
          .join("\n")}`
      : "No known cases from earlier nights.",
    `If you hand off, no controlled experiment has run yet: running them (the victim alone, the failing order, the minimised set, the reverse order) is the Detective's next step. The Detective answers with action "continue", orders 0, and a reason that says what it will test first.`,
  ].join("\n");
  const meter = costMeter();
  let answer: CrewAnswer;
  let agentId: string;
  let chain: string[];
  try {
    const { value, run } = await createCrewApp(provider).runJson<CrewAnswer>(SCOUT_ID, clip(prompt, 40_000), {
      output: CREW_SCHEMA,
      maxHandoffs: 1,
      onModelResponse: meter.onModelResponse,
    });
    answer = value;
    agentId = run.agentId;
    chain = handoffChainOf(run.metadata, SCOUT_ID);
  } catch (error) {
    throw new AgentModelError("scout", meter.usd, error);
  }
  const paid = (decision: ScoutDecision, detective?: DetectiveDecision): ScoutResult => ({
    decision,
    decidedBy: "model",
    handoffChain: detective ? chain : [SCOUT_ID],
    costUsd: meter.usd,
    ...(detective ? { detective } : {}),
  });

  if (agentId === DETECTIVE_ID) {
    // A handoff with nothing to investigate is refused; the deterministic default stands.
    if (!facts.suspects.length) return paid(defaultDecision(facts));
    // No experiment has run yet, so any answer but "continue" rests on no evidence.
    const detective: DetectiveDecision =
      answer.action === "continue" ? { action: answer.action, reason: answer.reason } : DEFAULT_DETECTIVE;
    return paid(handoffOf(facts, "the Scout handed the suspects to the Detective"), detective);
  }
  if (answer.action === "skip") return paid({ action: "skip", reason: answer.reason });
  if (answer.action === "shuffle") {
    return paid({ action: "shuffle", orders: Math.min(Math.max(answer.orders, 1), remaining), reason: answer.reason });
  }
  return paid(defaultDecision(facts));
}
