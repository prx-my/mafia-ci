import { describe, expect, it } from "vitest";
import { byCodeUnits, trimTrailingSlashes } from "../src/strings.js";

describe("trimTrailingSlashes", () => {
  it("drops every trailing slash and nothing else", () => {
    expect(trimTrailingSlashes("a/b///")).toBe("a/b");
    expect(trimTrailingSlashes("a//b")).toBe("a//b");
    expect(trimTrailingSlashes("///")).toBe("");
    expect(trimTrailingSlashes("")).toBe("");
  });

  it("stays linear on long runs of slashes that do not end the string", () => {
    const text = `a${"/".repeat(200_000)}b`;
    expect(trimTrailingSlashes(text)).toBe(text);
    expect(trimTrailingSlashes(`${text}${"/".repeat(200_000)}`)).toBe(text);
  });
});

describe("byCodeUnits", () => {
  it("sorts by UTF-16 code unit, the default Array.prototype.sort order, not by locale", () => {
    const names = ["b.json", "B.json", "a_1.json", "a-1.json", "test_x[2]", "test_x[10]", "Z", "é"];
    expect([...names].sort(byCodeUnits)).toEqual(["B.json", "Z", "a-1.json", "a_1.json", "b.json", "test_x[10]", "test_x[2]", "é"]);
  });
});
