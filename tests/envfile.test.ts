import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { envFileUpdates, loadEnvFile } from "../src/envfile.js";

describe("envFileUpdates", () => {
  it("adds nothing when there is no file", () => {
    expect(envFileUpdates(undefined, {})).toEqual({});
  });

  it("skips empty values, like the blanks copied from .env.example", () => {
    expect(envFileUpdates("GITHUB_TOKEN=\nSONAR_TOKEN=''\nMAFIA_REPAIR=on\n", {})).toEqual({ MAFIA_REPAIR: "on" });
  });

  it("lets the real environment win", () => {
    expect(envFileUpdates("A=file\nB=file\n", { A: "real", C: "real" })).toEqual({ B: "file" });
  });

  it("treats a variable set to the empty string as set", () => {
    expect(envFileUpdates("A=file\n", { A: "" })).toEqual({});
  });

  it("unquotes quoted values", () => {
    expect(envFileUpdates(`A="two words"\nB='single # not a comment'\n`, {})).toEqual({
      A: "two words",
      B: "single # not a comment",
    });
  });

  it("ignores comment lines and trailing comments", () => {
    expect(envFileUpdates("# a comment\nA=1 # trailing\n# B=2\n", {})).toEqual({ A: "1" });
  });
});

describe("loadEnvFile", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "mafia-envfile-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("leaves the env unchanged when the file is missing", () => {
    const env = { A: "1" };
    expect(loadEnvFile(join(dir, ".env"), env)).toEqual([]);
    expect(env).toEqual({ A: "1" });
  });

  it("sets the new keys on the given env and returns their names", () => {
    const file = join(dir, ".env");
    writeFileSync(file, "A=file\nB=file\nC=\n");
    const env: Record<string, string | undefined> = { A: "real" };
    expect(loadEnvFile(file, env)).toEqual(["B"]);
    expect(env).toEqual({ A: "real", B: "file" });
  });
});
