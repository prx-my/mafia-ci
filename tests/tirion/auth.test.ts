import { describe, expect, it, vi } from "vitest";
import { readyProvider, repairReady, tirionSignedIn } from "../../src/tirion/auth.js";

/** The shape of `tirion auth status --json` (Tirion 0.5). */
const status = (...entries: { provider: string; status: string }[]) =>
  JSON.stringify({ schema: 1, command: "auth.status", data: { slot: "primary", statuses: entries } });

describe("readyProvider", () => {
  it("names the first provider whose status is ok (a Claude plan sign-in)", () => {
    const json = status(
      { provider: "anthropic", status: "not_configured" },
      { provider: "ollama", status: "disabled" },
      { provider: "claude-plan", status: "ok" },
      { provider: "claude_code", status: "ok" },
    );
    expect(readyProvider(json)).toBe("claude-plan");
  });

  it("is undefined when no provider can send", () => {
    expect(readyProvider(status({ provider: "anthropic", status: "not_configured" }, { provider: "ollama", status: "disabled" }))).toBeUndefined();
  });

  it("is undefined for malformed output", () => {
    expect(readyProvider("not json")).toBeUndefined();
    expect(readyProvider("null")).toBeUndefined();
    expect(readyProvider(JSON.stringify({ data: { statuses: "x" } }))).toBeUndefined();
  });
});

describe("tirionSignedIn", () => {
  it("is undefined when tirion cannot be run", async () => {
    expect(await tirionSignedIn(() => Promise.reject(new Error("tirion not found")))).toBeUndefined();
  });

  it("reads the provider from the status command", async () => {
    expect(await tirionSignedIn(async () => status({ provider: "claude-plan", status: "ok" }))).toBe("claude-plan");
  });
});

describe("repairReady", () => {
  it("needs no ANTHROPIC_API_KEY: a signed-in Tirion is enough", async () => {
    expect(await repairReady({}, async () => "claude-plan")).toBe(true);
  });

  it("is false when Tirion is not signed in, even with ANTHROPIC_API_KEY set", async () => {
    expect(await repairReady({ ANTHROPIC_API_KEY: "sk-ant-test" }, async () => undefined)).toBe(false);
  });

  it("is forced by MAFIA_REPAIR=on without asking Tirion", async () => {
    const signedIn = vi.fn(async () => undefined);
    expect(await repairReady({ MAFIA_REPAIR: "on" }, signedIn)).toBe(true);
    expect(signedIn).not.toHaveBeenCalled();
  });
});
