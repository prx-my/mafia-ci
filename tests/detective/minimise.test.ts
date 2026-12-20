import { describe, expect, it, vi } from "vitest";
import { ddmin } from "../../src/detective/minimise.js";

const tests = (n: number) => Array.from({ length: n }, (_, i) => `tests/test_${i}.py::test_${i}`);

/** A predicate over `subset` that records every call. */
function predicate(failsWhen: (subset: string[]) => boolean) {
  return vi.fn(async (subset: string[]) => failsWhen(subset));
}

describe("ddmin", () => {
  it("finds a single culprit among 50", async () => {
    const prefix = tests(50);
    const c = prefix[37]!;
    const fails = predicate((s) => s.includes(c));
    expect(await ddmin(prefix, fails)).toEqual([c]);
    expect(fails.mock.calls.length).toBeLessThan(50);
  });

  it("returns both halves of a conjunctive pair, in their original order", async () => {
    const prefix = tests(50);
    const c1 = prefix[4]!;
    const c2 = prefix[41]!;
    const fails = predicate((s) => s.includes(c1) && s.includes(c2));
    expect(await ddmin(prefix, fails)).toEqual([c1, c2]);
  });

  it("returns exactly one culprit when either of two is enough", async () => {
    const prefix = tests(20);
    const c1 = prefix[3]!;
    const c2 = prefix[15]!;
    const result = await ddmin(prefix, predicate((s) => s.includes(c1) || s.includes(c2)));
    expect(result).toHaveLength(1);
    expect([c1, c2]).toContain(result[0]);
  });

  it("keeps the relative order of every subset it tries", async () => {
    const prefix = tests(16);
    const fails = predicate((s) => s.includes(prefix[2]!) && s.includes(prefix[9]!) && s.includes(prefix[13]!));
    expect(await ddmin(prefix, fails)).toEqual([prefix[2], prefix[9], prefix[13]]);
    for (const [subset] of fails.mock.calls) {
      const positions = subset.map((t) => prefix.indexOf(t));
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
    }
  });

  it("returns a 1-minimal set: removing any one element makes it pass", async () => {
    const prefix = tests(30);
    const needed = [prefix[1]!, prefix[8]!, prefix[22]!, prefix[29]!];
    const failsWhen = (s: string[]) => needed.every((t) => s.includes(t));
    const result = await ddmin(prefix, predicate(failsWhen));
    expect(failsWhen(result)).toBe(true);
    for (const t of result) expect(failsWhen(result.filter((x) => x !== t))).toBe(false);
  });

  it("never asks about the same subset twice", async () => {
    const prefix = tests(40);
    const fails = predicate((s) => s.includes(prefix[5]!) && s.includes(prefix[33]!));
    await ddmin(prefix, fails);
    const asked = fails.mock.calls.map(([s]) => JSON.stringify(s));
    expect(new Set(asked).size).toBe(asked.length);
  });

  it("returns a one-test prefix that fails without splitting it", async () => {
    const fails = predicate(() => true);
    expect(await ddmin(["t1"], fails)).toEqual(["t1"]);
    expect(fails).toHaveBeenCalledTimes(1);
  });

  it("reaches the same minimal set in fewer questions with a hint that still fails", async () => {
    const prefix = tests(50);
    const needed = [prefix[11]!, prefix[37]!];
    const failsWhen = (s: string[]) => needed.every((t) => s.includes(t));
    const plain = predicate(failsWhen);
    const hinted = predicate(failsWhen);

    const without = await ddmin(prefix, plain);
    const withHint = await ddmin(prefix, hinted, [prefix[37]!, prefix[11]!, "tests/gone.py::test_removed"]);

    expect(withHint).toEqual(without);
    expect(withHint).toEqual(needed);
    expect(hinted.mock.calls.length).toBeLessThan(plain.mock.calls.length);
    // The hint is asked right after the whole prefix, in the prefix's order.
    expect(hinted.mock.calls[1]?.[0]).toEqual(needed);
  });

  it("ignores a hint that no longer fails: the result equals the no-hint result", async () => {
    const prefix = tests(50);
    const c = prefix[29]!;
    const failsWhen = (s: string[]) => s.includes(c);
    const plain = predicate(failsWhen);
    const hinted = predicate(failsWhen);

    const without = await ddmin(prefix, plain);
    const withHint = await ddmin(prefix, hinted, [prefix[3]!]);

    expect(withHint).toEqual(without);
    expect(hinted.mock.calls.length).toBe(plain.mock.calls.length + 1);
  });

  it("throws when the whole prefix does not fail", async () => {
    await expect(ddmin(tests(4), predicate(() => false))).rejects.toThrow(/does not fail/);
  });
});
