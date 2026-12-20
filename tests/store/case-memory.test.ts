import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileMemoryStore } from "@future-agi/omega-memory";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CaseMemory,
  caseSentence,
  provesSomething,
  workspaceIdOf,
  type CaseFact,
} from "../../src/store/case-memory.js";

const REPO_A = "https://github.com/didix21/mdutils";
const REPO_B = "https://github.com/someone/odrepo.git";
const VICTIM = "tests/test_b.py::test_y";

const proven: CaseFact = {
  night: "2026-12-14",
  commit: "2ef859ecc1e4f1a3e24f4150c96f61180bc57ceb",
  victim: VICTIM,
  culprits: ["tests/test_a.py::test_x"],
  leak: "cwd",
  verdict: "repaired",
  gate: "OK",
  pr: "https://github.com/mafia-ci-targets/mdutils/pull/3",
};

/** Every record in the store file, read as an administrator (all scopes and tenants). */
const allRecords = (dir: string) => new FileMemoryStore(join(dir, "case-memory", "memory.json")).list();

describe("CaseMemory", () => {
  let dir: string;
  const quiet = () => undefined;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "mafia-case-memory-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("writes one record in the repo's workspace scope for a proven case, and none for a skipped one", async () => {
    const memory = new CaseMemory(dir, quiet);

    await memory.remember(REPO_A, proven);
    expect(await memory.remember(REPO_A, { ...proven, victim: "tests/test_c.py::test_z", verdict: "skipped: won't install" })).toBeUndefined();
    expect(await memory.remember(REPO_A, { ...proven, victim: "tests/test_d.py::test_w", verdict: "brittle" })).toBeUndefined();

    const records = await allRecords(dir);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      scope: "workspace",
      workspaceId: "didix21/mdutils",
      content: caseSentence(proven),
      metadata: { victim: VICTIM, culprits: proven.culprits, leak: "cwd", verdict: "repaired", gate: "OK", pr: proven.pr },
    });
    expect(records[0]?.content).toContain("breaks tests/test_b.py::test_y by leaving the working directory changed (cwd)");
    expect(records[0]?.content).toContain("Fix approved by SonarQube.");
  });

  it("does not write the same case twice (a resumed case)", async () => {
    const memory = new CaseMemory(dir, quiet);
    await memory.remember(REPO_A, proven);
    await memory.remember(REPO_A, proven);
    expect(await allRecords(dir)).toHaveLength(1);
  });

  it("is recalled by a second store opened on the same dir (a restart)", async () => {
    await new CaseMemory(dir, quiet).remember(REPO_A, proven);

    const known = await new CaseMemory(dir, quiet).recall(REPO_A);

    expect(known).toHaveLength(1);
    expect(known[0]).toMatchObject({ victim: VICTIM, culprits: proven.culprits, verdict: "repaired", gate: "OK", pr: proven.pr });
  });

  it("never recalls repo A's cases for repo B", async () => {
    const memory = new CaseMemory(dir, quiet);
    await memory.remember(REPO_A, proven);
    await memory.remember(REPO_B, { ...proven, victim: "tests/test_odd.py::test_victim" });

    expect((await memory.recall(REPO_B)).map((c) => c.victim)).toEqual(["tests/test_odd.py::test_victim"]);
    expect((await memory.recall(REPO_A)).map((c) => c.victim)).toEqual([VICTIM]);
    expect(await memory.recall("https://github.com/nobody/empty")).toEqual([]);
  });

  it("links a new culprit for the same victim to the old record with contradicts, and recalls the newest", async () => {
    const memory = new CaseMemory(dir, quiet);
    const old = await memory.remember(REPO_A, proven);
    const later = await memory.remember(REPO_A, {
      night: "2026-12-21",
      commit: proven.commit,
      victim: VICTIM,
      culprits: ["tests/test_e.py::test_q"],
      leak: "env",
      verdict: "proven",
      gate: "none",
    });

    const links = await new FileMemoryStore(join(dir, "case-memory", "memory.json")).listLinks();
    expect(links).toEqual([expect.objectContaining({ kind: "contradicts", sourceId: later?.id, targetId: old?.id })]);
    const known = await new CaseMemory(dir, quiet).recall(REPO_A);
    expect(known).toHaveLength(1);
    expect(known[0]).toMatchObject({ culprits: ["tests/test_e.py::test_q"], verdict: "proven", gate: "none", night: "2026-12-21" });
  });

  it("refuses content with a token through the write guard and logs one line", async () => {
    const log = vi.fn();
    const memory = new CaseMemory(dir, log);
    const token = `ghp_${"a1B2".repeat(9)}`;

    const record = await memory.remember(REPO_A, { ...proven, culprits: [`tests/test_a.py::test_x[${token}]`] });

    expect(record).toBeUndefined();
    expect(await allRecords(dir)).toEqual([]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[0]).toMatch(/write guard \(secret\.github-token\)/);
    expect(log.mock.calls[0]?.[0]).not.toContain(token);
  });
});

describe("case memory helpers", () => {
  it("keeps only verdicts that prove something", () => {
    for (const verdict of ["proven", "repaired", "verified-locally:no-gate", "repair-rejected:victim still fails"]) {
      expect(provesSomething(verdict)).toBe(true);
    }
    for (const verdict of ["open", "brittle", "no victims", "skipped: won't install", "inconclusive:no-repro"]) {
      expect(provesSomething(verdict)).toBe(false);
    }
  });

  it("scopes a repo as <owner>/<repo>", () => {
    expect(workspaceIdOf("https://github.com/didix21/mdutils")).toBe("didix21/mdutils");
    expect(workspaceIdOf("https://github.com/someone/odrepo.git/")).toBe("someone/odrepo");
    expect(workspaceIdOf("git@github.com:someone/odrepo.git")).toBe("someone/odrepo");
  });
});
