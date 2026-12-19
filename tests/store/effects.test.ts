import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EffectJournal } from "../../src/store/effects.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mafia-effects-"));
  file = join(dir, "effects.jsonl");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("EffectJournal", () => {
  it("reports none for an unknown effect", () => {
    expect(new EffectJournal(file).state("tirion:mdutils:1")).toBe("none");
  });

  it("gives begun after begin without complete, also after a restart", () => {
    const journal = new EffectJournal(file);
    journal.begin("tirion:mdutils:1", "tirion", { worktree: "worktrees/mdutils-1" });
    expect(journal.state("tirion:mdutils:1")).toBe("begun");
    expect(new EffectJournal(file).state("tirion:mdutils:1")).toBe("begun");
  });

  it("gives complete with the stored result after complete, also after a restart", () => {
    const journal = new EffectJournal(file);
    journal.begin("pr:mdutils:1", "pr", { branch: "mafia/mdutils-1" });
    journal.complete("pr:mdutils:1", { number: 7, url: "https://example.invalid/pr/7" });
    expect(journal.state("pr:mdutils:1")).toBe("complete");
    const reloaded = new EffectJournal(file);
    expect(reloaded.state("pr:mdutils:1")).toBe("complete");
    expect(reloaded.result("pr:mdutils:1")).toEqual({ number: 7, url: "https://example.invalid/pr/7" });
    expect(reloaded.result("pr:mdutils:2")).toBeUndefined();
  });

  it("allows begin again on a begun effect (retry after reconcile)", () => {
    const journal = new EffectJournal(file);
    journal.begin("push:mdutils:1", "push", {});
    journal.begin("push:mdutils:1", "push", {});
    expect(journal.state("push:mdutils:1")).toBe("begun");
  });

  it("rejects complete without begin, double complete, begin after complete and a kind change", () => {
    const journal = new EffectJournal(file);
    expect(() => journal.complete("sonar:mdutils:1", {})).toThrow(/not begun/);
    journal.begin("sonar:mdutils:1", "sonar", {});
    expect(() => journal.begin("sonar:mdutils:1", "pr", {})).toThrow(/kind/);
    journal.complete("sonar:mdutils:1", { status: "OK" });
    expect(() => journal.complete("sonar:mdutils:1", {})).toThrow(/already complete/);
    expect(() => journal.begin("sonar:mdutils:1", "sonar", {})).toThrow(/already complete/);
  });

  it("ignores a half-written last line", () => {
    const journal = new EffectJournal(file);
    journal.begin("tirion:mdutils:1", "tirion", {});
    appendFileSync(file, '{"id":"tirion:mdutils:1","event":"compl');
    const reloaded = new EffectJournal(file);
    expect(reloaded.state("tirion:mdutils:1")).toBe("begun");
    reloaded.complete("tirion:mdutils:1", { outcome: "succeeded" });
    expect(new EffectJournal(file).state("tirion:mdutils:1")).toBe("complete");
  });
});
