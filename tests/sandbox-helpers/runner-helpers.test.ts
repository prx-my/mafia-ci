// The runner's pure parts; no Docker needed.
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  finalOutcomes,
  installArgs,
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
});

describe("installArgs", () => {
  it("installs the package when it is one, plus pytest and requirements files", () => {
    const args = installArgs({ installable: true, requirements: ["requirements-dev.txt", "requirements.txt"] });
    expect(args.slice(0, 2)).toEqual(["sh", "-ec"]);
    expect(args.slice(3)).toEqual(["sh", "-e", ".", "pytest", "-r", "requirements-dev.txt", "-r", "requirements.txt"]);
  });

  it("installs just pytest for a plain test folder", () => {
    expect(installArgs({ installable: false, requirements: [] }).slice(3)).toEqual(["sh", "pytest"]);
  });
});
