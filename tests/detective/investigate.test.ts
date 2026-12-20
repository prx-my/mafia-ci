import { describe, expect, it, vi } from "vitest";
import { ACCOMPLICE_SAMPLE, evenSample, investigate } from "../../src/detective/investigate.js";
import type { ExperimentResult, Outcome } from "../../src/store/experiments.js";

const VICTIM = "tests/test_victim.py::test_victim";
const tests = (n: number) => Array.from({ length: n }, (_, i) => `tests/test_${i}.py::test_${i}`);

/**
 * A fake runner: every test passes, except the victim, which fails when
 * `victimFails(testsBeforeIt, replicate)` is true.
 */
function fakeExec(victimFails: (before: string[], replicate: number) => boolean) {
  return vi.fn(async (order: string[], replicate: number): Promise<ExperimentResult> => {
    const outcomes: Record<string, Outcome> = {};
    order.forEach((test, i) => {
      outcomes[test] = test === VICTIM && victimFails(order.slice(0, i), replicate) ? "failed" : "passed";
    });
    return { outcomes, durationMs: 1, logPath: `runs/raw/${replicate}.log` };
  });
}

describe("investigate", () => {
  it("proves a single culprit among 50", async () => {
    const prefix = tests(50);
    const c = prefix[23]!;
    const exec = fakeExec((before) => before.includes(c));
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec);
    expect(result.verdict).toBe("proven");
    expect(result.culprits).toEqual([c]);
    expect(result.accomplices).toEqual([]);
    expect(result.experiments).toBe(exec.mock.calls.length);
  });

  it("returns both tests of a conjunctive pair", async () => {
    const prefix = tests(50);
    const [c1, c2] = [prefix[7]!, prefix[44]!];
    const exec = fakeExec((before) => before.includes(c1) && before.includes(c2));
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec);
    expect(result.verdict).toBe("proven");
    expect(result.culprits).toEqual([c1, c2]);
    expect(result.accomplices).toEqual([]);
  });

  it("reports one culprit and the other independent culprit as an accomplice", async () => {
    const prefix = tests(50);
    const [c1, c2] = [prefix[10]!, prefix[30]!];
    const exec = fakeExec((before) => before.includes(c1) || before.includes(c2));
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec);
    expect(result.verdict).toBe("proven");
    expect(result.culprits).toHaveLength(1);
    expect([c1, c2]).toContain(result.culprits[0]);
    const other = result.culprits[0] === c1 ? c2 : c1;
    expect(result.accomplices).toEqual([other]);
    expect(result.evidence).toContainEqual({ label: "pair", order: [other, VICTIM], result: "1/1 failed" });
  });

  it("finds every independent culprit as an accomplice (mdutils has 4)", async () => {
    const prefix = tests(40);
    const guilty = [prefix[2]!, prefix[3]!, prefix[4]!, prefix[5]!];
    const exec = fakeExec((before) => guilty.some((g) => before.includes(g)));
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec);
    expect(result.verdict).toBe("proven");
    expect([...result.culprits, ...result.accomplices].sort((a, b) => a.localeCompare(b))).toEqual([...guilty].sort((a, b) => a.localeCompare(b)));
    expect(result.accomplices).toHaveLength(3);
  });

  it("calls a victim that fails 2/5 alone inconclusive:not-OD within 5 experiments (Review Focus 4)", async () => {
    const exec = fakeExec((before, replicate) => before.length === 0 && (replicate === 1 || replicate === 3));
    const result = await investigate(VICTIM, [...tests(50), VICTIM], exec);
    expect(result.verdict).toBe("inconclusive:not-OD");
    expect(result.culprits).toEqual([]);
    expect(result.accomplices).toEqual([]);
    expect(result.experiments).toBeLessThanOrEqual(5);
    expect(exec.mock.calls.length).toBeLessThanOrEqual(5);
    expect(result.evidence).toEqual([{ label: "alone", order: [VICTIM], result: "2/5 failed" }]);
  });

  it("calls a victim that fails 5/5 alone brittle", async () => {
    const exec = fakeExec(() => true);
    const result = await investigate(VICTIM, [...tests(10), VICTIM], exec);
    expect(result.verdict).toBe("brittle");
    expect(result.culprits).toEqual([]);
    expect(result.experiments).toBe(5);
    expect(result.evidence).toEqual([{ label: "alone", order: [VICTIM], result: "5/5 failed" }]);
  });

  it("calls a failing order that fails fewer than 5/5 times inconclusive:no-repro", async () => {
    const prefix = tests(10);
    const exec = fakeExec((before, replicate) => before.includes(prefix[2]!) && replicate !== 4);
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec);
    expect(result.verdict).toBe("inconclusive:no-repro");
    expect(result.culprits).toEqual([]);
    expect(result.experiments).toBe(10);
    expect(result.evidence).toEqual([
      { label: "alone", order: [VICTIM], result: "0/5 failed" },
      { label: "culprit→victim", order: [...prefix, VICTIM], result: "4/5 failed" },
    ]);
  });

  it("calls it inconclusive:no-repro when the reverse control does not pass", async () => {
    const prefix = tests(10);
    const c = prefix[6]!;
    const exec = vi.fn(async (order: string[], replicate: number): Promise<ExperimentResult> => {
      const outcomes: Record<string, Outcome> = {};
      order.forEach((test, i) => {
        const before = order.slice(0, i);
        // The culprit itself breaks when it runs after the victim.
        if (test === c) outcomes[test] = before.includes(VICTIM) ? "failed" : "passed";
        else outcomes[test] = test === VICTIM && before.includes(c) ? "failed" : "passed";
      });
      return { outcomes, durationMs: 1, logPath: `runs/raw/${replicate}.log` };
    });
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec);
    expect(result.verdict).toBe("inconclusive:no-repro");
    expect(result.culprits).toEqual([]);
    expect(result.evidence).toContainEqual({ label: "reverse", order: [VICTIM, c], result: "0/1 failed" });
  });

  it("ignores tests after the victim when minimising", async () => {
    const prefix = tests(8);
    const c = prefix[1]!;
    const exec = fakeExec((before) => before.includes(c));
    const result = await investigate(VICTIM, [...prefix, VICTIM, "tests/test_z.py::test_after"], exec);
    expect(result.verdict).toBe("proven");
    expect(result.culprits).toEqual([c]);
    for (const [order] of exec.mock.calls.slice(10)) expect(order).not.toContain("tests/test_z.py::test_after");
  });

  it("calls it inconclusive:no-repro when the prefix without later tests does not fail", async () => {
    const after = "tests/test_z.py::test_after";
    const exec = vi.fn(async (order: string[]): Promise<ExperimentResult> => {
      const outcomes: Record<string, Outcome> = {};
      for (const t of order) outcomes[t] = t === VICTIM && order.includes(after) ? "failed" : "passed";
      return { outcomes, durationMs: 1, logPath: "x.log" };
    });
    const result = await investigate(VICTIM, [...tests(5), VICTIM, after], exec);
    expect(result.verdict).toBe("inconclusive:no-repro");
    expect(result.culprits).toEqual([]);
    expect(result.experiments).toBe(11);
  });

  it("records the evidence table for a proven case", async () => {
    const prefix = tests(8);
    const c = prefix[5]!;
    const exec = fakeExec((before) => before.includes(c));
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec);
    expect(result.evidence).toEqual([
      { label: "alone", order: [VICTIM], result: "0/5 failed" },
      { label: "culprit→victim", order: [...prefix, VICTIM], result: "5/5 failed" },
      { label: "culprit→victim", order: [c, VICTIM], result: "1/1 failed" },
      { label: "reverse", order: [VICTIM, c], result: "0/1 failed" },
    ]);
  });

  it("never runs the same order and replicate twice", async () => {
    const prefix = tests(30);
    const exec = fakeExec((before) => before.includes(prefix[3]!) || before.includes(prefix[20]!));
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec);
    const asked = exec.mock.calls.map(([order, replicate]) => JSON.stringify([order, replicate]));
    expect(new Set(asked).size).toBe(asked.length);
    expect(result.experiments).toBe(asked.length);
  });

  it("counts an error outcome for the victim as a failure", async () => {
    const prefix = tests(6);
    const exec = vi.fn(async (order: string[]): Promise<ExperimentResult> => {
      const outcomes: Record<string, Outcome> = {};
      order.forEach((t, i) => (outcomes[t] = t === VICTIM && order.slice(0, i).includes(prefix[0]!) ? "error" : "passed"));
      return { outcomes, durationMs: 1, logPath: "x.log" };
    });
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec);
    expect(result.verdict).toBe("proven");
    expect(result.culprits).toEqual([prefix[0]]);
  });

  it("rejects a failing order that does not contain the victim", async () => {
    await expect(investigate(VICTIM, tests(3), fakeExec(() => false))).rejects.toThrow(/victim/);
  });
});

