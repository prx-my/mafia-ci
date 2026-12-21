import { agent, createOmega, type JsonObject } from "@future-agi/omega-core";
import { describe, expect, it } from "vitest";
import { MODEL_PROVIDER_ID, RUN_SPEND_BUDGET, resolveProvider } from "../../src/agents/crew.js";

describe("Claude's output cap", () => {
  it("asks for 8,192 output tokens, not Omega's 1,024 fallback", async () => {
    const sent: unknown[] = [];
    const recordingFetch: typeof fetch = async (_url, init) => {
      sent.push((JSON.parse(String(init?.body)) as { max_tokens?: unknown }).max_tokens);
      throw new Error("offline test: no network");
    };
    const provider = resolveProvider({ env: { ANTHROPIC_API_KEY: "test-key" }, fetch: recordingFetch });
    if (!provider) throw new Error("expected a provider");
    expect(provider.id).toBe(MODEL_PROVIDER_ID);

    const app = createOmega({
      providers: [provider],
      agents: [agent({ id: "writer", name: "Writer", instructions: "Answer in JSON.", model: MODEL_PROVIDER_ID, tools: [] })],
      askAgents: false,
      spendBudget: RUN_SPEND_BUDGET,
    });
    const output: JsonObject = {
      type: "object",
      properties: { ok: { type: "boolean" } },
      required: ["ok"],
      additionalProperties: false,
    };

    await expect(app.runJson("writer", "Say ok.", { output, maxHandoffs: 0 })).rejects.toThrow();

    expect(sent.length).toBeGreaterThan(0);
    expect(sent[0]).toBe(8192);
  });
});
