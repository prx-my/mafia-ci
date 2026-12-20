import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildBrief, doctor, type DoctorCase } from "../../src/agents/doctor.js";
import { EffectJournal } from "../../src/store/effects.js";
import type { TirionExec, TirionTask } from "../../src/tirion/worker.js";

const CULPRIT = "tests/test_fileutils/test_fileutils.py::TestMarkdownFile::test_create_file";
const VICTIM = "tests/test_mdutils.py::TestMdUtils::test_new_header";

let dir: string;
let journal: EffectJournal;

function caseRecord(overrides: Partial<DoctorCase> = {}): DoctorCase {
  return {
    caseId: "mdutils",
    attempt: 1,
    worktree: join(dir, "wt"),
    victim: VICTIM,
    culprits: [CULPRIT],
    accomplices: ["tests/test_fileutils/test_fileutils.py::TestMarkdownFile::test_read"],
    evidence: [
      { label: "alone", order: [VICTIM], result: "0/5 failed" },
      { label: "culprit→victim", order: [CULPRIT, VICTIM], result: "5/5 failed" },
      { label: "reverse", order: [VICTIM, CULPRIT], result: "0/5 failed" },
    ],
    leak: "cwd",
    leakExplanation: "chdir into a deleted temporary directory",
    allowedPaths: ["tests/test_fileutils/test_fileutils.py"],
    ...overrides,
  };
}

/** A fake exec that records the task and reports a retryable exit, so no worktree is needed. */
function capturingExec() {
  const calls: TirionTask[] = [];
  const exec: TirionExec = async (t) => {
    calls.push(t);
    return 75;
  };
  return { exec, calls };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mafia-doctor-"));
  journal = new EffectJournal(join(dir, "state", "effects.jsonl"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("buildBrief", () => {
  it("names the victim, culprits, accomplices, evidence, leak and the cleanup-only rule", () => {
    const brief = buildBrief(caseRecord());

    expect(brief).toContain(VICTIM);
    expect(brief).toContain(CULPRIT);
    expect(brief).toContain("TestMarkdownFile::test_read");
    expect(brief).toMatch(/culprit→victim \| .*test_create_file → .*test_new_header \| 5\/5 failed/);
    expect(brief).toContain("cwd: chdir into a deleted temporary directory");
    expect(brief).toContain("Fix the culprit's cleanup; never touch assertions.");
    expect(brief).toContain("- tests/test_fileutils/test_fileutils.py");
  });

  it("tells Tirion not to run tests, install packages, create virtualenvs or use the network", () => {
    const brief = buildBrief(caseRecord());

    expect(brief).toContain("Do not run tests, do not install packages, do not create virtualenvs, do not use the network.");
    expect(brief).toContain("The Judge runs the suite in an isolated sandbox after you.");
    expect(brief).toContain(
      "Read the culprit and the victim, make the smallest cleanup fix in the culprit (or a fixture it uses), and stop.",
    );
  });

  it("leaves out the rejection section on attempt 1", () => {
    expect(buildBrief(caseRecord())).not.toContain("rejected");
  });

  it("hands attempt 2 the Judge's rejection reasons", () => {
    const brief = buildBrief(
      caseRecord({ attempt: 2, rejectionReasons: ["integrity: added skip in tests/test_mdutils.py", "reverse: victim fails"] }),
    );
    expect(brief).toContain("The Judge rejected the previous attempt:");
    expect(brief).toContain("- integrity: added skip in tests/test_mdutils.py");
    expect(brief).toContain("- reverse: victim fails");
  });

  it("says the leak class is unknown when it was not classified (no key)", () => {
    expect(buildBrief(caseRecord({ leak: "skipped: no key", leakExplanation: undefined }))).toContain(
      "Leak class: unknown (not classified: skipped: no key)",
    );
  });
});

describe("doctor", () => {
  it("calls runTirion with the brief, a $1.50 cap and the case attempt", async () => {
    const { exec, calls } = capturingExec();

    const result = await doctor(caseRecord({ attempt: 2 }), { journal, exec, root: dir });

    expect(result.outcome).toBe("retryable");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      caseId: "mdutils",
      attempt: 2,
      worktree: join(dir, "wt"),
      costCapUsd: 1.5,
      allowedPaths: ["tests/test_fileutils/test_fileutils.py"],
      brief: buildBrief(caseRecord({ attempt: 2 })),
    });
    expect(journal.state("tirion:mdutils:2")).toBe("begun");
  });

  it.each([0, 3])("refuses attempt %i (at most 2 repair attempts)", async (attempt) => {
    const { exec, calls } = capturingExec();

    await expect(doctor(caseRecord({ attempt: attempt as 1 }), { journal, exec, root: dir })).rejects.toThrow(
      /attempt/,
    );
    expect(calls).toHaveLength(0);
  });
});
