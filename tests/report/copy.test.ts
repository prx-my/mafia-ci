import { describe, expect, it } from "vitest";
import { MAX_REASON, offlineLead, orderSummary, shortReason, shortTestName, verdictCopy, verdictHeading } from "../../src/report/copy.js";
import type { GazetteCounts } from "../../src/report/gazette.js";
import {
  BEAM_REASON,
  BREATHE_REASON,
  MISSING_TARGET_REASON,
  PROXY_REASON,
  PYRO5_REASON,
  TYPEGUARD_REASON,
  longOrder,
  smokeFacts,
} from "./smoke-fixture.js";

describe("verdictCopy", () => {
  it.each([
    ["verified-locally:no-gate", "Verified locally · No gate", "The repair passed local checks. No quality gate verified it. Review the change by hand."],
    ["repair-rejected:fresh-orders", "Repair rejected", "A new test order exposed a failure."],
    ["repair-rejected:full-suite", "Repair rejected", "The full suite still had failures beyond the allowed baseline."],
    ["inconclusive:no-repro", "Inconclusive", "The evidence didn't establish a reliable cause. Review the recorded orders."],
    ["no victims", "No victim found", "No order-dependent failure surfaced in the orders tested."],
    ["skipped: fewer than two tests: no order to shuffle", "Skipped · Too few tests", "Changing the order takes at least two tests."],
    ["failed", "Run failed", "The run stopped before a verdict."],
    ["proven", "Culprit proven", "Running the identified tests first caused the victim to fail. No final repair decision was recorded."],
    ["repaired", "Repair passed the gate", "The repair passed verification and the quality gate. Check the pull request for review status."],
    ["repair-rejected:integrity", "Repair rejected", "The patch broke a repair rule."],
    ["repair-rejected:repro-before", "Repair rejected", "The original failure didn't repeat consistently before the patch."],
    ["repair-rejected:repro-after", "Repair rejected", "The failing sequence still had a failure after the patch."],
    ["repair-rejected:alone", "Repair rejected", "A test failed on its own after the patch."],
    ["repair-rejected:reverse", "Repair rejected", "A test failed when the victim ran first after the patch."],
    ["repair-rejected:gate", "Repair rejected", "SonarQube rejected the change."],
    ["repair-rejected:gate-none", "Repair rejected", "SonarQube returned no gate result for the pull request."],
    ["repair-rejected:tirion-failed", "Repair rejected", "The repair attempt ended without a usable patch."],
    ["repair-rejected:tirion-timeout", "Repair rejected", "The repair attempt ended without a usable patch."],
    ["repair-rejected:something-new", "Repair rejected", "The proposed change didn't pass review."],
    ["repair-rejected", "Repair rejected", "The proposed change didn't pass review."],
    ["inconclusive:not-OD", "Inconclusive", "The test sometimes failed on its own. Order alone can't explain it."],
    ["inconclusive:detective", "Inconclusive", "The investigation ended without a proven culprit."],
    ["inconclusive:other", "Inconclusive", "The investigation ended without a proven culprit."],
    ["brittle", "Fails on its own", "The test failed every time it ran alone. This falls outside the order investigation."],
    ["skipped: won't install", "Installation failed", "Setup stopped before testing. Check dependencies and the install log if available."],
    ["skipped: won't collect", "Collection failed", "The runner couldn't collect the tests. Check imports and test configuration."],
    ["skipped: no suspects", "Skipped · No suspects", "No candidate was passed to the investigator."],
    ["skipped: no key", "Investigation skipped", "No key."],
    ["skipped:", "Investigation skipped", "The investigation didn't run."],
    ["open", "Unfinished", "No verdict was recorded before this report was filed."],
    ["", "Verdict unavailable", "Review the available record."],
    ["mystery", "Verdict unavailable", "Review the available record."],
    ["toString", "Verdict unavailable", "Review the available record."],
  ])("%j → %s", (verdict, label, explanation) => {
    expect(verdictCopy(verdict)).toEqual({ label, explanation });
  });

  it("matches exact strings before prefixes", () => {
    expect(verdictCopy("inconclusive:not-OD").explanation).not.toBe(verdictCopy("inconclusive:x").explanation);
    expect(verdictCopy("repair-rejected:gate").explanation).not.toBe(verdictCopy("repair-rejected:gate-x").explanation);
  });

  it("is unavailable for a missing verdict and keeps the raw token in headings", () => {
    expect(verdictCopy(undefined).label).toBe("Verdict unavailable");
    expect(verdictHeading("verified-locally:no-gate")).toBe("Verified locally · No gate (verified-locally:no-gate)");
    expect(verdictHeading(undefined)).toBe("Verdict unavailable");
  });
});

