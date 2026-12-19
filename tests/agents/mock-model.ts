import type { ModelProvider, ModelRequest, ModelResponse } from "@future-agi/omega-core";

export type MockAgent = "scout" | "detective";

/** What the mock model answers to one request, by the agent whose system prompt it carries. */
export type MockReply = (agent: MockAgent, request: ModelRequest) => Partial<ModelResponse>;

export const MOCK_MODEL_ID = "anthropic:claude-sonnet-4-6";
/** Usage every mock reply reports. */
export const MOCK_USAGE = { inputTokens: 1000, outputTokens: 100 };

function agentOf(request: ModelRequest): MockAgent {
  const system = JSON.stringify(request.messages.filter((message) => message.role === "system"));
  return system.includes("You are the Scout") ? "scout" : "detective";
}

/**
 * A priced, budget-capable fake Claude provider: no network, every request recorded.
 * `estimateInputTokens` sets what the hard spend budget believes a request costs.
 */
export function mockModel(reply: MockReply, options: { estimateInputTokens?: number } = {}) {
  const requests: { agent: MockAgent; request: ModelRequest; text: string }[] = [];
  const provider: ModelProvider = {
    id: MOCK_MODEL_ID,
    supports: ["text"],
    billing: "paid",
    honorsMaxOutputTokens: true,
    hardBudget: { estimateInputTokens: () => options.estimateInputTokens ?? 2000 },
    async generate(request: ModelRequest): Promise<ModelResponse> {
      const agent = agentOf(request);
      requests.push({ agent, request, text: JSON.stringify(request.messages) });
      return { content: "", usage: MOCK_USAGE, ...reply(agent, request) };
    },
  };
  return { provider, requests };
}
