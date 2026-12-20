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
  it("clones under the work root and tags the image by python version and image content", () => {
    expect(workdir.startsWith(join(root, "work"))).toBe(true);
    expect(image).toMatch(/^mafia-py:3\.12-[0-9a-f]{8}$/);
  });

  it("reuses an already prepared workdir", async () => {
    const again = await prepareRepo(source, commit, "3.12");
    // odrepo is a plain test folder: no extras or test requirements files, just pytest-cov.
    expect(again).toEqual({ workdir, image, installOk: true, testDeps: { installed: ["pytest-cov"], failed: [], undeclared: [] } });
  }, 120_000);
});

describe("listTests", () => {
  it("lists every collected node id", async () => {
    const collection = await listTests(workdir, image);
    expect(collection.tests.sort((a, b) => a.localeCompare(b))).toEqual([LEAK, VICTIM, OK, PARAM].sort((a, b) => a.localeCompare(b)));
    expect(collection.notes).toBeUndefined();
  }, 120_000);

  it("falls back to plugin autoload off, ini addopts cleared, when a third-party pytest plugin will not load", async () => {
    // pingouin's case: an installed pytest11 entry point whose module no longer imports.
    writeFileSync(join(source, "broken_plugin.py"), "from py.builtin import _basestring\n");
    writeFileSync(
      join(source, "pyproject.toml"),
      [
        "[build-system]",
        'requires = ["setuptools"]',
        'build-backend = "setuptools.build_meta"',
        "[project]",
        'name = "odrepo-broken-plugin"',
        'version = "0.0.1"',
        "[tool.setuptools]",
        'py-modules = ["broken_plugin"]',
        "[project.entry-points.pytest11]",
        'broken = "broken_plugin"',
        // pingouin's setup.cfg: an addopt that needs a plugin autoload loads (pytest-cov).
        "[tool.pytest.ini_options]",
        'addopts = "--cov"',
        "",
      ].join("\n"),
    );
    git("add", "-A");
    git("commit", "-q", "-m", "broken plugin");
    const broken = await prepareRepo(source, git("rev-parse", "HEAD"), "3.12");
    expect(broken.reason).toBeUndefined();

    const collection = await listTests(broken.workdir, broken.image);
    expect(collection.tests).toContain(VICTIM);
    expect(collection.notes?.[0]).toMatch(/^pytest plugin autoload disabled \(PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 and -o addopts=, -p mafia_runner kept\): Error while loading plugin/);
    const result = await runOrder(broken.workdir, broken.image, [LEAK, VICTIM]);
    expect(result.outcomes).toEqual({ [LEAK]: "passed", [VICTIM]: "failed" });
  }, 900_000);
});

describe("the install fallback chain", () => {
  it("installs requirements only and runs with the package on PYTHONPATH when the package will not build", async () => {
    // pygraph's case: a build backend that cannot build the package (here: neither editable nor a wheel).
    writeFileSync(join(source, "nobuild.py"), "def __getattr__(name):\n    raise AttributeError(name)\n");
    writeFileSync(
      join(source, "pyproject.toml"),
      ['[build-system]', "requires = []", 'build-backend = "nobuild"', 'backend-path = ["."]', ""].join("\n"),
    );
    mkdirSync(join(source, "mylib"), { recursive: true });
    writeFileSync(join(source, "mylib", "__init__.py"), "VALUE = 1\n");
    mkdirSync(join(source, "tests_pkg"), { recursive: true });
    writeFileSync(join(source, "tests_pkg", "test_import.py"), "import mylib\n\n\ndef test_import():\n    assert mylib.VALUE == 1\n");
    git("add", "-A");
    git("commit", "-q", "-m", "unbuildable package");
    const head = git("rev-parse", "HEAD");

    const prepared = await prepareRepo(source, head, "3.12");
    expect(prepared).toMatchObject({ installOk: true, installStep: "requirements-only" });
    const again = await prepareRepo(source, head, "3.12");
    expect(again.installStep).toBe("requirements-only");
    const result = await runOrder(prepared.workdir, prepared.image, ["tests_pkg/test_import.py::test_import"]);
    expect(result.outcomes, result.errorTail).toEqual({ "tests_pkg/test_import.py::test_import": "passed" });
    expect(result.errorTail).toBeUndefined();
  }, 900_000);
});