const counts = (over: Partial<GazetteCounts> = {}): GazetteCounts => ({
  experiments: 10,
  cases: 4,
  proven: 0,
  repaired: 0,
  verifiedLocally: 0,
  rejected: 0,
  inconclusive: 0,
  brittle: 0,
  skippedInstalls: 0,
  unfinished: 0,
  crashRecoveries: 0,
  repeated: 0,
  costUsd: 0,
  ...over,
});

describe("offlineLead", () => {
  it("writes the smoke edition exactly", () => {
    const facts = smokeFacts();
    expect(offlineLead(facts.counts, facts.cases.map((c) => c.verdict))).toEqual({
      headline: "By dawn, 3 cases had a culprit.",
      intro:
        "The night shift ran 813 experiments across 13 cases. One repair passed locally without a quality gate. Two were rejected. Three runs ended without a verdict.",
    });
  });

  it.each([
    ["rule 1: no cases", counts({ cases: 0, experiments: 0 }), "A quiet desk at dawn."],
    ["rule 2: plural proof", counts({ proven: 2 }), "By dawn, 2 cases had a culprit."],
    ["rule 2: singular proof", counts({ proven: 1 }), "By dawn, 1 case had a culprit."],
    ["rule 3: all unfinished", counts({ unfinished: 4 }), "Dawn came before a verdict."],
    ["rule 3: all install skips", counts({ skippedInstalls: 4 }), "The night ended before the tests could tell their story."],
    ["rule 4: no proof", counts({ unfinished: 1 }), "Daybreak, and no culprit proven."],
    ["rule 4: unknown proof count", { cases: 4 }, "The night shift files its report."],
    ["rule 4: nothing known", undefined, "The night shift files its report."],
  ] as const)("%s", (_name, given, headline) => {
    expect(offlineLead(given).headline).toBe(headline);
  });

  it("rule 1 has its own intro", () => {
    expect(offlineLead(counts({ cases: 0 })).intro).toBe("No cases were recorded overnight.");
  });

  it.each([
    ["both, plural", { experiments: 813, cases: 13 }, "The night shift ran 813 experiments across 13 cases."],
    ["both, singular", { experiments: 1, cases: 1 }, "The night shift ran 1 experiment across 1 case."],
    ["each noun inflected alone", { experiments: 2, cases: 1 }, "The night shift ran 2 experiments across 1 case."],
    ["explicit zero experiments", { experiments: 0, cases: 2 }, "The night shift ran 0 experiments across 2 cases."],
    ["just cases", { cases: 5 }, "The night shift logged 5 cases."],
    ["just one case", { cases: 1 }, "The night shift logged 1 case."],
    ["just experiments", { experiments: 7 }, "The night shift ran 7 experiments."],
    ["neither", {}, "Here's what the night shift recorded."],
  ] as const)("rule 5: %s", (_name, given, intro) => {
    expect(offlineLead(given).intro).toBe(intro);
  });

  const outcomes = (over: Partial<GazetteCounts>) => offlineLead(counts(over)).intro.replace("The night shift ran 10 experiments across 4 cases.", "").trim();

  it.each([
    ["repaired, one", { repaired: 1 }, "One repair passed the quality gate."],
    ["repaired, many", { repaired: 2 }, "Two repairs passed the quality gate."],
    ["local, one", { verifiedLocally: 1 }, "One repair passed locally without a quality gate."],
    ["local, many", { verifiedLocally: 3 }, "Three repairs passed locally without a quality gate."],
    ["rejected, one", { rejected: 1 }, "One repair was rejected."],
    ["rejected, many", { rejected: 9 }, "Nine repairs were rejected."],
    ["rejected, ten in digits", { rejected: 10 }, "10 repairs were rejected."],
    ["local then one rejected", { verifiedLocally: 2, rejected: 1 }, "Two repairs passed locally without a quality gate. One was rejected."],
    ["local then many rejected", { verifiedLocally: 1, rejected: 4 }, "One repair passed locally without a quality gate. Four were rejected."],
    ["repaired then rejected is not shortened", { repaired: 1, rejected: 2 }, "One repair passed the quality gate. Two repairs were rejected."],
    ["unfinished, one", { unfinished: 1 }, "One run ended without a verdict."],
    ["unfinished, many", { unfinished: 2 }, "Two runs ended without a verdict."],
    ["install skips, one", { skippedInstalls: 1 }, "One installation failed."],
    ["install skips, many", { skippedInstalls: 3 }, "Three installations failed."],
    ["inconclusive, one", { inconclusive: 1 }, "One investigation was inconclusive."],
    ["inconclusive, many", { inconclusive: 2 }, "Two investigations were inconclusive."],
    ["zeros are omitted", {}, ""],
    [
      "at most three outcomes, in order",
      { repaired: 1, verifiedLocally: 1, rejected: 1, unfinished: 1, inconclusive: 1 },
      "One repair passed the quality gate. One repair passed locally without a quality gate. One was rejected.",
    ],
  ] as const)("rule 6: %s", (_name, over, text) => {
    expect(outcomes(over)).toBe(text);
  });

  it("says so when every case had no victim", () => {
    const lead = offlineLead(counts({ cases: 2 }), ["no victims", "no victims"]);
    expect(lead.headline).toBe("Daybreak, and no culprit proven.");
    expect(lead.intro).toBe("The night shift ran 10 experiments across 2 cases. No order-dependent failures surfaced in the orders tested.");
    expect(offlineLead(counts({ cases: 2 }), ["no victims", "failed"]).intro).not.toContain("No order-dependent");
  });
});