describe("investigate with suspects already proven in the case", () => {
  it("pairs a known culprit with the victim, runs the reverse control and skips ddmin", async () => {
    const prefix = tests(50);
    const c = prefix[23]!;
    const exec = fakeExec((before) => before.includes(c));
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec, { known: [prefix[40]!, c] });
    expect(result.verdict).toBe("proven");
    expect(result.culprits).toEqual([c]);
    expect(result.evidence).toEqual([
      { label: "alone", order: [VICTIM], result: "0/5 failed" },
      { label: "culprit→victim", order: [...prefix, VICTIM], result: "5/5 failed" },
      { label: "culprit→victim", order: [c, VICTIM], result: "1/1 failed" },
      { label: "reverse", order: [VICTIM, c], result: "0/1 failed" },
    ]);
    // ddmin never ran: no subset longer than one test before the victim, except the repro.
    const subsets = exec.mock.calls.map(([order]) => order).filter((order) => order.length > 2 && order.length < prefix.length + 1);
    expect(subsets).toEqual([]);
    // alibi 5 + repro 5 + 2 known pairs + reverse 1 + sampled accomplice pairs.
    expect(result.experiments).toBe(5 + 5 + 2 + 1 + ACCOMPLICE_SAMPLE);
    expect(result.experiments).toBe(exec.mock.calls.length);
  });

  it("finds the other known suspects as accomplices", async () => {
    const prefix = tests(40);
    const guilty = [prefix[2]!, prefix[3]!, prefix[4]!, prefix[5]!];
    const exec = fakeExec((before) => guilty.some((g) => before.includes(g)));
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec, { known: guilty });
    expect(result.verdict).toBe("proven");
    expect(result.culprits).toEqual([guilty[0]]);
    expect(result.accomplices).toEqual(guilty.slice(1));
    expect(result.experiments).toBeLessThan(5 + 5 + 40);
  });

  it("keeps the reverse control: a known culprit that breaks after the victim is no-repro", async () => {
    const prefix = tests(10);
    const c = prefix[6]!;
    const exec = vi.fn(async (order: string[], replicate: number): Promise<ExperimentResult> => {
      const outcomes: Record<string, Outcome> = {};
      order.forEach((test, i) => {
        const before = order.slice(0, i);
        if (test === c) outcomes[test] = before.includes(VICTIM) ? "failed" : "passed";
        else outcomes[test] = test === VICTIM && before.includes(c) ? "failed" : "passed";
      });
      return { outcomes, durationMs: 1, logPath: `runs/raw/${replicate}.log` };
    });
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec, { known: [c] });
    expect(result.verdict).toBe("inconclusive:no-repro");
    expect(result.culprits).toEqual([]);
  });

  it("keeps the alibi: a known suspect does not save a victim that fails alone", async () => {
    const prefix = tests(10);
    const exec = fakeExec((before, replicate) => before.length === 0 && replicate === 2);
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec, { known: [prefix[1]!] });
    expect(result.verdict).toBe("inconclusive:not-OD");
    expect(result.experiments).toBe(5);
  });

  it("falls back to ddmin and the full scan when no known suspect fails the victim alone", async () => {
    const prefix = tests(30);
    const c = prefix[12]!;
    const exec = fakeExec((before) => before.includes(c));
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec, { known: [prefix[3]!] });
    expect(result.verdict).toBe("proven");
    expect(result.culprits).toEqual([c]);
    const pairs = exec.mock.calls.map(([order]) => order).filter((order) => order.length === 2 && order[1] === VICTIM);
    expect(pairs).toHaveLength(prefix.length);
  });

  it("ignores known suspects that are not in the prefix", async () => {
    const prefix = tests(8);
    const c = prefix[5]!;
    const exec = fakeExec((before) => before.includes(c));
    const result = await investigate(VICTIM, [...prefix, VICTIM], exec, { known: ["tests/test_x.py::test_elsewhere"] });
    expect(result.culprits).toEqual([c]);
    for (const [order] of exec.mock.calls) expect(order).not.toContain("tests/test_x.py::test_elsewhere");
  });

  it("keeps an mdutils-shaped case (8 victims, 4 shared culprits) under the 600 cap", async () => {
    const suite = tests(120);
    const guilty = [suite[2]!, suite[3]!, suite[4]!, suite[5]!];
    const victims = Array.from({ length: 8 }, (_, i) => `tests/test_v.py::test_v${i}`);
    let total = 0;
    let totalWithout = 0;
    const known: string[] = [];
    for (const victim of victims) {
      const exec = vi.fn(async (order: string[]): Promise<ExperimentResult> => {
        const outcomes: Record<string, Outcome> = {};
        order.forEach((test, i) => {
          outcomes[test] = test === victim && guilty.some((g) => order.slice(0, i).includes(g)) ? "failed" : "passed";
        });
        return { outcomes, durationMs: 1, logPath: "x.log" };
      });
      const result = await investigate(victim, [...suite, victim], exec, { known });
      expect(result.verdict).toBe("proven");
      expect([...result.culprits, ...result.accomplices].sort((a, b) => a.localeCompare(b))).toEqual([...guilty].sort((a, b) => a.localeCompare(b)));
      total += result.experiments;
      for (const test of [...result.culprits, ...result.accomplices]) if (!known.includes(test)) known.push(test);
      totalWithout += (await investigate(victim, [...suite, victim], vi.fn(exec))).experiments;
    }
    expect(totalWithout).toBeGreaterThan(600);
    expect(total).toBeLessThan(600);
  });
});

