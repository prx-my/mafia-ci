import { describe, expect, it } from "vitest";
import { FileDurableRunStore } from "@future-agi/omega-core";

describe("omega-core", () => {
  it("exports FileDurableRunStore as a constructor", () => {
    expect(typeof FileDurableRunStore).toBe("function");
  });
});
