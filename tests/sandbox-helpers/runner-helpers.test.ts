// The runner's pure parts; no Docker needed.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkSubdir,
  containerWorkdir,
  errorTail,
  finalOutcomes,
  installArgs,
  installEnv,
  installFailureReason,
  installNote,
  installStepFromLog,
  pluginLoadError,
  withPluginFallback,
  parseResultLines,
  pytestRunArgs,
  requirementsFiles,
  workRoot,
  workdirName,
} from "../../src/sandbox/runner.js";

const saved = process.env.MAFIA_WORK_ROOT;
afterEach(() => {
  if (saved === undefined) delete process.env.MAFIA_WORK_ROOT;
  else process.env.MAFIA_WORK_ROOT = saved;
});

describe("workRoot", () => {
  it("defaults to ~/.mafia-ci/work", () => {
    delete process.env.MAFIA_WORK_ROOT;
    expect(workRoot()).toBe(join(homedir(), ".mafia-ci", "work"));
  });

  it("is overridden by MAFIA_WORK_ROOT", () => {
    process.env.MAFIA_WORK_ROOT = "/tmp/elsewhere";
    expect(workRoot()).toBe("/tmp/elsewhere");
  });
});

describe("workdirName", () => {
  it("is stable and differs by url, commit and python", () => {
    const a = workdirName("https://github.com/didix21/mdutils.git", "2ef859e", "3.12");
    expect(a).toBe(workdirName("https://github.com/didix21/mdutils.git", "2ef859e", "3.12"));
    expect(a).toMatch(/^mdutils-[0-9a-f]{8}-2ef859e-py3\.12$/);
    expect(a).not.toBe(workdirName("https://github.com/other/mdutils.git", "2ef859e", "3.12"));
    expect(a).not.toBe(workdirName("https://github.com/didix21/mdutils.git", "5a70128", "3.12"));
    expect(a).not.toBe(workdirName("https://github.com/didix21/mdutils.git", "2ef859e", "3.11"));
  });

  it("ignores trailing slashes and falls back to repo for an empty name", () => {
    expect(workdirName("https://github.com/didix21/mdutils.git///", "2ef859e", "3.12")).toMatch(/^mdutils-/);
    expect(workdirName("https://github.com/didix21/mdutils/", "2ef859e", "3.12")).toMatch(/^mdutils-/);
    expect(workdirName("///", "2ef859e", "3.12")).toMatch(/^repo-/);
  });
});

describe("requirementsFiles", () => {
  it("keeps requirements*.txt in code unit order, as the default sort did", () => {
    const entries = ["requirements.txt", "setup.py", "requirements_b.txt", "requirements-dev.txt", "requirements-Z.txt", "requirements.in"];
    expect(requirementsFiles(entries)).toEqual(["requirements-Z.txt", "requirements-dev.txt", "requirements.txt", "requirements_b.txt"]);
  });
});

/** pingouin's collection log from the 2026-12-20 smoke night. */
const PINGOUIN_LOG = [
  "Traceback (most recent call last):",
  'Error while loading plugin "pytest11".',
  ".venv/lib/python3.12/site-packages/pytest_travis_fold.py:16: in <module>",
  "    from py.builtin import _basestring",
  "E   ModuleNotFoundError: No module named 'py.builtin'; 'py' is not a package",
].join("\n");

describe("pluginLoadError", () => {
  it("finds pytest's plugin load failure in a log", () => {
    expect(pluginLoadError(PINGOUIN_LOG)).toBe('Error while loading plugin "pytest11".');
    expect(pluginLoadError("collected 4 items\n")).toBeUndefined();
  });
});

