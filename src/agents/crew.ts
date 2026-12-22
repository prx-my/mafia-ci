import {
  AnthropicMessagesProvider,
  agent,
  createOmega,
  type JsonValue,
  type ModelProvider,
  type ModelResponse,
  type OmegaApp,
  type OmegaSpendBudgetPolicy,
} from "@future-agi/omega-core";

/** The Claude model behind the Scout and the Detective. */
export const CLAUDE_MODEL = "claude-sonnet-5-5";
/** Its provider id, which is also its key in Omega's built-in price table. */
export const MODEL_PROVIDER_ID = `anthropic:${CLAUDE_MODEL}`;

/**
 * The per-run spend cap for every agent run: $1.50, refused before dispatch (block mode).
 * The shared $15 night cap is the workflow's job: it sums each run's recorded `costUsd`.
 */
export const RUN_SPEND_BUDGET: OmegaSpendBudgetPolicy = Object.freeze({
  maxRunUsd: 1.5,
  mode: "block",
  // Without it Omega caps every call at 1,024 output tokens, because its catalog has no limit for this model.
  reserveOutputTokens: 8192,
});

/** Recorded in place of a model decision when there is no Anthropic key. */
export const SKIPPED_NO_KEY = "skipped: no key";
export type SkippedNoKey = typeof SKIPPED_NO_KEY;

export const SCOUT_ID = "scout";
export const DETECTIVE_ID = "detective";

export interface ModelDeps {
  /** A model provider used instead of Claude (tests pass a mock); no key is needed then. */
  provider?: ModelProvider;
  /** Environment for the `ANTHROPIC_API_KEY` lookup (default: `process.env`). */
  env?: Readonly<Record<string, string | undefined>>;
  /** The `fetch` Claude's provider calls the API with (default: the global one); tests record requests with it. */
  fetch?: typeof fetch;
}

/** Who made a decision: the agent's model, a deterministic stop rule, or the default because there is no key. */
export type DecidedBy = "model" | "rule" | SkippedNoKey;

/** An agent decision as it is recorded on the case. */
export interface AgentDecision<T> {
  decision: T;
  decidedBy: DecidedBy;
  /** The agents that handled the case so far, in order (Omega's `handoffChain` when routed). */
  handoffChain: string[];
  /** Ledger-priced USD of the model run behind the decision (0 without one). */
  costUsd: number;
}

/** A model run that failed after spending `costUsd`, so the night's total stays honest. */
export class AgentModelError extends Error {
  readonly name = "AgentModelError";
  constructor(
    readonly step: string,
    readonly costUsd: number,
    cause: unknown,
  ) {
    super(`${step}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
}

/** The Anthropic beta that lets a request say what happens to thinking from a different conversation. */
export const THINKING_BINDING_BETA = "thinking-binding-controls-2026-08-01";

/** The `thinking` setting added to every Claude request: adaptive, dropping thinking bound to another prompt. */
export const THINKING_SETTING = Object.freeze({
  type: "adaptive",
  block_binding: Object.freeze({ prefix_mismatch_behavior: "drop_block" }),
});

/** Wraps `inner` so each JSON request body also carries `THINKING_SETTING`; everything else is sent as it is. */
function withThinkingSetting(inner: typeof fetch): typeof fetch {
  return async (input, init) => {
    if (typeof init?.body !== "string") return inner(input, init);
    const body = JSON.parse(init.body) as Record<string, unknown>;
    return inner(input, { ...init, body: JSON.stringify({ ...body, thinking: THINKING_SETTING }) });
  };
}

/** The injected provider, else Claude when `ANTHROPIC_API_KEY` is set, else undefined. */
export function resolveProvider(deps: ModelDeps = {}): ModelProvider | undefined {
  if (deps.provider) return deps.provider;
  const key = (deps.env ?? process.env).ANTHROPIC_API_KEY?.trim();
  if (!key) return undefined;
  return new AnthropicMessagesProvider({
    id: MODEL_PROVIDER_ID,
    model: CLAUDE_MODEL,
    authMode: "apiKey",
    token: () => key,
    maxTokens: 8192,
    // A handoff changes the instructions and tools, so the Scout's thinking is dropped on purpose
    // instead of failing the Detective's call with "bound to a different conversation".
    betas: [THINKING_BINDING_BETA],
    fetch: withThinkingSetting((input, init) => (deps.fetch ?? fetch)(input, init)),
  });
}

const SCOUT_INSTRUCTIONS = [
  "You are the Scout of Mafia CI. You look for order-dependent pytest victims in one repository.",
  "From the facts you get, decide one of:",
  '- run more shuffled full-suite orders: {"action":"shuffle","orders":<how many more>,"reason":...};',
  '- move on from the repository: {"action":"skip","orders":0,"reason":...};',
  `- when there are suspected victims worth an investigation, hand off to the agent "${DETECTIVE_ID}".`,
  "Every experiment must add information: never ask for more orders than the facts allow.",
  "Known cases are facts from earlier nights, not verdicts. A victim whose fix passed the SonarQube gate,",
  "or whose PR is open, is low priority: spend the night's budget on new victims first.",
].join("\n");

const DETECTIVE_INSTRUCTIONS = [
  "You are the Detective of Mafia CI. You prove which passing test (the culprit) leaks state into a",
  "victim test, from controlled experiments: the victim alone, the failing order, the minimised",
  "culprit set and the reverse order. Base every answer on the evidence given; when the evidence",
  "cannot prove an order dependency, say so rather than guessing.",
  "Prior culprits come from case memory of earlier nights: they are hints to test first, never a verdict.",
].join("\n");

/** One Omega app with the Scout (which may hand off to the Detective) and the Detective, under the run cap. */
export function createCrewApp(provider: ModelProvider): OmegaApp {
  return createOmega({
    providers: [provider],
    agents: [
      agent({
        id: SCOUT_ID,
        name: "Scout",
        instructions: SCOUT_INSTRUCTIONS,
        model: provider.id,
        tools: [],
        handoffs: [DETECTIVE_ID],
      }),
      agent({ id: DETECTIVE_ID, name: "Detective", instructions: DETECTIVE_INSTRUCTIONS, model: provider.id, tools: [] }),
    ],
    askAgents: false,
    spendBudget: RUN_SPEND_BUDGET,
  });
}

/** Sums the ledger-priced `costUsd` of every model response in a run, across handoff hops. */
export function costMeter() {
  let usd = 0;
  return {
    onModelResponse: (response: ModelResponse) => {
      usd += response.usage?.costUsd ?? 0;
    },
    get usd() {
      return usd;
    },
  };
}

/** The agents of a routed run, from `metadata.handoffChain`, or just `first` when nothing was routed. */
export function handoffChainOf(metadata: Readonly<Record<string, JsonValue>> | undefined, first: string): string[] {
  const chain = metadata?.handoffChain;
  if (!Array.isArray(chain)) return [first];
  const ids = chain.filter((id): id is string => typeof id === "string");
  return ids.length ? ids : [first];
}

/** Caps text sent to the model so a huge file cannot blow the run budget. */
export function clip(text: string, max = 20_000): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n… [${text.length - max} characters cut]`;
}
