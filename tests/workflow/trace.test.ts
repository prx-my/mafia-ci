import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CaseSpec, Night } from "../../src/workflow/night.js";
import { tracePath } from "../../src/workflow/trace.js";
import { fakeOdrepo } from "./fake-sandbox.js";

const NIGHT = "2026-12-20";
const SECRET = "sk-fake-trace-secret-0123456789";
let dir: string;
let paths: { stateDir: string; runsDir: string };
const savedHome = process.env.OMEGA_HOME;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mafia-trace-"));
  paths = { stateDir: join(dir, "state"), runsDir: join(dir, "runs") };
  process.env.OMEGA_HOME = join(dir, "omega-home");
  process.env.MAFIA_TRACE_SECRET = SECRET;
});
afterEach(() => {
  if (savedHome === undefined) delete process.env.OMEGA_HOME;
  else process.env.OMEGA_HOME = savedHome;
  delete process.env.MAFIA_TRACE_SECRET;
  rmSync(dir, { recursive: true, force: true });
});

const odrepo: CaseSpec = { caseId: "odrepo", repo: "file:///fixtures/odrepo", commit: "abc123", python: "3.12", mode: "investigate", night: NIGHT };

interface Span {
  traceId: string;
  data: { name: string; spanId: string; parentSpanId?: string; durationMs: number; status: string; attributes: { input?: unknown; output?: unknown } };
}

describe("the night's trace", () => {
  it("writes runs/<night>/trace.jsonl with one span per step that ran, agent calls nested under them, and no env value", async () => {
    const { sandbox } = fakeOdrepo();
    const result = await new Night(paths, { sandbox, model: { env: { MAFIA_TRACE_SECRET: SECRET } } }).start(odrepo);
    expect(result.steps).toEqual(["prepare", "discover", "investigate"]);

    const text = readFileSync(tracePath(paths.runsDir, NIGHT), "utf8");
    const spans = text.trim().split("\n").map((line) => JSON.parse(line) as Span);
    const steps = spans.filter((s) => s.data.name.startsWith("step."));
    expect(steps.map((s) => s.data.name).sort((a, b) => a.localeCompare(b))).toEqual(["step.discover", "step.investigate", "step.prepare"]);
    for (const s of steps) {
      expect(s.data.status).toBe("OK");
      expect(s.data.durationMs).toBeGreaterThanOrEqual(0);
      expect(s.data.attributes.input).toEqual([{ step: s.data.name.slice("step.".length), caseId: "odrepo" }]);
    }
    expect(steps.find((s) => s.data.name === "step.investigate")?.data.attributes.output).toEqual({ verdict: "proven" });

    const byId = new Map(spans.map((s) => [s.data.spanId, s]));
    const agents = spans.filter((s) => s.data.name.startsWith("agent."));
    expect(new Set(agents.map((s) => s.data.name))).toEqual(new Set(["agent.scout", "agent.decideCase", "agent.classifyLeak"]));
    for (const s of agents) {
      expect(byId.get(s.data.parentSpanId ?? "")?.data.name).toMatch(/^step\./);
      expect(s.data.attributes.output).toMatchObject({ costUsd: 0 });
    }

    expect(text).not.toContain(SECRET);
    for (const value of Object.values(process.env)) if (value && value.length >= 12) expect(text).not.toContain(value);
  });
});