describe("withPluginFallback", () => {
  let workdir: string;
  beforeEach(() => {
    workdir = mkdtempSync(join(tmpdir(), "mafia-fallback-"));
  });
  afterEach(() => rmSync(workdir, { recursive: true, force: true }));

  /** A pytest run that fails to load third-party plugins unless their autoload is off. */
  function attempts() {
    const envs: string[][] = [];
    const args: string[][] = [];
    const attempt = async (env: string[], pytestArgs: string[]) => {
      envs.push(env);
      args.push(pytestArgs);
      const logPath = join(workdir, `log-${envs.length}.txt`);
      const off = env.includes("PYTEST_DISABLE_PLUGIN_AUTOLOAD=1");
      writeFileSync(logPath, off ? "collected 4 items\n" : PINGOUIN_LOG);
      return { value: off ? "ok" : "broken", failed: !off, logPath };
    };
    return { envs, args, attempt };
  }

  it("retries once with plugin autoload off and ini addopts cleared, keeps that for later runs and says why", async () => {
    const { envs, args, attempt } = attempts();

    const first = await withPluginFallback(workdir, attempt);
    expect(first.value).toBe("ok");
    expect(envs).toEqual([[], ["PYTEST_DISABLE_PLUGIN_AUTOLOAD=1"]]);
    // pingouin's setup.cfg addopts name --cov, which needs the pytest-cov plugin autoload just turned off.
    expect(args).toEqual([[], ["-o", "addopts="]]);
    expect(first.fallback).toBe(
      'pytest plugin autoload disabled (PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 and -o addopts=, -p mafia_runner kept): Error while loading plugin "pytest11".',
    );
    expect(readFileSync(join(workdir, "log-1.txt"), "utf8")).toContain("retrying with PYTEST_DISABLE_PLUGIN_AUTOLOAD=1");

    const second = await withPluginFallback(workdir, attempt);
    expect(second).toEqual({ value: "ok", fallback: first.fallback });
    expect(envs).toHaveLength(3);
    expect(envs[2]).toEqual(["PYTEST_DISABLE_PLUGIN_AUTOLOAD=1"]);
    expect(args[2]).toEqual(["-o", "addopts="]);
  });

  it("does not retry a failure that is not a plugin load error, nor a run that worked", async () => {
    const envs: string[][] = [];
    const logPath = join(workdir, "log.txt");
    writeFileSync(logPath, "E   AssertionError\n");
    const failed = await withPluginFallback(workdir, async (env) => (envs.push(env), { value: 1, failed: true, logPath }));
    const passed = await withPluginFallback(workdir, async (env) => (envs.push(env), { value: 2, failed: false, logPath }));
    expect([failed, passed]).toEqual([{ value: 1 }, { value: 2 }]);
    expect(envs).toEqual([[], []]);
  });
});

describe("installFailureReason", () => {
  it("names the exit code and the first error line, then the log's last 20 lines", () => {
    const log = [
      ...Array.from({ length: 30 }, (_, i) => `Resolved line ${i}`),
      "  × No solution found when resolving dependencies:",
      "  ╰─▶ Because python-telegram-bot==5.0 was not found, we can conclude ...",
      "error: the build backend returned an error",
    ].join("\n");
    const reason = installFailureReason(1, `${log}\n`);
    const [head, ...rest] = reason.split("\n");
    expect(head).toBe("install failed (exit 1): × No solution found when resolving dependencies:");
    expect(rest[0]).toBe("--- last 20 lines of the install log ---");
    expect(rest.slice(1)).toEqual(log.split("\n").slice(-20));
  });

  it("still says why with no error line or an empty log", () => {
    expect(installFailureReason(2, "just output\n").split("\n")[0]).toBe("install failed (exit 2)");
    expect(installFailureReason(1, "")).toBe("install failed (exit 1): the install log is empty");
  });
});

describe("parseResultLines", () => {
  it("lets a later line win and ignores a truncated last line", () => {
    const text =
      '{"nodeid":"t.py::a","outcome":"passed"}\n' +
      '{"nodeid":"t.py::a","outcome":"error"}\n' +
      '{"nodeid":"t.py::b[x y-1]","outcome":"failed"}\n' +
      '{"nodeid":"t.py::c","outc';
    expect(parseResultLines(text)).toEqual({ "t.py::a": "error", "t.py::b[x y-1]": "failed" });
  });

  it("drops unknown outcomes", () => {
    expect(parseResultLines('{"nodeid":"t.py::a","outcome":"weird"}\n')).toEqual({});
  });
});

