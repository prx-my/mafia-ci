import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MDUTILS_TARGET } from "../../src/judge/github.js";
import {
  evidencePagePath,
  renderEvidencePage,
  sonarLink,
  suspectShrink,
  writeEvidencePages,
  type ExperimentFact,
} from "../../src/report/evidence-page.js";
import { appendRecord } from "../../src/store/records.js";
import type { CaseRecord } from "../../src/workflow/night.js";
import { CULPRIT, NIGHT, VICTIM, nightRecords } from "./fixtures.js";

const repaired = () => nightRecords()[0] as CaseRecord;
const PREFIX = ["tests/a.py::t1", CULPRIT, "tests/a.py::t2"];

const fact = (order: string[], victimOutcome: "passed" | "failed", over: Partial<ExperimentFact["spec"]> = {}): ExperimentFact => ({
  spec: { repo: "https://github.com/example/mdutils", commit: "2ef859e", patchHash: "none", order, envHash: "e", replicate: 0, ...over },
  result: { outcomes: { [VICTIM]: victimOutcome }, durationMs: 1, logPath: "l" },
});

describe("suspectShrink", () => {
  it("follows the minimiser's failing subsets down to the culprit", () => {
    const experiments = [
      fact([VICTIM], "passed"),
      fact([...PREFIX, VICTIM], "failed"),
      fact(["tests/a.py::t1", VICTIM], "passed"),
      fact([CULPRIT, "tests/a.py::t2", VICTIM], "failed"),
      fact([CULPRIT, VICTIM], "failed"),
      fact([CULPRIT, VICTIM], "failed", { patchHash: "abc123" }),
      fact(["tests/a.py::t2", VICTIM], "failed", { commit: "other" }),
    ];
    expect(suspectShrink(repaired(), experiments)).toEqual([3, 2, 1]);
  });

  it("is empty for a case without a culprit", () => {
    expect(suspectShrink(nightRecords()[3] as CaseRecord, [])).toEqual([]);
  });
});

describe("renderEvidencePage", () => {
  it("shows the shrinking suspects, the evidence table, the diff and the PR and gate links", () => {
    const html = renderEvidencePage({
      record: repaired(),
      night: NIGHT,
      shrink: [3, 2, 1],
      diff: "-    os.chdir(tmp)\n+    monkeypatch.chdir(tmp)\n",
      target: MDUTILS_TARGET,
    });
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toContain("3 → 2 → 1");
    expect(html).toContain("culprit→victim");
    expect(html).toContain("5/5 failed");
    expect(html).toContain("monkeypatch.chdir(tmp)");
    expect(html).toContain('href="https://github.com/prx-my/mdutils-mafia/pull/42"');
    expect(html).toContain(`href="${sonarLink(MDUTILS_TARGET, 42).replace(/&/g, "&amp;")}"`);
    expect(html).not.toMatch(/<script/i);
  });

  it("escapes test ids and diff text", () => {
    const record = { ...repaired(), victim: "tests/t.py::test_x[<a b>-1]" };
    const html = renderEvidencePage({ record, night: NIGHT, shrink: [], diff: '+ x = "<b>"' });
    expect(html).toContain("test_x[&lt;a b&gt;-1]");
    expect(html).toContain("&quot;&lt;b&gt;&quot;");
    expect(html).not.toContain("<a b>");
  });

  it("shows why a case was skipped, with the install log's tail", () => {
    const reason = "install failed (exit 1): × No solution found\n--- last 20 lines of the install log ---\n<pkg> was not found";
    const record: CaseRecord = { ...(nightRecords()[2] as CaseRecord), verdict: "skipped: won't install", reason };
    const html = renderEvidencePage({ record, night: NIGHT, shrink: [] });
    expect(html).toContain("<h2>Why</h2>");
    expect(html).toContain("<pre>install failed (exit 1): × No solution found\n--- last 20 lines of the install log ---\n&lt;pkg&gt; was not found</pre>");
  });

  it("lists the case's notes, such as a pytest plugin fallback", () => {
    const record: CaseRecord = { ...(nightRecords()[2] as CaseRecord), notes: ["pytest plugin autoload disabled: <x>"] };
    const html = renderEvidencePage({ record, night: NIGHT, shrink: [] });
    expect(html).toContain("<h2>Notes</h2>\n<ul>\n<li>pytest plugin autoload disabled: &lt;x&gt;</li>\n</ul>");
  });

  it("says so when there is no repair, PR or gate", () => {
    const html = renderEvidencePage({ record: nightRecords()[2] as CaseRecord, night: NIGHT, shrink: [] });
    expect(html).toContain("No pull request");
    expect(html).toContain("no gate configured");
  });
});

describe("writeEvidencePages", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "evidence-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("writes runs/<night>/cases/<id>.html with the recorded patch", () => {
    const stateDir = join(dir, "state");
    const runsDir = join(dir, "runs");
    const patch = join(dir, "tirion-mdutils-1.diff");
    writeFileSync(patch, "+    monkeypatch.chdir(tmp)\n");
    const record = repaired();
    if (record.repair?.status === "attempted" && record.repair.attempts[0]) record.repair.attempts[0].patchPath = patch;
    for (const experiment of [fact([...PREFIX, VICTIM], "failed"), fact([CULPRIT, VICTIM], "failed")]) {
      appendRecord(join(stateDir, "experiments.jsonl"), { key: JSON.stringify(experiment.spec), ...experiment });
    }

    const written = writeEvidencePages({ stateDir, runsDir }, NIGHT, [record], { mdutils: MDUTILS_TARGET });

    const file = evidencePagePath(runsDir, NIGHT, "mdutils");
    expect(file).toBe(join(runsDir, NIGHT, "cases", "mdutils.html"));
    expect(written).toEqual([file]);
    expect(existsSync(file)).toBe(true);
    const html = readFileSync(file, "utf8");
    expect(html).toContain("monkeypatch.chdir(tmp)");
    expect(html).toContain("3 → 1");
  });

  it("links to the mdutils PR target when the caller names none", () => {
    const stateDir = join(dir, "state");
    const record = repaired();
    const [byDefault] = writeEvidencePages({ stateDir, runsDir: join(dir, "default") }, NIGHT, [record]);
    const [explicit] = writeEvidencePages({ stateDir, runsDir: join(dir, "explicit") }, NIGHT, [record], { mdutils: MDUTILS_TARGET });
    expect(readFileSync(byDefault as string, "utf8")).toBe(readFileSync(explicit as string, "utf8"));
  });
});
