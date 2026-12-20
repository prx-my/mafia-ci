import { describe, expect, it } from "vitest";
import { GATE_POLL_MS, sameSha, waitForGate, type SonarDeps } from "../../src/judge/sonar.js";

const SHA = "3f786850e387550fdab836ed7e6dc881de23001b";
const OTHER_SHA = "89e6c98d92887913cadf06b2adb97f26cde4849b";

/** One `project_pull_requests/list` entry. */
interface Entry {
  key: string;
  sha?: string;
  gate?: string;
}

/** The list body: a string is PR 12's (or 1's) gate on `SHA`; an array lists entries as given. */
function listBody(s: string | Entry[]): string {
  const entries: Entry[] = typeof s === "string" ? [{ key: "12", sha: SHA, gate: s }, { key: "1", sha: SHA, gate: s }] : s;
  return JSON.stringify({
    pullRequests: entries.map((e) => ({
      key: e.key,
      title: `PR ${e.key}`,
      ...(e.sha ? { commit: { sha: e.sha } } : {}),
      ...(e.gate ? { status: { qualityGateStatus: e.gate } } : {}),
    })),
  });
}

/** A fake clock, sleep and fetch that serve `statuses` in turn (a number is an HTTP error code). */
function fakeSonar(statuses: (string | number | Entry[])[]) {
  let clock = 0;
  const urls: string[] = [];
  const sleeps: number[] = [];
  const headers: (Record<string, string> | undefined)[] = [];
  let i = 0;
  const deps: SonarDeps = {
    token: "tok",
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    fetch: (async (url: string, init?: { headers?: Record<string, string> }) => {
      urls.push(url);
      headers.push(init?.headers);
      const s = statuses[Math.min(i++, statuses.length - 1)] as string | number | Entry[];
      if (typeof s === "number") return new Response("{}", { status: s });
      return new Response(listBody(s), { status: 200 });
    }) as unknown as typeof fetch,
  };
  return { deps, urls, sleeps, headers };
}

describe("waitForGate", () => {
  it("polls the project's PR analyses every 20 s until the gate is OK", async () => {
    const f = fakeSonar([404, "NONE", "OK"]);
    expect(await waitForGate("prx-my_mdutils-mafia", 12, SHA, 900_000, f.deps)).toBe("OK");
    expect(f.urls).toHaveLength(3);
    expect(f.urls[0]).toBe("https://sonarcloud.io/api/project_pull_requests/list?project=prx-my_mdutils-mafia");
    expect(f.sleeps).toEqual([GATE_POLL_MS, GATE_POLL_MS]);
    expect(GATE_POLL_MS).toBe(20_000);
    expect(f.headers[0]).toEqual({ Authorization: "Bearer tok" });
  });

  it("returns ERROR as soon as the gate fails", async () => {
    const f = fakeSonar(["ERROR"]);
    expect(await waitForGate("p", 1, SHA, 900_000, f.deps)).toBe("ERROR");
    expect(f.sleeps).toEqual([]);
  });

  it("returns NONE when no gate result arrives before the timeout", async () => {
    const f = fakeSonar([404]);
    expect(await waitForGate("p", 1, SHA, 60_000, f.deps)).toBe("NONE");
    expect(f.urls.length).toBe(4); // t = 0, 20, 40, 60 s
  });

  it("treats a network error as pending", async () => {
    const f = fakeSonar(["OK"]);
    const real = f.deps.fetch as typeof fetch;
    let first = true;
    f.deps.fetch = (async (...args: Parameters<typeof fetch>) => {
      if (first) {
        first = false;
        throw new TypeError("fetch failed");
      }
      return real(...args);
    }) as typeof fetch;
    expect(await waitForGate("p", 1, SHA, 900_000, f.deps)).toBe("OK");
  });

  it("throws on an authorisation failure instead of reporting a gate result", async () => {
    const f = fakeSonar([401]);
    await expect(waitForGate("p", 1, SHA, 900_000, f.deps)).rejects.toThrow(/401/);
  });
});

describe("waitForGate ties the gate to the PR's commit", () => {
  it("accepts the gate of the PR's analysis for the expected commit", async () => {
    const f = fakeSonar([[{ key: "7", sha: OTHER_SHA, gate: "ERROR" }, { key: "12", sha: SHA, gate: "OK" }]]);
    expect(await waitForGate("p", 12, SHA, 900_000, f.deps)).toBe("OK");
    expect(f.sleeps).toEqual([]);
  });

  it("keeps a stale OK for another commit pending, then times out as NONE", async () => {
    const f = fakeSonar([[{ key: "12", sha: OTHER_SHA, gate: "OK" }]]);
    expect(await waitForGate("p", 12, SHA, 60_000, f.deps)).toBe("NONE");
    expect(f.urls).toHaveLength(4); // t = 0, 20, 40, 60 s
  });

  it("takes the result once the new commit's analysis arrives", async () => {
    const f = fakeSonar([[{ key: "12", sha: OTHER_SHA, gate: "OK" }], [{ key: "12", sha: SHA, gate: "ERROR" }]]);
    expect(await waitForGate("p", 12, SHA, 900_000, f.deps)).toBe("ERROR");
    expect(f.sleeps).toEqual([GATE_POLL_MS]);
  });

  it("keeps a missing PR entry (or one without a commit) pending", async () => {
    const missing = fakeSonar([[{ key: "7", sha: SHA, gate: "OK" }]]);
    expect(await waitForGate("p", 12, SHA, 40_000, missing.deps)).toBe("NONE");
    expect(missing.urls).toHaveLength(3);
    const noCommit = fakeSonar([[{ key: "12", gate: "OK" }]]);
    expect(await waitForGate("p", 12, SHA, 0, noCommit.deps)).toBe("NONE");
  });

  it("compares shas case-insensitively", async () => {
    const f = fakeSonar([[{ key: "12", sha: SHA.toUpperCase(), gate: "OK" }]]);
    expect(await waitForGate("p", 12, SHA, 0, f.deps)).toBe("OK");
  });

  it("needs the full sha: a prefix of another commit does not match", async () => {
    const prefix = fakeSonar([[{ key: "12", sha: SHA, gate: "OK" }]]);
    expect(await waitForGate("p", 12, SHA.slice(0, 7), 0, prefix.deps)).toBe("NONE");
    const longer = fakeSonar([[{ key: "12", sha: SHA.slice(0, 7), gate: "OK" }]]);
    expect(await waitForGate("p", 12, SHA, 0, longer.deps)).toBe("NONE");
    expect(sameSha(SHA, SHA.toUpperCase())).toBe(true);
    expect(sameSha("", "")).toBe(false);
  });
});