describe("a repo whose tests will not collect", () => {
  it("returns the collection error and its reason instead of throwing", async () => {
    writeFileSync(join(source, "conftest.py"), "import mafia_missing_test_dependency\n");
    git("add", "-A");
    git("commit", "-q", "-m", "missing test dependency");
    const broken = await prepareRepo(source, git("rev-parse", "HEAD"), "3.12");
    expect(broken.installOk).toBe(true);
    // Neither mapped nor declared by the repo: never fetched from PyPI, and the evidence says so.
    expect(broken.testDeps?.notInstalled).toEqual(["mafia-missing-test-dependency"]);

    const collection = await listTests(broken.workdir, broken.image);
    expect(collection.tests).toEqual([]);
    expect(collection.error?.split("\n")[0]).toMatch(
      /^test collection failed \(exit \d\): ModuleNotFoundError: No module named 'mafia_missing_test_dependency'$/,
    );
    git("rm", "-q", "conftest.py");
    git("commit", "-q", "-m", "drop the missing test dependency");
  }, 900_000);
});

describe("a package versioned by setuptools-scm without git metadata, with an undeclared test dependency", () => {
  it("installs editable with the pretend version and installs the missing module before collection", async () => {
    // proxy.py's and typeguard's case: setuptools-scm finds no .git (none in the package dir,
    // and it does not search parents); the conftest imports a module nothing declares (PyYAML).
    const pkg = join(source, "scmpkg");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(
      join(pkg, "pyproject.toml"),
      [
        "[build-system]",
        'requires = ["setuptools>=64", "setuptools-scm>=8"]',
        'build-backend = "setuptools.build_meta"',
        "[project]",
        'name = "scmpkg"',
        'dynamic = ["version"]',
        "[tool.setuptools]",
        'py-modules = ["scmpkg"]',
        "[tool.setuptools_scm]",
        "",
      ].join("\n"),
    );
    writeFileSync(join(pkg, "scmpkg.py"), "VALUE = 1\n");
    writeFileSync(join(pkg, "conftest.py"), "import yaml  # noqa: F401\n");
    writeFileSync(join(pkg, "test_scm.py"), "import scmpkg\n\n\ndef test_value():\n    assert scmpkg.VALUE == 1\n");
    git("add", "-A");
    git("commit", "-q", "-m", "setuptools-scm package");

    const prepared = await prepareRepo(source, git("rev-parse", "HEAD"), "3.12", "scmpkg");
    expect(prepared.reason).toBeUndefined();
    expect(prepared).toMatchObject({ installOk: true, installStep: "editable" });
    expect(prepared.testDeps?.installed).toContain("PyYAML for the missing module yaml");

    const { tests, error } = await listTests(prepared.workdir, prepared.image, "scmpkg");
    expect(error).toBeUndefined();
    expect(tests).toEqual(["scmpkg/test_scm.py::test_value"]);
    git("rm", "-rq", "scmpkg");
    git("commit", "-q", "-m", "drop the setuptools-scm package");
  }, 900_000);
});

describe("a monorepo case's subdir", () => {
  it("installs, collects and runs from the subdir, with node ids relative to the repo root", async () => {
    cpSync(join(import.meta.dirname, "..", "fixtures", "odrepo"), join(source, "sdk", "python"), { recursive: true });
    git("add", "-A");
    git("commit", "-q", "-m", "monorepo layout");
    const sub = await prepareRepo(source, git("rev-parse", "HEAD"), "3.12", "sdk/python");
    expect(sub.reason).toBeUndefined();

    const { tests } = await listTests(sub.workdir, sub.image, "sdk/python");
    expect(tests.sort((a, b) => a.localeCompare(b))).toEqual([LEAK, VICTIM, OK, PARAM].map((id) => `sdk/python/${id}`).sort((a, b) => a.localeCompare(b)));
    const result = await runOrder(sub.workdir, sub.image, [`sdk/python/${LEAK}`, `sdk/python/${VICTIM}`], "sdk/python");
    expect(result.outcomes).toEqual({ [`sdk/python/${LEAK}`]: "passed", [`sdk/python/${VICTIM}`]: "failed" });
  }, 900_000);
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