describe("evenSample", () => {
  it("keeps every item when there are few, else evenly spaced items in order", () => {
    expect(evenSample([1, 2, 3], 5)).toEqual([1, 2, 3]);
    expect(evenSample([0, 1, 2, 3, 4, 5, 6, 7], 4)).toEqual([0, 2, 4, 6]);
    expect(evenSample([1, 2], 0)).toEqual([]);
  });
});

describe("investigate with prior culprits from case memory", () => {
  it("proves the same culprit in fewer experiments when the prior culprit still reproduces", async () => {
    const prefix = tests(60);
    const c = prefix[41]!;
    const plain = fakeExec((before) => before.includes(c));
    const hinted = fakeExec((before) => before.includes(c));

    const without = await investigate(VICTIM, [...prefix, VICTIM], plain);
    const withPrior = await investigate(VICTIM, [...prefix, VICTIM], hinted, { prior: [c] });

    expect(withPrior.verdict).toBe("proven");
    expect(withPrior.culprits).toEqual(without.culprits);
    expect(withPrior.accomplices).toEqual(without.accomplices);
    expect(withPrior.experiments).toBeLessThan(without.experiments);
  });

  it("gives the no-hint result when the prior culprit no longer reproduces", async () => {
    const prefix = tests(30);
    const c = prefix[8]!;
    const without = await investigate(VICTIM, [...prefix, VICTIM], fakeExec((before) => before.includes(c)));
    const withPrior = await investigate(VICTIM, [...prefix, VICTIM], fakeExec((before) => before.includes(c)), {
      prior: [prefix[20]!],
    });

    expect({ ...withPrior, experiments: 0 }).toEqual({ ...without, experiments: 0 });
    // The stale hint is one pair, which the accomplice scan runs anyway.
    expect(withPrior.experiments).toBeLessThanOrEqual(without.experiments + 1);
  });
});
