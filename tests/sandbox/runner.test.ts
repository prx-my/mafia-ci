// Needs Docker (colima on the Mac). The work root must sit under the home directory,
// because colima shares only that with its VM.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listTests, prepareRepo, runOrder } from "../../src/sandbox/runner.js";

const LEAK = "test_a.py::test_leak";
const VICTIM = "test_b.py::test_victim";
const OK = "test_c.py::test_ok";
const PARAM = "test_d.py::test_param[a b-1]";
const HANG = "test_hang.py::test_forever";

let root: string;
let source: string;
let commit: string;
let hangCommit: string;
let workdir: string;
let image: string;
const savedWorkRoot = process.env.MAFIA_WORK_ROOT;

function git(...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.name=mafia", "-c", "user.email=mafia@example.invalid", "-c", "commit.gpgsign=false", ...args],
    { cwd: source, encoding: "utf8" },
  ).trim();
}

beforeAll(async () => {
  mkdirSync(join(homedir(), ".mafia-ci"), { recursive: true });
  root = mkdtempSync(join(homedir(), ".mafia-ci", "test-"));
  process.env.MAFIA_WORK_ROOT = join(root, "work");
  source = join(root, "odrepo");
  cpSync(join(import.meta.dirname, "..", "fixtures", "odrepo"), source, { recursive: true });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "odrepo");
  commit = git("rev-parse", "HEAD");
  // A second commit with a test that never ends, so odrepo itself stays 4 files.
  writeFileSync(
    join(source, "test_hang.py"),
    "import threading\n\n\ndef test_forever():\n    threading.Event().wait()\n",
  );
  git("add", "-A");
  git("commit", "-q", "-m", "hang");
  hangCommit = git("rev-parse", "HEAD");

  const prepared = await prepareRepo(source, commit, "3.12");
  expect(prepared.reason).toBeUndefined();
  expect(prepared.installOk).toBe(true);
  workdir = prepared.workdir;
  image = prepared.image;
}, 900_000);

afterAll(() => {
  if (savedWorkRoot === undefined) delete process.env.MAFIA_WORK_ROOT;
  else process.env.MAFIA_WORK_ROOT = savedWorkRoot;
  if (root) rmSync(root, { recursive: true, force: true });
});

describe("prepareRepo", () => {
  it("clones under the work root and tags the image by python version", () => {
    expect(workdir.startsWith(join(root, "work"))).toBe(true);
    expect(image).toBe("mafia-py:3.12");
  });

  it("reuses an already prepared workdir", async () => {
    const again = await prepareRepo(source, commit, "3.12");
    expect(again).toEqual({ workdir, image, installOk: true });
  }, 120_000);
});

describe("listTests", () => {
  it("lists every collected node id", async () => {
    expect((await listTests(workdir, image)).sort()).toEqual([LEAK, VICTIM, OK, PARAM].sort());
  }, 120_000);
});

describe("runOrder", () => {
  it("runs the victim alone: passed", async () => {
    const result = await runOrder(workdir, image, [VICTIM]);
    expect(result.outcomes).toEqual({ [VICTIM]: "passed" });
    expect(result.durationMs).toBeGreaterThan(0);
    expect(result.logPath).toContain(workdir);
  }, 150_000);

  it("runs the culprit first: the victim fails", async () => {
    const result = await runOrder(workdir, image, [LEAK, VICTIM]);
    expect(result.outcomes).toEqual({ [LEAK]: "passed", [VICTIM]: "failed" });
  }, 150_000);

  it("runs the reverse order: both pass", async () => {
    const result = await runOrder(workdir, image, [VICTIM, LEAK]);
    expect(result.outcomes).toEqual({ [VICTIM]: "passed", [LEAK]: "passed" });
  }, 150_000);

  it("round-trips a parametrize id with a space (Review Focus 1)", async () => {
    const result = await runOrder(workdir, image, [PARAM]);
    expect(result.outcomes).toEqual({ [PARAM]: "passed" });
  }, 150_000);

  it("times out a hanging test, kills its container and keeps finished results (Review Focus 2)", async () => {
    const hang = await prepareRepo(source, hangCommit, "3.12");
    expect(hang.installOk).toBe(true);
    const started = Date.now();
    const result = await runOrder(hang.workdir, hang.image, [OK, HANG]);
    expect(Date.now() - started).toBeLessThan(130_000);
    expect(result.outcomes).toEqual({ [OK]: "passed", [HANG]: "timeout" });
    const running = execFileSync(
      "docker",
      ["ps", "-q", "--filter", `label=mafia-ci.workdir=${hang.workdir}`],
      { encoding: "utf8" },
    ).trim();
    expect(running).toBe("");
  }, 600_000);
});
