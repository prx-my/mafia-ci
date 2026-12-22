import { priceTokensUsd } from "@future-agi/omega-core";
import { describe, expect, it } from "vitest";
import { MAX_DISCOVERY_ORDERS, type RepoFacts, rankSuspects, scout } from "../../src/agents/scout-agent.js";
import { MOCK_MODEL_ID, MOCK_USAGE, mockModel } from "./mock-model.js";

const VICTIM = "tests/test_mdutils.py::TestMdUtils::test_new_header";
const ONE_CALL_USD = priceTokensUsd(MOCK_USAGE.inputTokens, MOCK_USAGE.outputTokens, MOCK_MODEL_ID) ?? NaN;

function facts(overrides: Partial<RepoFacts> = {}): RepoFacts {
  return {
    repo: "didix21/mdutils",
    commit: "2ef859e",
    installed: true,
    testCount: 102,
    ordersRun: 0,
    suspects: [],
    ...overrides,
  };
}

const scoutSays = (decision: object) => mockModel(() => ({ content: JSON.stringify(decision) }));

describe("scout without a key", () => {
  it("skips a repo that will not install, without a model call", async () => {
    const { provider, requests } = scoutSays({ action: "shuffle", orders: 8, reason: "x" });

    const result = await scout(facts({ installed: false }), { provider });

    expect(result.decision).toEqual({ action: "skip", reason: "skipped: won't install" });
    expect(result.decidedBy).toBe("rule");
    expect(requests).toHaveLength(0);
  });

  it("runs S = 8 discovery orders by default", async () => {
    const result = await scout(facts(), { env: {} });

    expect(MAX_DISCOVERY_ORDERS).toBe(8);
    expect(result).toMatchObject({
      decision: { action: "shuffle", orders: 8 },
      decidedBy: "skipped: no key",
      handoffChain: ["scout"],
      costUsd: 0,
    });
  });

  it("hands suspects to the Detective by default", async () => {
    const result = await scout(facts({ ordersRun: 8, suspects: [VICTIM] }), { env: {} });

    expect(result.decision).toMatchObject({ action: "handoff", suspects: [VICTIM] });
    expect(result.handoffChain).toEqual(["scout", "detective"]);
    expect(result.detective?.action).toBe("continue");
  });

  it("moves on after S orders find no victims", async () => {
    const result = await scout(facts({ ordersRun: 8 }), { env: {} });

    expect(result.decision.action).toBe("skip");
  });
});

describe("scout with a mocked model", () => {
  it("caps the orders it asks for at S minus the orders already run", async () => {
    const { provider } = scoutSays({ action: "shuffle", orders: 8, reason: "big suite" });

    const result = await scout(facts({ ordersRun: 3 }), { provider });

    expect(result.decision).toEqual({ action: "shuffle", orders: 5, reason: "big suite" });
    expect(result.decidedBy).toBe("model");
    expect(result.costUsd).toBeCloseTo(ONE_CALL_USD, 10);
  });

  it("can decide to skip a repo", async () => {
    const { provider } = scoutSays({ action: "skip", orders: 0, reason: "suite takes an hour" });

    expect((await scout(facts(), { provider })).decision).toEqual({ action: "skip", reason: "suite takes an hour" });
  });

  it("hands off to the Detective and records Omega's handoffChain and both hops' cost", async () => {
    const { provider, requests } = mockModel((agent) =>
      agent === "scout"
        ? { handoff: { toAgentId: "detective", reason: "one suspected victim" } }
        : { content: JSON.stringify({ action: "inconclusive", orders: 0, reason: "fails alone" }) },
    );

    const result = await scout(facts({ ordersRun: 4, suspects: [VICTIM] }), { provider });

    expect(requests.map((r) => r.agent)).toEqual(["scout", "detective"]);
    expect(result.decision).toMatchObject({ action: "handoff", suspects: [VICTIM] });
    expect(result.handoffChain).toEqual(["scout", "detective"]);
    expect(result.detective).toEqual({ action: "continue", reason: "default: investigate the suspects" });
    expect(result.costUsd).toBeCloseTo(2 * ONE_CALL_USD, 10);
  });

  it("ranks a known victim whose fix passed the gate below new victims, and tells the model", async () => {
    const NEW_A = "tests/test_a.py::test_new";
    const NEW_B = "tests/test_z.py::test_new";
    const OPEN = "tests/test_m.py::test_open";
    const { provider, requests } = mockModel((agent) =>
      agent === "scout"
        ? { handoff: { toAgentId: "detective", reason: "suspects" } }
        : { content: JSON.stringify({ action: "continue", orders: 0, reason: "new victims first" }) },
    );

    const result = await scout(
      facts({
        ordersRun: 8 - 1,
        suspects: [NEW_A, VICTIM, OPEN, NEW_B],
        knownCases: [
          { victim: VICTIM, verdict: "repaired", gate: "OK", pr: "https://github.com/t/mdutils/pull/3" },
          { victim: OPEN, verdict: "proven", gate: "none" },
        ],
      }),
      { provider },
    );

    expect(result.decision).toMatchObject({ action: "handoff", suspects: [NEW_A, NEW_B, OPEN, VICTIM] });
    expect(result.detective).toEqual({ action: "continue", reason: "new victims first" });
    const scoutPrompt = requests.find((r) => r.agent === "scout")?.text ?? "";
    expect(scoutPrompt).toContain(`${VICTIM} | repaired | OK`);
    expect(scoutPrompt).toContain("(low priority)");
    expect(scoutPrompt).toContain("spend the night's budget on new victims first");
  });

  it("keeps the suspects' order when nothing is known", () => {
    expect(rankSuspects(["b", "a"], [])).toEqual(["b", "a"]);
    expect(rankSuspects(["b", "a"], [{ victim: "b", verdict: "repair-rejected:x", gate: "ERROR", pr: "u" }])).toEqual(["a", "b"]);
  });

  it("does not accept a handoff when there are no suspects", async () => {
    const { provider } = mockModel((agent) =>
      agent === "scout"
        ? { handoff: { toAgentId: "detective", reason: "hunch" } }
        : { content: JSON.stringify({ action: "continue", orders: 0, reason: "x" }) },
    );

    const result = await scout(facts({ ordersRun: 2 }), { provider });

    expect(result.decision).toEqual({ action: "shuffle", orders: 6, reason: expect.any(String) });
    expect(result.handoffChain).toEqual(["scout"]);
    expect(result.detective).toBeUndefined();
  });
});
