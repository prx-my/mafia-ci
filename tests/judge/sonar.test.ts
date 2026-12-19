import { describe, expect, it } from "vitest";
import { GATE_POLL_MS, waitForGate, type SonarDeps } from "../../src/judge/sonar.js";

/** A fake clock, sleep and fetch that serve `statuses` in turn (a number is an HTTP error code). */
function fakeSonar(statuses: (string | number)[]) {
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
      const s = statuses[Math.min(i++, statuses.length - 1)] as string | number;
      if (typeof s === "number") return new Response("{}", { status: s });
      return new Response(JSON.stringify({ projectStatus: { status: s } }), { status: 200 });
    }) as unknown as typeof fetch,
  };
  return { deps, urls, sleeps, headers };
}

describe("waitForGate", () => {
  it("polls project_status for the PR every 20 s until the gate is OK", async () => {
    const f = fakeSonar([404, "NONE", "OK"]);
    expect(await waitForGate("prx-my_mdutils-mafia", 12, 900_000, f.deps)).toBe("OK");
    expect(f.urls).toHaveLength(3);
    expect(f.urls[0]).toBe(
      "https://sonarcloud.io/api/qualitygates/project_status?projectKey=prx-my_mdutils-mafia&pullRequest=12",
    );
    expect(f.sleeps).toEqual([GATE_POLL_MS, GATE_POLL_MS]);
    expect(GATE_POLL_MS).toBe(20_000);
    expect(f.headers[0]).toEqual({ Authorization: "Bearer tok" });
  });

  it("returns ERROR as soon as the gate fails", async () => {
    const f = fakeSonar(["ERROR"]);
    expect(await waitForGate("p", 1, 900_000, f.deps)).toBe("ERROR");
    expect(f.sleeps).toEqual([]);
  });

  it("returns NONE when no gate result arrives before the timeout", async () => {
    const f = fakeSonar([404]);
    expect(await waitForGate("p", 1, 60_000, f.deps)).toBe("NONE");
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
    expect(await waitForGate("p", 1, 900_000, f.deps)).toBe("OK");
  });

  it("throws on an authorisation failure instead of reporting a gate result", async () => {
    const f = fakeSonar([401]);
    await expect(waitForGate("p", 1, 900_000, f.deps)).rejects.toThrow(/401/);
  });
});
