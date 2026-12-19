import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bin, resolveBin } from "../src/bin.js";

let dir: string;

function tool(path: string, mode = 0o755): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "#!/bin/sh\n");
  chmodSync(path, mode);
  return path;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mafia-bin-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("resolveBin", () => {
  it("returns the first executable match in the fixed directories", () => {
    const first = join(dir, "a");
    const second = join(dir, "b");
    tool(join(first, "docker"), 0o644); // not executable: skipped
    mkdirSync(join(first, "git")); // a directory: skipped
    const docker = tool(join(second, "docker"));
    expect(resolveBin("docker", "MAFIA_DOCKER_BIN", [first, second], {})).toBe(docker);
  });

  it("prefers the environment override", () => {
    const custom = tool(join(dir, "custom", "docker"));
    tool(join(dir, "std", "docker"));
    expect(resolveBin("docker", "MAFIA_DOCKER_BIN", [join(dir, "std")], { MAFIA_DOCKER_BIN: custom })).toBe(custom);
  });

  it("rejects a relative or non-executable override", () => {
    expect(() => resolveBin("docker", "MAFIA_DOCKER_BIN", [], { MAFIA_DOCKER_BIN: "docker" })).toThrow(/absolute path/);
    const plain = tool(join(dir, "docker"), 0o644);
    expect(() => resolveBin("docker", "MAFIA_DOCKER_BIN", [], { MAFIA_DOCKER_BIN: plain })).toThrow(/not an executable/);
  });

  it("names the override variable when nothing is found", () => {
    expect(() => resolveBin("tirion", "MAFIA_TIRION_BIN", [dir], {})).toThrow(/MAFIA_TIRION_BIN/);
  });
});

describe("bin", () => {
  it("resolves git to a stable absolute path", () => {
    const git = bin("git");
    expect(isAbsolute(git)).toBe(true);
    expect(bin("git")).toBe(git);
  });
});