describe("shortReason", () => {
  it.each([
    ["beam", BEAM_REASON, "Collection stopped. Python couldn't find google."],
    ["proxy.py", PROXY_REASON, "Collection stopped. Python couldn't find pytest_cov."],
    ["typeguard", TYPEGUARD_REASON, "Collection stopped. Python couldn't find typing_extensions."],
    ["pyro5 fresh orders", PYRO5_REASON, "Fresh orders, seed 9: testGetInterface failed."],
    ["breathe full suite", BREATHE_REASON, "Full suite: 2 new failures (test_loading, test_reloading)."],
  ])("%s", (_name, text, short) => {
    expect(shortReason(text)).toBe(short);
  });

  it("explains a missing PR target repo in one sentence", () => {
    expect(shortReason(MISSING_TARGET_REASON)).toBe("No pull request: the target repo prx-my/mdutils-mafia doesn't exist.");
  });

  it("turns every smoke reason into one plain sentence", () => {
    const reasons = [...smokeFacts().cases.flatMap((c) => c.reasons), MISSING_TARGET_REASON];
    for (const reason of reasons) {
      const short = shortReason(reason);
      expect(short).toMatch(/^[A-Z][^\n]*[.!?…]$/);
      expect(short.length).toBeLessThanOrEqual(MAX_REASON);
    }
  });

  it("separates persistent failures from new ones in the full suite", () => {
    expect(shortReason("full-suite: new failure: t.py::a; still failing: t.py::b; still failing: t.py::c")).toBe(
      "Full suite: 1 new failure (a); 2 still failing (b, c).",
    );
  });

  it("names several fresh-order failures briefly", () => {
    expect(shortReason("fresh-orders: seed 12: a.py::K::t1, b.py::K::t1, a.py::t2, a.py::t3 failed")).toBe(
      "Fresh orders, seed 12: a.py::K::t1, b.py::K::t1, t2 and 1 more failed.",
    );
  });

  it("keeps the stage of other known checks", () => {
    expect(shortReason("gate: SonarQube quality gate ERROR on PR #7 (https://example.test/pull/7)")).toBe(
      "Quality gate: SonarQube quality gate ERROR on PR #7 (https://example.test/pull/7).",
    );
    expect(shortReason("tirion: the repair attempt ended failed")).toBe("Repair attempt: the repair attempt ended failed.");
  });

  it("strips ANSI, CRLF and pytest's E marker, and reads an exception from the bottom", () => {
    const esc = String.fromCharCode(27);
    const text = `Traceback (most recent call last):\r\n  File "x.py", line 3, in <module>\r\n${esc}[31mE   RuntimeError: boom${esc}[0m\r\n\r\n`;
    expect(shortReason(text)).toBe("RuntimeError: boom.");
  });

  it("prefers the missing module over an outer ImportError, even mid-line", () => {
    expect(shortReason("ImportError: cannot load x (No module named 'yaml')\nImportError: outer")).toBe("Python couldn't find yaml.");
  });

  it("takes the last substantive non-frame line, then the fallback", () => {
    expect(shortReason("docker died\nsrc/x.py:10: in run")).toBe("Docker died.");
    expect(shortReason("  \n\n", "Run failed")).toBe("Run failed");
    expect(shortReason(undefined, "Run failed")).toBe("Run failed");
    expect(shortReason("install failed (exit 1)")).toBe("Installation failed.");
  });

  it("never fabricates a module and caps the line at 120 characters", () => {
    expect(shortReason("test collection failed (exit 4): something odd")).toBe("Collection stopped. Something odd.");
    const long = shortReason(`RuntimeError: ${"word ".repeat(80)}`);
    expect(long.length).toBeLessThanOrEqual(MAX_REASON);
    expect(long.length).toBeGreaterThan(MAX_REASON - 5);
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toContain("\n");
  });
});

