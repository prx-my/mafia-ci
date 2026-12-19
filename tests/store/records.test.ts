import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendRecord, readRecords } from "../../src/store/records.js";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mafia-records-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("records", () => {
  it("returns no records for a missing file", () => {
    expect(readRecords(join(dir, "missing.jsonl"))).toEqual([]);
  });

  it("appends one newline-terminated JSON line per record, creating parent dirs", () => {
    const file = join(dir, "nested", "deeper", "log.jsonl");
    appendRecord(file, { a: 1 });
    appendRecord(file, { b: "two" });
    expect(readFileSync(file, "utf8")).toBe('{"a":1}\n{"b":"two"}\n');
    expect(readRecords(file)).toEqual([{ a: 1 }, { b: "two" }]);
  });

  it("ignores a half-written last line and drops it before the next append", () => {
    const file = join(dir, "log.jsonl");
    writeFileSync(file, '{"a":1}\n{"b":2}\n{"c":');
    expect(readRecords(file)).toEqual([{ a: 1 }, { b: 2 }]);

    appendRecord(file, { d: 4 });
    expect(readFileSync(file, "utf8")).toBe('{"a":1}\n{"b":2}\n{"d":4}\n');
    expect(readRecords(file)).toEqual([{ a: 1 }, { b: 2 }, { d: 4 }]);
  });

  it("fails loudly on a corrupt complete line", () => {
    const file = join(dir, "log.jsonl");
    writeFileSync(file, '{"a":1}\nnot json\n{"b":2}\n');
    expect(() => readRecords(file)).toThrow(/line 2/);
  });
});
