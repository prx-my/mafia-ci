import { priceTokensUsd } from "@future-agi/omega-core";
import { describe, expect, it } from "vitest";
import { type CaseFacts, MAX_CASE_EXPERIMENTS, decideCase, ruleDecision } from "../../src/agents/detective-agent.js";
import { MOCK_MODEL_ID, MOCK_USAGE, mockModel } from "./mock-model.js";

const VICTIM = "tests/test_mdutils.py::TestMdUtils::test_new_header";
const CULPRIT = "tests/test_fileutils/test_fileutils.py::TestMarkdownFile::test_create_file";
const ONE_CALL_USD = priceTokensUsd(MOCK_USAGE.inputTokens, MOCK_USAGE.outputTokens, MOCK_MODEL_ID) ?? NaN;

function facts(overrides: Partial<CaseFacts> = {}): CaseFacts {
  return {
    caseId: "mdutils",
    victim: VICTIM,
    evidence: [
      { label: "alone", order: [VICTIM], result: "0/5 failed" },
      { label: "culprit→victim", order: [CULPRIT, VICTIM], result: "5/5 failed" },
    ],
    experiments: 10,
    ...overrides,
  };
}

const answer = (action: string, reason = "because") => mockModel(() => ({ content: JSON.stringify({ action, reason }) }));

describe("ruleDecision", () => {
  it("stops when the victim fails alone (not order-dependent), without looping", () => {
    const f = facts({ evidence: [{ label: "alone", order: [VICTIM], result: "2/5 failed" }] });
    expect(ruleDecision(f)?.action).toBe("inconclusive");
    expect(ruleDecision(f)?.reason).toContain("not order-dependent");
  });

  it("stops when the failing order does not reproduce N/N", () => {
    const f = facts({
      evidence: [
        { label: "alone", order: [VICTIM], result: "0/5 failed" },
        { label: "culprit→victim", order: [CULPRIT, VICTIM], result: "3/5 failed" },
      ],
    });
    expect(ruleDecision(f)?.reason).toContain("does not reproduce");
  });

  it("has a default per-case cap of 600 experiments", () => {
    expect(MAX_CASE_EXPERIMENTS).toBe(600);
    expect(ruleDecision(facts({ experiments: 599 }))).toBeUndefined();
  });

  it("stops at the per-case experiment cap", () => {
    expect(ruleDecision(facts({ experiments: MAX_CASE_EXPERIMENTS }))?.action).toBe("inconclusive");
  });

  it("has no objection to clean evidence", () => {
    expect(ruleDecision(facts())).toBeUndefined();
  });
});

describe("decideCase", () => {
  it("continues by default without a key and records the scout→detective chain", async () => {
    const result = await decideCase(facts(), { env: {} });

    expect(result).toMatchObject({
      decision: { action: "continue" },
      decidedBy: "skipped: no key",
      handoffChain: ["scout", "detective"],
      costUsd: 0,
    });
  });

  it("lets the Detective agent call the case inconclusive", async () => {
    const { provider, requests } = answer("inconclusive", "the culprit's leak depends on the clock");

    const result = await decideCase(facts(), { provider });

    expect(result.decision).toEqual({ action: "inconclusive", reason: "the culprit's leak depends on the clock" });
    expect(result.decidedBy).toBe("model");
    expect(result.handoffChain).toEqual(["scout", "detective"]);
    expect(result.costUsd).toBeCloseTo(ONE_CALL_USD, 10);
    expect(requests[0]?.agent).toBe("detective");
    expect(requests[0]?.text).toContain("5/5 failed");
  });

  it("follows the model when it continues on clean evidence", async () => {
    const { provider } = answer("continue");

    expect((await decideCase(facts(), { provider })).decision.action).toBe("continue");
  });

  it("applies a stop rule without paying for a model call", async () => {
    const { provider, requests } = answer("continue");

    const result = await decideCase(facts({ experiments: MAX_CASE_EXPERIMENTS + 1 }), { provider });

    expect(result.decision.action).toBe("inconclusive");
    expect(result.decidedBy).toBe("rule");
    expect(requests).toHaveLength(0);
  });
});