describe("shortTestName and orderSummary", () => {
  it("uses the final segment, widening only until unambiguous", () => {
    expect(shortTestName(["a.py::A::t", "a.py::B::t", "a.py::B::u", "b.py::A::t"])).toEqual(["a.py::A::t", "B::t", "u", "b.py::A::t"]);
    expect(shortTestName(["a.py::test_x[1-2]", "a.py::test_x[3-4]"])).toEqual(["test_x[1-2]", "test_x[3-4]"]);
    expect(shortTestName(["a.py::t", "a.py::t"])).toEqual(["t", "t"]);
    expect(shortTestName(["t1"], ["t1", "x.py::t1"])).toEqual(["t1"]);
  });

  it("shows up to three tests by name", () => {
    expect(orderSummary(["a.py::K::t1", "a.py::K::t2"], "1/1 failed")).toBe("t1 → t2 · 1/1 failed");
    expect(orderSummary(["a.py::t1", "a.py::t2", "a.py::t3"], "0/1 failed")).toBe("t1 → t2 → t3 · 0/1 failed");
  });

  it("collapses a 230-test order to one summary line", () => {
    expect(orderSummary(longOrder(), "5/5 failed")).toBe("Original order · 230 tests · 5/5 failed");
    expect(orderSummary(longOrder(4), "5/5 failed")).toBe("Original order · 4 tests · 5/5 failed");
  });
});
