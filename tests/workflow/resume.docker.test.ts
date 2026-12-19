// Needs Docker (colima on the Mac). The plan's resume test against real containers: the CLI
// investigates the odrepo fixture in a child process, is SIGKILLed mid-investigation, and the
// run is resumed from its Omega checkpoint.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runPlugTest } from "../../src/cli.js";
import { prepareRepo } from "../../src/sandbox/runner.js";
import { Night, readRunsLog } from "../../src/workflow/night.js";

const LEAK = "test_a.py::test_leak";
const VICTIM = "test_b.py::test_victim";
const ROOT = join(import.meta.dirname, "..", "..");
const CLI = join(ROOT, "dist", "src", "cli.js");

let root: string;
let source: string;
let commit: string;
let workdir: string;
const saved = { work: process.env.MAFIA_WORK_ROOT, home: process.env.OMEGA_HOME };

beforeAll(async () => {
  execFileSync(process.execPath, [join(ROOT, "node_modules", "typescript", "bin", "tsc"), "-p", join(ROOT, "tsconfig.json")], {
    cwd: ROOT,
    stdio: "inherit",
  });
  mkdirSync(join(homedir(), ".mafia-ci"), { recursive: true });
  root = mkdtempSync(join(homedir(), ".mafia-ci", "test-"));
  process.env.MAFIA_WORK_ROOT = join(root, "work");
  process.env.OMEGA_HOME = join(root, "omega-home");
  source = join(root, "odrepo");
  cpSync(join(ROOT, "tests", "fixtures", "odrepo"), source, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=mafia", "-c", "user.email=mafia@example.invalid", "-c", "commit.gpgsign=false", ...args], {
      cwd: source,
      encoding: "utf8",
    }).trim();
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "odrepo");
  commit = git("rev-parse", "HEAD");
  mkdirSync(join(root, "cases"));
  writeFileSync(join(root, "cases", "odrepo.json"), JSON.stringify({ repo: source, commit, python: "3.12" }));
  // Install once up front, so the kill lands among experiments rather than in the install.
  const prepared = await prepareRepo(source, commit, "3.12");
  expect(prepared.installOk).toBe(true);
  workdir = prepared.workdir;
}, 900_000);

afterAll(() => {
  for (const [key, value] of [["MAFIA_WORK_ROOT", saved.work], ["OMEGA_HOME", saved.home]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (root) rmSync(root, { recursive: true, force: true });
});

describe("resume after SIGKILL (Docker)", () => {
  it("proves test_leak after a kill mid-investigation, with no repeated experiment", async () => {
    const paths = { stateDir: join(root, "state"), runsDir: join(root, "runs") };
    const output: string[] = [];
    const args = ["investigate", "--case", "odrepo", "--cases", join(root, "cases"), "--state", paths.stateDir, "--runs", paths.runsDir];

    const { result, exitCode, killedAt } = await runPlugTest({
      stateDir: paths.stateDir,
      killAfter: 12,
      spawnWorker: () => spawn(process.execPath, [CLI, ...args], { stdio: "inherit", env: process.env }),
      resume: () => new Night(paths, { model: { env: {} } }).resume(),
      out: (line) => output.push(line),
    });

    expect(killedAt).toBeGreaterThanOrEqual(12);
    expect(result.state.verdict).toBe("proven");
    const primary = result.state.investigations?.[result.state.primary ?? -1];
    expect(primary).toMatchObject({ victim: VICTIM, culprits: [LEAK] });
    expect(result.experiments.repeated).toBe(0);
    expect(exitCode).toBe(0);
    const night = result.state.input.night;
    expect(readRunsLog(paths.runsDir, night).some((line) => line.resumed_from === result.resumedFrom)).toBe(true);
    const running = execFileSync("docker", ["ps", "-q", "--filter", `label=mafia-ci.workdir=${workdir}`], { encoding: "utf8" }).trim();
    expect(running).toBe("");
    console.log(output.join("\n"));
  }, 900_000);
});
