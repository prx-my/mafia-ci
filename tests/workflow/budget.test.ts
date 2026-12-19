import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NIGHT_CAP_USD, NightBudget } from "../../src/workflow/budget.js";

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mafia-budget-"));
  file = join(dir, "spend.jsonl");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("NightBudget", () => {
  it("caps the night at $15", () => {
    expect(NIGHT_CAP_USD).toBe(15);
  });

  it("sums recorded costs of the night and survives a restart", () => {
    const budget = new NightBudget(file, "2026-12-20");
    budget.record("scout:1", 1.25, "scout");
    budget.record("classify:1", 0.5, "classifyLeak");
    expect(budget.spent()).toBeCloseTo(1.75);
    expect(new NightBudget(file, "2026-12-20").spent()).toBeCloseTo(1.75);
  });

  it("counts a key once, so a reconciled Tirion call is not charged twice", () => {
    const budget = new NightBudget(file, "2026-12-20");
    budget.record("tirion:c:1", 1.2, "tirion");
    budget.record("tirion:c:1", 1.2, "tirion");
    expect(new NightBudget(file, "2026-12-20").spent()).toBeCloseTo(1.2);
  });

  it("keeps nights apart", () => {
    new NightBudget(file, "2026-12-19").record("a", 14, "scout");
    expect(new NightBudget(file, "2026-12-20").spent()).toBe(0);
  });

  it("stops model calls once the night total reaches the cap", () => {
    const budget = new NightBudget(file, "2026-12-20");
    const provider = { id: "mock" } as never;
    expect(budget.modelDeps({ provider })).toEqual({ provider });
    budget.record("a", 10, "scout");
    expect(budget.exhausted()).toBe(false);
    budget.record("b", 5, "classifyLeak");
    expect(budget.exhausted()).toBe(true);
    // No provider and no key: the agents take their deterministic defaults.
    expect(budget.modelDeps({ provider })).toEqual({ env: {} });
  });

  it("ignores zero and negative costs", () => {
    const budget = new NightBudget(file, "2026-12-20");
    budget.record("a", 0, "scout");
    budget.record("b", -1, "scout");
    expect(budget.spent()).toBe(0);
  });
});
