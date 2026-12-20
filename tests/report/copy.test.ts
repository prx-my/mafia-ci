import { describe, expect, it } from "vitest";
import {
  EXPLAINER,
  MAX_REASON,
  aloneChecksSentence,
  checkLabel,
  leakCopy,
  offlineLead,
  orderSummary,
  resultWords,
  rowSentence,
  shortReason,
  shortTestName,
  verdictCopy,
  verdictHeading,
} from "../../src/report/copy.js";
import type { GazetteCounts } from "../../src/report/gazette.js";
import {
  BEAM_REASON,
  BREATHE_REASON,
  MD_CULPRIT,
  MD_VICTIM,
  MISSING_TARGET_REASON,
  PROXY_REASON,
  PYRO5_REASON,
  TYPEGUARD_REASON,
  longOrder,
  smokeFacts,
} from "./smoke-fixture.js";

const FIX = "Fix rejected";
const NOT_PROVEN = "Not proven";

describe("verdictCopy", () => {
  it.each([
    ["verified-locally:no-gate", "Fixed, awaiting review", "Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change."],
    ["repair-rejected:fresh-orders", FIX, "The fix made a test fail when the tests ran in a new random order."],
    ["repair-rejected:full-suite", FIX, "The fix made other tests fail when the whole test suite ran."],
    ["inconclusive:no-repro", NOT_PROVEN, "The failure came and went, so no single test could be blamed."],
    ["no victims", "No failing test found", "Every test passed in every order we tried."],
    ["skipped: fewer than two tests: no order to shuffle", "Skipped: only one test", "The project has only one test, so there's no order to change."],
    ["failed", "Run failed", "The run stopped before Mafia CI reached a result."],
    ["proven", "Cause proven", "Running one test first made the failing test fail. No decision about a fix was recorded."],
    ["repaired", "Fixed and approved by SonarQube", "The fix passed every check and the SonarQube review. Read the pull request before merging."],
    ["repair-rejected:integrity", FIX, "The fix broke one of the repair rules."],
    ["repair-rejected:repro-before", FIX, "The failure didn't happen reliably before the fix, so the fix couldn't be tested."],
    ["repair-rejected:repro-after", FIX, "The failing test still failed after the fix."],
    ["repair-rejected:alone", FIX, "After the fix, a test failed when it ran on its own."],
    ["repair-rejected:reverse", FIX, "After the fix, a test failed when the failing test ran first."],
    ["repair-rejected:gate", FIX, "The SonarQube review rejected the fix."],
    ["repair-rejected:gate-none", FIX, "SonarQube didn't return a review for the pull request."],
    ["repair-rejected:tirion-failed", FIX, "Tirion didn't produce a usable fix."],
    ["repair-rejected:tirion-timeout", FIX, "Tirion didn't produce a usable fix."],
    ["repair-rejected:something-new", FIX, "The fix didn't pass its checks."],
    ["repair-rejected", FIX, "The fix didn't pass its checks."],
    ["inconclusive:not-OD", NOT_PROVEN, "The failing test sometimes failed on its own, so test order alone doesn't explain the failure."],
    ["inconclusive:detective", NOT_PROVEN, "The investigation ended without proving which test causes the failure."],
    ["inconclusive:other", NOT_PROVEN, "The investigation ended without proving which test causes the failure."],
    ["brittle", "Fails on its own", "The test failed every time it ran alone, so test order isn't the cause."],
    ["skipped: won't install", "Install failed", "The project's dependencies couldn't be installed, so no tests ran."],
    ["skipped: won't collect", "Tests couldn't start", "The test runner couldn't load the tests. Check the imports and the test settings."],
    ["skipped: no suspects", "Skipped: nothing to check", "No other test ran before the failing test, so there was nothing to check."],
    ["skipped: no key", "Skipped", "Skipped: no key."],
    ["skipped:", "Skipped", "The investigation didn't run."],
    ["open", "Unfinished", "The run hadn't finished when this report was written."],
    ["", "Result unavailable", "Mafia CI has no readable result for this case."],
    ["mystery", "Result unavailable", "Mafia CI has no readable result for this case."],
    ["toString", "Result unavailable", "Mafia CI has no readable result for this case."],
  ])("%j → %s", (verdict, label, explanation) => {
    expect(verdictCopy(verdict)).toEqual({ label, explanation });
  });

  it("matches exact strings before prefixes", () => {
    expect(verdictCopy("inconclusive:not-OD").explanation).not.toBe(verdictCopy("inconclusive:x").explanation);
    expect(verdictCopy("repair-rejected:gate").explanation).not.toBe(verdictCopy("repair-rejected:gate-x").explanation);
  });

  it("uses only the friendly label in headings (the raw token stays in technical details)", () => {
    expect(verdictCopy(undefined).label).toBe("Result unavailable");
    expect(verdictHeading("verified-locally:no-gate")).toBe("Fixed, awaiting review");
    expect(verdictHeading(undefined)).toBe("Result unavailable");
  });

  it("explains the idea in one plain sentence each", () => {
    expect(EXPLAINER).toBe(
      "Some tests only fail when another test runs before them and leaves something behind (a changed folder, a global setting, a file). " +
        "Each night Mafia CI finds those pairs, proves them, and asks Tirion to fix the leak.",
    );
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
  it("writes the smoke edition exactly, every number naming what it counts", () => {
    const facts = smokeFacts();
    expect(offlineLead(facts.counts, facts.cases.map((c) => c.verdict))).toEqual({
      headline: "By dawn, 3 failing tests had a proven cause.",
      intro:
        "Mafia CI ran tests 813 times across 13 projects. 1 fix was checked on this machine and awaits SonarQube review. 2 fixes were rejected. 3 runs stopped before reaching a result.",
    });
  });

  it.each([
    ["rule 1: no cases", counts({ cases: 0, experiments: 0 }), "A quiet desk at dawn."],
    ["rule 2: plural proof", counts({ proven: 2 }), "By dawn, 2 failing tests had a proven cause."],
    ["rule 2: singular proof", counts({ proven: 1 }), "By dawn, 1 failing test had a proven cause."],
    ["rule 3: all unfinished", counts({ unfinished: 4 }), "Dawn came before any result."],
    ["rule 3: all install skips", counts({ skippedInstalls: 4 }), "No project could be installed, so no tests ran."],
    ["rule 4: no proof", counts({ unfinished: 1 }), "By dawn, no failing test had a proven cause."],
    ["rule 4: unknown proof count", { cases: 4 }, "Here is the night's report."],
    ["rule 4: nothing known", undefined, "Here is the night's report."],
  ] as const)("%s", (_name, given, headline) => {
    expect(offlineLead(given).headline).toBe(headline);
  });

  it("rule 1 has its own intro", () => {
    expect(offlineLead(counts({ cases: 0 })).intro).toBe("Mafia CI checked no projects overnight.");
  });

  it.each([
    ["both, plural", { experiments: 813, cases: 13 }, "Mafia CI ran tests 813 times across 13 projects."],
    ["both, singular", { experiments: 1, cases: 1 }, "Mafia CI ran tests 1 time across 1 project."],
    ["each noun inflected alone", { experiments: 2, cases: 1 }, "Mafia CI ran tests 2 times across 1 project."],
    ["explicit zero experiments", { experiments: 0, cases: 2 }, "Mafia CI ran tests 0 times across 2 projects."],
    ["just cases", { cases: 5 }, "Mafia CI checked 5 projects."],
    ["just one case", { cases: 1 }, "Mafia CI checked 1 project."],
    ["just experiments", { experiments: 7 }, "Mafia CI ran tests 7 times."],
    ["neither", {}, "Here is what Mafia CI recorded overnight."],
  ] as const)("rule 5: %s", (_name, given, intro) => {
    expect(offlineLead(given).intro).toBe(intro);
  });

  const outcomes = (over: Partial<GazetteCounts>) => offlineLead(counts(over)).intro.replace("Mafia CI ran tests 10 times across 4 projects.", "").trim();

  it.each([
    ["repaired, one", { repaired: 1 }, "1 fix passed every check and the SonarQube review."],
    ["repaired, many", { repaired: 2 }, "2 fixes passed every check and the SonarQube review."],
    ["local, one", { verifiedLocally: 1 }, "1 fix was checked on this machine and awaits SonarQube review."],
    ["local, many", { verifiedLocally: 3 }, "3 fixes were checked on this machine and await SonarQube review."],
    ["rejected, one", { rejected: 1 }, "1 fix was rejected."],
    ["rejected, many", { rejected: 9 }, "9 fixes were rejected."],
    ["rejected, ten", { rejected: 10 }, "10 fixes were rejected."],
    ["local then rejected names both nouns", { verifiedLocally: 2, rejected: 1 }, "2 fixes were checked on this machine and await SonarQube review. 1 fix was rejected."],
    ["unfinished, one", { unfinished: 1 }, "1 run stopped before reaching a result."],
    ["unfinished, many", { unfinished: 2 }, "2 runs stopped before reaching a result."],
    ["install skips, one", { skippedInstalls: 1 }, "1 project couldn't be installed."],
    ["install skips, many", { skippedInstalls: 3 }, "3 projects couldn't be installed."],
    ["inconclusive, one", { inconclusive: 1 }, "1 failure couldn't be pinned on a single test."],
    ["inconclusive, many", { inconclusive: 2 }, "2 failures couldn't be pinned on a single test."],
    ["zeros are omitted", {}, ""],
    [
      "at most three outcomes, in order",
      { repaired: 1, verifiedLocally: 1, rejected: 1, unfinished: 1, inconclusive: 1 },
      "1 fix passed every check and the SonarQube review. 1 fix was checked on this machine and awaits SonarQube review. 1 fix was rejected.",
    ],
  ] as const)("rule 6: %s", (_name, over, text) => {
    expect(outcomes(over)).toBe(text);
  });

  it("says so when every case had no failing test", () => {
    const lead = offlineLead(counts({ cases: 2 }), ["no victims", "no victims"]);
    expect(lead.headline).toBe("By dawn, no failing test had a proven cause.");
    expect(lead.intro).toBe("Mafia CI ran tests 10 times across 2 projects. Every test passed in every order we tried.");
    expect(offlineLead(counts({ cases: 2 }), ["no victims", "failed"]).intro).not.toContain("Every test passed");
  });
});

describe("shortReason", () => {
  it.each([
    ["beam", BEAM_REASON, 'The tests couldn\'t start: the Python package "google" isn\'t installed.'],
    ["proxy.py", PROXY_REASON, 'The tests couldn\'t start: the Python package "pytest_cov" isn\'t installed.'],
    ["typeguard", TYPEGUARD_REASON, 'The tests couldn\'t start: the Python package "typing_extensions" isn\'t installed.'],
    ["pyro5 fresh orders", PYRO5_REASON, "The fix made testGetInterface fail when the tests ran in a new random order (seed 9)."],
    ["breathe full suite", BREATHE_REASON, "The fix made 2 other tests fail: test_loading and test_reloading."],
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

  it("separates tests that already failed from new failures in the whole suite", () => {
    expect(shortReason("full-suite: new failure: t.py::a; still failing: t.py::b; still failing: t.py::c")).toBe(
      "The fix made 1 other test fail: a. 2 tests that failed before the fix still fail: b and c.",
    );
  });

  it("names several fresh-order failures briefly", () => {
    expect(shortReason("fresh-orders: seed 12: a.py::K::t1, b.py::K::t1, a.py::t2, a.py::t3 failed")).toBe(
      "The fix made a.py::K::t1, b.py::K::t1, t2 and 1 other test fail when the tests ran in a new random order (seed 12).",
    );
  });

  it("writes the SonarQube review and Tirion's attempt as sentences", () => {
    expect(shortReason("gate: SonarQube quality gate ERROR on PR #7 (https://example.test/pull/7)")).toBe("The SonarQube review of pull request #7 failed.");
    expect(shortReason("gate: no SonarQube gate result on PR #7")).toBe("SonarQube didn't return a review for pull request #7.");
    expect(shortReason("tirion: the repair attempt ended failed")).toBe('Tirion\'s fix attempt ended with the status "failed".');
  });

  it("strips ANSI, CRLF and pytest's E marker, and reads an exception from the bottom", () => {
    const esc = String.fromCharCode(27);
    const text = `Traceback (most recent call last):\r\n  File "x.py", line 3, in <module>\r\n${esc}[31mE   RuntimeError: boom${esc}[0m\r\n\r\n`;
    expect(shortReason(text)).toBe("RuntimeError: boom.");
  });

  it("prefers the missing module over an outer ImportError, even mid-line", () => {
    expect(shortReason("ImportError: cannot load x (No module named 'yaml')\nImportError: outer")).toBe('The Python package "yaml" isn\'t installed.');
  });

  it("takes the last substantive non-frame line, then the fallback", () => {
    expect(shortReason("docker died\nsrc/x.py:10: in run")).toBe("Docker died.");
    expect(shortReason("  \n\n", "Run failed")).toBe("Run failed");
    expect(shortReason(undefined, "Run failed")).toBe("Run failed");
    expect(shortReason("install failed (exit 1)")).toBe("The project couldn't be installed.");
  });

  it("never fabricates a module and caps the line at 120 characters", () => {
    expect(shortReason("test collection failed (exit 4): something odd")).toBe("The tests couldn't start: something odd.");
    const long = shortReason(`RuntimeError: ${"word ".repeat(80)}`);
    expect(long.length).toBeLessThanOrEqual(MAX_REASON);
    expect(long.length).toBeGreaterThan(MAX_REASON - 5);
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toContain("\n");
  });

  it("gives each check a plain label", () => {
    expect(["repro-before", "baseline", "fresh-orders", "full-suite", "integrity", "alone", "reverse"].map(checkLabel)).toEqual([
      "Failure before the fix",
      "Tests that already failed",
      "New random orders",
      "Whole test suite",
      "Repair rules",
      "Each test on its own",
      "Failing test first",
    ]);
    expect(checkLabel("something-new")).toBe("something-new");
  });
});

describe("leaks", () => {
  it("names a likely cause only when a leak kind exists", () => {
    expect(leakCopy("cwd", "os.chdir into a temporary directory that is deleted")).toBe(
      "Likely cause: a changed working folder (os.chdir into a temporary directory that is deleted).",
    );
    expect(leakCopy("global")).toBe("Likely cause: a changed global setting.");
    expect(leakCopy("skipped: no key", "ANTHROPIC_API_KEY is not set")).toBeUndefined();
    expect(leakCopy(undefined)).toBeUndefined();
  });
});

describe("results in words", () => {
  it.each([
    ["0/5 failed", "passed 5 out of 5 times"],
    ["5/5 failed", "failed 5 out of 5 times"],
    ["1/1 failed", "failed 1 out of 1 time"],
    ["0/1 failed", "passed 1 out of 1 time"],
    ["2/5 failed", "failed 2 out of 5 times"],
    ["timed out", 'had the recorded result "timed out"'],
    ["", "has no recorded result"],
  ])("%j → %s", (result, words) => {
    expect(resultWords(result)).toBe(words);
  });

  it("writes each recorded order as a sentence about the failing test", () => {
    const among = [MD_VICTIM, MD_CULPRIT, ...longOrder(98)];
    expect(rowSentence({ label: "alone", order: [MD_VICTIM], result: "0/5 failed" }, among, MD_VICTIM)).toBe(
      "test_create_md_file passed 5 out of 5 times on its own.",
    );
    expect(rowSentence({ label: "culprit→victim", order: longOrder(98), result: "5/5 failed" }, among, MD_VICTIM)).toBe(
      "test_create_md_file failed 5 out of 5 times in the original run of 98 tests.",
    );
    expect(rowSentence({ label: "culprit→victim", order: [MD_CULPRIT, MD_VICTIM], result: "1/1 failed" }, among, MD_VICTIM)).toBe(
      "test_create_md_file failed 1 out of 1 time right after test_create_file.",
    );
    expect(rowSentence({ label: "reverse", order: [MD_VICTIM, MD_CULPRIT], result: "0/1 failed" }, among, MD_VICTIM)).toBe(
      "test_create_md_file passed 1 out of 1 time when it ran before test_create_file.",
    );
  });
});

describe("aloneChecksSentence", () => {
  const t = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`);

  it("says how many tests failed in every order and that those passing alone were investigated", () => {
    expect(aloneChecksSentence({ alwaysFailing: 4, checked: 4, promoted: t(4), failedAlone: [], unchecked: 0 })).toBe(
      "4 tests failed in every order; 4 passed alone, so they were investigated.",
    );
  });

  it("names the tests that failed alone too and those over the cap, in the singular when there is one", () => {
    expect(aloneChecksSentence({ alwaysFailing: 1, checked: 1, promoted: [], failedAlone: t(1), unchecked: 0 })).toBe(
      "1 test failed in every order; 1 failed alone too, so it is broken on its own, not because of the order.",
    );
    expect(aloneChecksSentence({ alwaysFailing: 27, checked: 25, promoted: t(1), failedAlone: t(24), unchecked: 2 })).toBe(
      "27 tests failed in every order; 25 ran alone; 2 more were not checked (over the limit of 25 per project); " +
        "1 passed alone, so it was investigated; 24 failed alone too, so they are broken on their own, not because of the order.",
    );
    expect(aloneChecksSentence({ alwaysFailing: 26, checked: 25, promoted: t(25), failedAlone: [], unchecked: 1 })).toContain("1 more was not checked");
  });
});

describe("shortTestName and orderSummary", () => {
  it("uses the final segment, widening only until unambiguous", () => {
    expect(shortTestName(["a.py::A::t", "a.py::B::t", "a.py::B::u", "b.py::A::t"])).toEqual(["a.py::A::t", "B::t", "u", "b.py::A::t"]);
    expect(shortTestName(["a.py::test_x[1-2]", "a.py::test_x[3-4]"])).toEqual(["test_x[1-2]", "test_x[3-4]"]);
    expect(shortTestName(["a.py::t", "a.py::t"])).toEqual(["t", "t"]);
    expect(shortTestName(["t1"], ["t1", "x.py::t1"])).toEqual(["t1"]);
  });

  it("names up to three tests", () => {
    expect(orderSummary(["a.py::K::t1", "a.py::K::t2"], "1/1 failed")).toBe("t2 failed 1 out of 1 time right after t1.");
    expect(orderSummary(["a.py::t1", "a.py::t2", "a.py::t3"], "0/1 failed")).toBe("t3 passed 1 out of 1 time right after t1 and t2.");
  });

  it("counts a 230-test order instead of listing it", () => {
    expect(orderSummary(longOrder(), "5/5 failed")).toBe("test_create_md_file failed 5 out of 5 times in the original run of 230 tests.");
    expect(orderSummary(longOrder(4), "5/5 failed")).toBe("test_create_md_file failed 5 out of 5 times in the original run of 4 tests.");
  });
});