describe("finalOutcomes", () => {
  it("keeps the order's ids only, in order", () => {
    const out = finalOutcomes(["b", "a"], { a: "passed", b: "failed", z: "passed" }, false);
    expect(Object.keys(out)).toEqual(["b", "a"]);
    expect(out).toEqual({ b: "failed", a: "passed" });
  });

  it("marks unreported tests timeout after a timeout, error otherwise", () => {
    expect(finalOutcomes(["a", "b"], { a: "passed" }, true)).toEqual({ a: "passed", b: "timeout" });
    expect(finalOutcomes(["a", "b"], { a: "passed" }, false)).toEqual({ a: "passed", b: "error" });
  });
});

describe("pytestRunArgs", () => {
  it("collects only the order's files and disables reordering plugins", () => {
    const args = pytestRunArgs(["t/x.py::a", "t/y.py::C::b[p q]", "t/x.py::c"], "/work/.mafia/runs/r1");
    expect(args.slice(0, 3)).toEqual(["/work/.venv/bin/python", "-m", "pytest"]);
    for (const flag of ["-q", "--rootdir=/work", "--continue-on-collection-errors"]) expect(args).toContain(flag);
    expect(args.join(" ")).toContain("-p mafia_runner -p no:randomly -p no:cacheprovider");
    expect(args).toContain("/work/.mafia/runs/r1/order.json");
    expect(args).toContain("/work/.mafia/runs/r1/result.jsonl");
    expect(args.slice(-2)).toEqual(["t/x.py", "t/y.py"]);
  });

  it("puts extra pytest options (the fallback's -o addopts=) before the files", () => {
    const args = pytestRunArgs(["t/x.py::a"], "/work/.mafia/runs/r1", undefined, ["-o", "addopts="]);
    expect(args.slice(-3)).toEqual(["-o", "addopts=", "t/x.py"]);
  });

  it("names the files by their path under the mount when pytest runs from a subdirectory", () => {
    const args = pytestRunArgs(["sdks/python/a_test.py::t"], "/work/.mafia/runs/r1", "sdks/python");
    expect(args).toContain("--rootdir=/work");
    expect(args.at(-1)).toBe("/work/sdks/python/a_test.py");
  });
});

describe("checkSubdir", () => {
  it("accepts a relative path inside the repo and refuses anything else", () => {
    expect(checkSubdir("sdks/python")).toBe("sdks/python");
    expect(checkSubdir("sdks/python/")).toBe("sdks/python");
    for (const bad of ["", "/abs", "../up", "a/../../b", "a//b", "a b", "a,b", "."]) {
      expect(() => checkSubdir(bad), bad).toThrow(/subdir/);
    }
  });

  it("is where pytest and the install run inside the container", () => {
    expect(containerWorkdir(undefined)).toBe("/work");
    expect(containerWorkdir("sdks/python")).toBe("/work/sdks/python");
  });
});

