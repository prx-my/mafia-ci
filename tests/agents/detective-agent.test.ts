import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OmegaSpendBudgetExceededError, priceTokensUsd } from "@future-agi/omega-core";
import { describe, expect, it } from "vitest";
import { classifyLeak } from "../../src/agents/detective-agent.js";
import { AgentModelError, MODEL_PROVIDER_ID, RUN_SPEND_BUDGET, resolveProvider } from "../../src/agents/crew.js";
import { MOCK_MODEL_ID, MOCK_USAGE, mockModel } from "./mock-model.js";

const FIXTURE = join(import.meta.dirname, "..", "fixtures", "leaks", "cwd");
const culpritSource = readFileSync(join(FIXTURE, "culprit.py"), "utf8");
const victimError = readFileSync(join(FIXTURE, "victim-error.txt"), "utf8");
const ONE_CALL_USD = priceTokensUsd(MOCK_USAGE.inputTokens, MOCK_USAGE.outputTokens, MOCK_MODEL_ID) ?? NaN;

/** Answers "cwd" only when the culprit's chdir and the victim's error both reached the model. */
const leakReader = () =>
  mockModel((_agent, request) => {
    const text = JSON.stringify(request.messages);
    const sawBoth = text.includes("os.chdir(tmp.name)") && text.includes("FileNotFoundError");
    return {
      content: JSON.stringify(
        sawBoth
          ? { leak: "cwd", explanation: "chdir into a temporary directory that is deleted" }
          : { leak: "other", explanation: "no evidence" },
      ),
    };
  });

describe("classifyLeak", () => {
  it("classifies the cwd fixture as a cwd leak with a mocked model", async () => {
    const { provider, requests } = leakReader();

    const result = await classifyLeak(culpritSource, victimError, { provider });

    expect(result.leak).toBe("cwd");
    expect(result.explanation).toContain("chdir");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.agent).toBe("detective");
  });

  it("records the priced cost of the classification run", async () => {
    const { provider } = leakReader();

    const result = await classifyLeak(culpritSource, victimError, { provider });

    expect(ONE_CALL_USD).toBeGreaterThan(0);
    expect(result.costUsd).toBeCloseTo(ONE_CALL_USD, 10);
  });

  it("records skipped: no key without calling a model when ANTHROPIC_API_KEY is unset", async () => {
    const result = await classifyLeak(culpritSource, victimError, { env: {} });

    expect(result.leak).toBe("skipped: no key");
    expect(result.costUsd).toBe(0);
  });

  it("treats a blank ANTHROPIC_API_KEY as no key", async () => {
    const result = await classifyLeak(culpritSource, victimError, { env: { ANTHROPIC_API_KEY: "  " } });

    expect(result.leak).toBe("skipped: no key");
  });

  it("builds the priced Claude provider when ANTHROPIC_API_KEY is set (no call is made)", () => {
    const provider = resolveProvider({ env: { ANTHROPIC_API_KEY: "sk-ant-test" } });

    expect(provider?.id).toBe(MODEL_PROVIDER_ID);
    expect(priceTokensUsd(1, 1, MODEL_PROVIDER_ID)).toBeGreaterThan(0);
  });

  it("caps each run at $1.50 in block mode", () => {
    expect(RUN_SPEND_BUDGET).toEqual({ maxRunUsd: 1.5, mode: "block", reserveOutputTokens: 8192 });
  });

  it("refuses a call over the per-run cap before it reaches the model", async () => {
    // 1M input tokens of Sonnet cost more than the $1.50 run cap.
    const { provider, requests } = mockModel(() => ({ content: "{}" }), { estimateInputTokens: 1_000_000 });

    const error = await classifyLeak(culpritSource, victimError, { provider }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AgentModelError);
    expect((error as AgentModelError).cause).toBeInstanceOf(OmegaSpendBudgetExceededError);
    expect((error as AgentModelError).costUsd).toBe(0);
    expect(requests).toHaveLength(0);
  });

  it("keeps the cost already spent when the model never gives a valid answer", async () => {
    const { provider, requests } = mockModel(() => ({ content: JSON.stringify({ leak: "weather", explanation: "x" }) }));

    const error = await classifyLeak(culpritSource, victimError, { provider }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AgentModelError);
    expect((error as AgentModelError).costUsd).toBeCloseTo(ONE_CALL_USD * requests.length, 10);
    expect(requests.length).toBeGreaterThan(0);
  });
});
