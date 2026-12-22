import { agent, createOmega, type JsonObject } from "@future-agi/omega-core";
import { describe, expect, it } from "vitest";
import { MODEL_PROVIDER_ID, RUN_SPEND_BUDGET, resolveProvider } from "../../src/agents/crew.js";

interface SentRequest {
  beta: string;
  body: { max_tokens?: unknown; thinking?: unknown };
}

describe("Claude's request settings", () => {
  it("asks for 8,192 output tokens and drops thinking from a different conversation", async () => {
    const sent: SentRequest[] = [];
    const recordingFetch: typeof fetch = async (_url, init) => {
      sent.push({
        beta: new Headers(init?.headers).get("anthropic-beta") ?? "",
        body: JSON.parse(String(init?.body)) as SentRequest["body"],
      });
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
    expect(sent[0]?.body.max_tokens).toBe(8192);
    expect(sent[0]?.beta.split(",").map((name) => name.trim())).toContain("thinking-binding-controls-2026-08-01");
    expect(sent[0]?.body.thinking).toEqual({
      type: "adaptive",
      block_binding: { prefix_mismatch_behavior: "drop_block" },
    });
  });
});
