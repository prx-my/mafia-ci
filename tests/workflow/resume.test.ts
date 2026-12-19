// The pull-the-plug test without Docker: a child process investigates the odrepo fixture
// (fake sandbox), is SIGKILLed mid-investigation, and the run is resumed from its checkpoint.
// tests/workflow/resume.docker.test.ts runs the same against real containers.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recoveryTable, runPlugTest } from "../../src/cli.js";
import { Night, readRunsLog } from "../../src/workflow/night.js";
import { LEAK, VICTIM, fakeOdrepo } from "./fake-sandbox.js";

const ROOT = join(import.meta.dirname, "..", "..");
const WORKER = join(ROOT, "dist", "tests", "workflow", "fake-worker.js");
let dir: string;
const savedHome = process.env.OMEGA_HOME;

beforeAll(() => {
  execFileSync(process.execPath, [join(ROOT, "node_modules", "typescript", "bin", "tsc"), "-p", join(ROOT, "tsconfig.json")], {
    cwd: ROOT,
    stdio: "inherit",
  });
  dir = mkdtempSync(join(tmpdir(), "mafia-resume-"));
  process.env.OMEGA_HOME = join(dir, "omega-home");
}, 180_000);

afterAll(() => {
  if (savedHome === undefined) delete process.env.OMEGA_HOME;
  else process.env.OMEGA_HOME = savedHome;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("resume after SIGKILL", () => {
  it("kills the worker mid-investigation, resumes, proves test_leak and repeats nothing", async () => {
    const paths = { stateDir: join(dir, "state"), runsDir: join(dir, "runs") };
    const output: string[] = [];

    const { result, exitCode, killedAt } = await runPlugTest({
      stateDir: paths.stateDir,
      killAfter: 12,
      spawnWorker: () => spawn(process.execPath, [WORKER, paths.stateDir, paths.runsDir, "150"], { stdio: "ignore" }),
      resume: () => new Night(paths, { sandbox: fakeOdrepo().sandbox, model: { env: {} } }).resume(),
      out: (line) => output.push(line),
    });

    expect(killedAt).toBeGreaterThanOrEqual(12);
    expect(result.status).toBe("succeeded");
    expect(result.state.verdict).toBe("proven");
    const primary = result.state.investigations?.[result.state.primary ?? -1];
    expect(primary).toMatchObject({ victim: VICTIM, culprits: [LEAK] });
    expect(result.experiments.repeated).toBe(0);
    expect(result.experiments.completedAtStart).toBe(killedAt);
    expect(result.experiments.completed).toBeGreaterThan(killedAt);
    expect(exitCode).toBe(0);

    const resumed = readRunsLog(paths.runsDir, "2026-12-20").filter((line) => line.event === "resumed");
    expect(resumed).toHaveLength(1);
    expect(resumed[0]?.resumed_from).toBe(result.resumedFrom);
    expect(output.join("\n")).toContain(recoveryTable(result));
    expect(output.join("\n")).toMatch(/Repeated: 0/);
  }, 120_000);
});