describe("installArgs", () => {
  let bin: string;
  beforeEach(() => {
    bin = mkdtempSync(join(tmpdir(), "mafia-uv-"));
  });
  afterEach(() => rmSync(bin, { recursive: true, force: true }));

  /**
   * Runs the install script on the host with a fake `uv` that logs its arguments and fails
   * `uv pip install` whose arguments match `fails` (a grep -E pattern).
   */
  function install(repo: { installable: boolean; requirements: string[] }, fails = "^$") {
    writeFileSync(
      join(bin, "uv"),
      `#!/bin/sh\necho "uv $*" >> "${join(bin, "calls.txt")}"\n` +
        `if [ "$1" = pip ] && echo "$*" | grep -Eq -- '${fails}'; then echo "  × build failed"; exit 1; fi\n`,
    );
    chmodSync(join(bin, "uv"), 0o755);
    const [cmd, ...args] = installArgs(repo);
    const run = spawnSync(cmd as string, args, { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8" });
    const calls = readFileSync(join(bin, "calls.txt"), "utf8").trimEnd().split("\n");
    return { code: run.status, log: run.stdout, step: installStepFromLog(run.stdout), calls };
  }

  const PIP = "uv pip install --quiet --python /work/.venv/bin/python";

  it("installs the package editable, plus pytest and requirements files", () => {
    const result = install({ installable: true, requirements: ["requirements-dev.txt", "requirements.txt"] });
    expect(result.code).toBe(0);
    expect(result.step).toBe("editable");
    expect(result.calls).toEqual([
      "uv venv --quiet --python /usr/local/bin/python3 /work/.venv",
      `${PIP} -e . pytest -r requirements-dev.txt -r requirements.txt`,
    ]);
  });

  it("falls back to a non-editable install when the build backend cannot build editable (pygraph)", () => {
    const result = install({ installable: true, requirements: ["requirements.txt"] }, " -e \\. ");
    expect(result.code).toBe(0);
    expect(result.step).toBe("non-editable");
    expect(result.calls.slice(1)).toEqual([`${PIP} -e . pytest -r requirements.txt`, `${PIP} . pytest -r requirements.txt`]);
  });

  it("falls back to the requirements files only when the package will not build at all", () => {
    const result = install({ installable: true, requirements: ["requirements.txt"] }, " \\. pytest");
    expect(result.code).toBe(0);
    expect(result.step).toBe("requirements-only");
    expect(result.calls.at(-1)).toBe(`${PIP} pytest -r requirements.txt`);
  });

  it("fails when every step fails, keeping the first step's error in the log", () => {
    const result = install({ installable: true, requirements: [] }, "pytest");
    expect(result.code).not.toBe(0);
    expect(result.step).toBeUndefined();
    expect(result.calls).toHaveLength(4);
    expect(installFailureReason(result.code, result.log).split("\n")[0]).toBe("install failed (exit 1): × build failed");
  });

  it("installs just pytest and requirements for a plain test folder, with no package step", () => {
    const result = install({ installable: false, requirements: [] });
    expect(result.code).toBe(0);
    expect(result.step).toBe("requirements-only");
    expect(result.calls.slice(1)).toEqual([`${PIP} pytest`]);
  });
});

describe("install steps", () => {
  it("reads the step that worked from the install log", () => {
    expect(installStepFromLog("x\n[mafia-ci] install step ok: non-editable\n")).toBe("non-editable");
    expect(installStepFromLog("[mafia-ci] install step ok: bogus\n")).toBeUndefined();
    expect(installStepFromLog("")).toBeUndefined();
  });

  it("puts the package on PYTHONPATH only when it was not installed", () => {
    expect(installEnv("editable", undefined)).toEqual([]);
    expect(installEnv("non-editable", undefined)).toEqual([]);
    expect(installEnv(undefined, undefined)).toEqual([]);
    // The image's PYTHONPATH=/opt/mafia (our plugin) must stay, or `-p mafia_runner` cannot import.
    expect(installEnv("requirements-only", undefined)).toEqual(["PYTHONPATH=/opt/mafia:/work"]);
    expect(installEnv("requirements-only", "sdks/python")).toEqual(["PYTHONPATH=/opt/mafia:/work/sdks/python"]);
  });
});

describe("errorTail", () => {
  const log = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n") + "\nImportError: Error importing plugin \"mafia_runner\"\n";

  it("keeps the container output's last 20 lines when a test ended in error", () => {
    const tail = errorTail({ "t.py::a": "passed", "t.py::b": "error" }, log);
    expect(tail?.split("\n")).toHaveLength(20);
    expect(tail?.split("\n").at(-1)).toBe('ImportError: Error importing plugin "mafia_runner"');
  });

  it("is undefined without an error outcome, and says so for an empty log", () => {
    expect(errorTail({ "t.py::a": "failed", "t.py::b": "timeout" }, log)).toBeUndefined();
    expect(errorTail({ "t.py::a": "error" }, "  \n")).toBe("(the container printed nothing)");
  });

  it("says which step installed the package, for the case evidence", () => {
    expect(installNote("editable")).toBe("install: editable (uv pip install -e .)");
    expect(installNote("non-editable")).toBe("install: non-editable (uv pip install .), after the editable install failed");
    expect(installNote("requirements-only")).toBe(
      "install: requirements files only, with the package on PYTHONPATH at run time, after the editable and non-editable installs failed",
    );
  });
});
