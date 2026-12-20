import { describe, expect, it } from "vitest";
import { MAX_BODY_CHARS, isTestsOnly, prBody, shortName, type PrBodyInput } from "../../src/judge/pr-body.js";
import type { Check, JudgeCase } from "../../src/judge/verify.js";

const VICTIM = "tests/test_mdutils.py::TestMdUtils::test_create_md_file";
const CULPRIT = "tests/test_tools/test_file.py::TestMarkDownFile::test_create_file";
const OTHER_VICTIMS = [
  "tests/test_mdutils.py::TestMdUtils::test_new_header",
  "tests/test_mdutils.py::TestMdUtils::test_new_table",
  "tests/test_mdutils.py::TestMdUtils::test_new_list",
  "tests/test_mdutils.py::TestMdUtils::test_insert_code",
  "tests/test_mdutils.py::TestMdUtils::test_new_paragraph",
  "tests/test_mdutils.py::TestMdUtils::test_new_line",
  "tests/test_mdutils.py::TestMdUtils::test_new_inline_link",
];
const ACCOMPLICES = [
  "tests/test_tools/test_file.py::TestMarkDownFile::test_append_end",
  "tests/test_tools/test_file.py::TestMarkDownFile::test_append_after_second_line",
  "tests/test_tools/test_file.py::TestMarkDownFile::test_read_file",
  "tests/test_tools/test_file.py::TestMarkDownFile::test_rewrite_all_file",
  "tests/test_mdutils.py::TestMdUtils::test_create_md_file_with_title",
  "tests/test_mdutils.py::TestMdUtils::test_read_md_file",
];

const PATCH = `diff --git a/tests/test_tools/test_file.py b/tests/test_tools/test_file.py
--- a/tests/test_tools/test_file.py
+++ b/tests/test_tools/test_file.py
@@ -10,2 +10,5 @@ class TestMarkDownFile(TestCase):
     def test_create_file(self):
         MarkDownFile("Test_file")
+        self.addCleanup(os.remove, "Test_file.md")
+        # the file used to leak into the cwd
+        # and break later tests
`;

const SRC_PATCH = `diff --git a/mdutils/fileutils.py b/mdutils/fileutils.py
--- a/mdutils/fileutils.py
+++ b/mdutils/fileutils.py
@@ -1,1 +1,1 @@
-x = 1
+x = 2
`;

function mdutilsCase(): JudgeCase {
  return {
    caseId: "mdutils",
    repo: "https://github.com/didix21/mdutils",
    commit: "2ef859e",
    envHash: "env1",
    victim: VICTIM,
    culprits: [CULPRIT],
    accomplices: ACCOMPLICES,
    suite: [CULPRIT, VICTIM, ...OTHER_VICTIMS, ...ACCOMPLICES],
    discoverySeeds: [1, 2, 3],
    allowedPaths: ["tests/test_tools/test_file.py"],
    night: "2026-12-19",
  };
}

const FAILING = [VICTIM, ...OTHER_VICTIMS];
const SEEDS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

function passingChecks(): Check[] {
  return [
    { name: "integrity", pass: true, detail: "clean", data: { violations: [] } },
    { name: "repro-before", pass: true, detail: "5/5 failed before the patch", data: { runs: 5, failed: 5 } },
    { name: "baseline", pass: true, detail: "8 failed", data: { failing: FAILING, orderDependent: FAILING, preExisting: [] } },
    { name: "repro-after", pass: true, detail: "0/5 failed after the patch", data: { runs: 5, failed: 0 } },
    { name: "alone", pass: true, detail: "passed", data: { failing: [], victimFailedAloneBefore: false } },
    { name: "reverse", pass: true, detail: "passed", data: { failing: [] } },
    { name: "full-suite", pass: true, detail: "no failures beyond 0 pre-existing", data: { failing: [], preExisting: [] } },
    { name: "fresh-orders", pass: true, detail: "10/10 fresh orders passed", data: { runs: 10, passed: 10, seeds: SEEDS } },
  ];
}

function input(extra: Partial<PrBodyInput> = {}): PrBodyInput {
  return {
    c: mdutilsCase(),
    attempt: 1,
    checks: passingChecks(),
    patch: PATCH,
    patchHash: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    branch: "mafia-ci/mdutils-1",
    explanation: "test_create_file wrote Test_file.md into the working directory and never removed it.",
    ...extra,
  };
}

function replaceCheck(checks: Check[], next: Check): Check[] {
  return checks.map((check) => (check.name === next.name ? next : check));
}

describe("prBody", () => {
  it("renders the mdutils repair in plain words first", () => {
    expect(prBody(input())).toMatchInlineSnapshot(`
      "## What was wrong
      \`test_create_md_file\` and 7 other tests fail whenever \`test_create_file\` runs before them. Each passes on its own.

      ## The fix
      1 file changed, +3 −0, test code only. Written by Tirion, checked by Mafia CI. A human decides whether to merge.

      \`\`\`mermaid
      flowchart LR
        C["test_create_file (culprit)"] -->|"leaves state behind"| V["test_create_md_file (victim)"]
        A["6 more tests (accomplices)"] -.->|"same leak"| V
      \`\`\`

      ## How we know it works
      | Check | Before the fix | After the fix |
      |---|---|---|
      | Culprit, then victim (5 runs) | 5/5 failed | 0/5 failed |
      | Victim alone | passed | passed |
      | Victim, then culprit (reverse) |  | passed |
      | Whole suite, default order | 8 failing | 0 failing |
      | 10 new random orders, never used while hunting |  | 10/10 passed |
      | Cheat check: no deleted or skipped tests, no weakened asserts, no forced order, no sleeps |  | clean |
      | SonarQube quality gate |  | shown below, then as a comment once it reports |

      ## Try it yourself
      \`\`\`sh
      git checkout 2ef859e  # before
      pytest "tests/test_tools/test_file.py::TestMarkDownFile::test_create_file" "tests/test_mdutils.py::TestMdUtils::test_create_md_file"  # fails
      git checkout mafia-ci/mdutils-1  # after
      pytest "tests/test_tools/test_file.py::TestMarkDownFile::test_create_file" "tests/test_mdutils.py::TestMdUtils::test_create_md_file"  # passes
      \`\`\`

      <details>
      <summary>The 8 tests that failed in default order</summary>

      - \`tests/test_mdutils.py::TestMdUtils::test_create_md_file\`
      - \`tests/test_mdutils.py::TestMdUtils::test_new_header\`
      - \`tests/test_mdutils.py::TestMdUtils::test_new_table\`
      - \`tests/test_mdutils.py::TestMdUtils::test_new_list\`
      - \`tests/test_mdutils.py::TestMdUtils::test_insert_code\`
      - \`tests/test_mdutils.py::TestMdUtils::test_new_paragraph\`
      - \`tests/test_mdutils.py::TestMdUtils::test_new_line\`
      - \`tests/test_mdutils.py::TestMdUtils::test_new_inline_link\`

      </details>

      <details>
      <summary>Accomplices: other tests that leave the same state behind</summary>

      These tests leave behind the same state as \`test_create_file\`, so they cause the same failure; the one fix covers them.

      - \`tests/test_tools/test_file.py::TestMarkDownFile::test_append_end\`
      - \`tests/test_tools/test_file.py::TestMarkDownFile::test_append_after_second_line\`
      - \`tests/test_tools/test_file.py::TestMarkDownFile::test_read_file\`
      - \`tests/test_tools/test_file.py::TestMarkDownFile::test_rewrite_all_file\`
      - \`tests/test_mdutils.py::TestMdUtils::test_create_md_file_with_title\`
      - \`tests/test_mdutils.py::TestMdUtils::test_read_md_file\`

      </details>

      <details>
      <summary>Tirion's explanation</summary>

      test_create_file wrote Test_file.md into the working directory and never removed it.

      </details>

      ---
      <img src="https://raw.githubusercontent.com/prx-my/mafia-ci/main/assets/report/cat-avatar.png" width="20"> Found and verified overnight by [Mafia CI](https://github.com/prx-my/mafia-ci) · night 19 December 2026 · case \`mdutils\` · attempt 1 · patch \`9f86d08\`

      [Full case file](https://prx-my.github.io/mafia-ci/2026-12-19/cases/mdutils.html), published with the morning Gazette"
    `);
  });

  it("takes every number from the checks and the patch file", () => {
    let checks = replaceCheck(passingChecks(), { name: "repro-before", pass: true, detail: "x", data: { runs: 7, failed: 7 } });
    checks = replaceCheck(checks, {
      name: "baseline",
      pass: true,
      detail: "x",
      data: { failing: [VICTIM, OTHER_VICTIMS[0] as string, "tests/t.py::test_net"], orderDependent: [VICTIM, OTHER_VICTIMS[0] as string], preExisting: ["tests/t.py::test_net"] },
    });
    checks = replaceCheck(checks, { name: "full-suite", pass: true, detail: "x", data: { failing: ["tests/t.py::test_net"], preExisting: ["tests/t.py::test_net"] } });
    checks = replaceCheck(checks, { name: "fresh-orders", pass: true, detail: "x", data: { runs: 3, passed: 3, seeds: [4, 5, 6] } });
    const body = prBody(input({ checks, patch: `${PATCH}${SRC_PATCH}`, c: { ...mdutilsCase(), accomplices: [ACCOMPLICES[0] as string] } }));
    expect(body).toContain("`test_create_md_file` and 1 other test fail whenever `test_create_file` runs before them.");
    expect(body).toContain("2 files changed, +4 \u22121, includes code outside the tests.");
    expect(body).toContain("| Culprit, then victim (7 runs) | 7/7 failed | 0/5 failed |");
    expect(body).toContain("| Whole suite, default order | 3 failing (1 of them pre-existing, not ours) | 0 failing (plus 1 pre-existing, not ours) |");
    expect(body).toContain("| 3 new random orders, never used while hunting |  | 3/3 passed |");
    expect(body).toContain('A["1 more test (accomplice)"] -.->|"same leak"| V');
    expect(body).toContain("<summary>The 3 tests that failed in default order</summary>");
    expect(body).toContain("- `tests/t.py::test_net` (also fails on its own: pre-existing, not ours)");
  });

  it("shows a failed check as failed, not hidden", () => {
    let checks = replaceCheck(passingChecks(), { name: "repro-after", pass: false, detail: "2/5 failed after the patch", data: { runs: 5, failed: 2 } });
    checks = checks.filter((check) => !["alone", "reverse", "full-suite", "fresh-orders"].includes(check.name));
    const body = prBody(input({ checks }));
    expect(body).toContain("| Culprit, then victim (5 runs) | 5/5 failed | 2/5 failed (**check failed**) |");
    expect(body).toContain("| Victim alone | not run | not run |");
    expect(body).toContain("| Whole suite, default order | 8 failing | not run |");

    const fresh = replaceCheck(passingChecks(), {
      name: "fresh-orders",
      pass: false,
      detail: "seed 7 failed",
      data: { runs: 10, passed: 3, seeds: SEEDS, failedSeed: 7, failing: [VICTIM] },
    });
    expect(prBody(input({ checks: fresh }))).toContain(
      "| 10 new random orders, never used while hunting |  | 3/10 passed; the order from seed 7 broke `test_create_md_file` (**check failed**) |",
    );

    const cheat = replaceCheck(passingChecks(), { name: "integrity", pass: false, detail: "x", data: { violations: ["a.py: adds sleep: sleep(1)"] } });
    expect(prBody(input({ checks: cheat }))).toContain("| a.py: adds sleep: sleep(1) (**check failed**) |");

    const alone = replaceCheck(passingChecks(), { name: "alone", pass: false, detail: "x", data: { failing: [CULPRIT], victimFailedAloneBefore: true } });
    const aloneBody = prBody(input({ checks: alone }));
    expect(aloneBody).toContain("| Victim alone | failed | `test_create_file` failed alone (**check failed**) |");
    expect(aloneBody).toContain("`test_create_md_file` also fails on its own.");

    const reverse = replaceCheck(passingChecks(), { name: "reverse", pass: false, detail: "x", data: { failing: [VICTIM] } });
    expect(prBody(input({ checks: reverse }))).toContain("| Victim, then culprit (reverse) |  | `test_create_md_file` failed (**check failed**) |");

    const full = replaceCheck(passingChecks(), { name: "full-suite", pass: false, detail: "x", data: { failing: [VICTIM], preExisting: [] } });
    expect(prBody(input({ checks: full }))).toContain("| 8 failing | 1 failing (**check failed**) |");
  });

  it("links the case file on the published Gazette, by the case's page name", () => {
    expect(prBody(input())).toContain(
      "\n\n[Full case file](https://prx-my.github.io/mafia-ci/2026-12-19/cases/mdutils.html), published with the morning Gazette",
    );
    const odd = prBody(input({ c: { ...mdutilsCase(), caseId: "a b/c" } }));
    expect(odd).toContain("(https://prx-my.github.io/mafia-ci/2026-12-19/cases/case-01.html)");
    expect(prBody(input({ c: { ...mdutilsCase(), night: "../x" } }))).not.toContain("Full case file");
  });

  it("shows the gate once it is known", () => {
    expect(prBody(input({ gate: "OK" }))).toContain("| SonarQube quality gate |  | passed |");
    expect(prBody(input({ gate: "ERROR" }))).toContain("| SonarQube quality gate |  | **failed** |");
  });

  it("handles several culprits, no accomplices, no explanation and no night", () => {
    const second = "tests/test_b.py::test_b";
    const c = { ...mdutilsCase(), culprits: [CULPRIT, second], accomplices: [], night: undefined };
    const body = prBody(input({ c, explanation: "  ", checks: [] }));
    expect(body).toContain("`test_create_md_file` fails whenever `test_create_file` and `test_b` run before it.");
    expect(body).toContain('C2["test_b (culprit)"] -->|"leaves state behind"| V');
    expect(body).toContain(`pytest "${CULPRIT}" "${second}" "${VICTIM}"`);
    expect(body).not.toContain("Accomplices");
    expect(body).not.toContain("Tirion's explanation");
    expect(body).not.toContain("· night");
    expect(body).not.toContain("Full case file");
    expect(body).toContain("| Culprit, then victim | not run | not run |");
  });

  it("stays under the size limit, cutting long lists with 'and N more'", () => {
    const many = Array.from({ length: 3000 }, (_, i) => `tests/test_${"x".repeat(40)}.py::TestThing::test_case_number_${i}`);
    const checks = replaceCheck(passingChecks(), { name: "baseline", pass: true, detail: "x", data: { failing: many, orderDependent: many, preExisting: [] } });
    const body = prBody(input({ checks, c: { ...mdutilsCase(), accomplices: many }, explanation: "y".repeat(100_000) }));
    expect(body.length).toBeLessThanOrEqual(MAX_BODY_CHARS);
    expect(body).toContain("- and 2900 more");
    expect(body).toContain("… and 80000 more characters");
    expect(body).toContain("`test_create_md_file` and 3000 other tests fail");
  });

  it("hard-cuts a body that is still too long", () => {
    const c = { ...mdutilsCase(), culprits: Array.from({ length: 2000 }, (_, i) => `tests/t.py::test_${"z".repeat(30)}_${i}`) };
    const body = prBody(input({ c }));
    expect(body.length).toBe(MAX_BODY_CHARS);
    expect(body.endsWith("cut to fit GitHub's limit.")).toBe(true);
  });
});

describe("helpers", () => {
  it("names tests by their last node id part", () => {
    expect(shortName(VICTIM)).toBe("test_create_md_file");
    expect(shortName("test_x")).toBe("test_x");
  });

  it("calls a patch tests-only only when every changed path is a test path", () => {
    expect(isTestsOnly(PATCH)).toBe(true);
    expect(isTestsOnly(`${PATCH}${SRC_PATCH}`)).toBe(false);
    expect(isTestsOnly(SRC_PATCH)).toBe(false);
    expect(isTestsOnly("")).toBe(false);
    const conftest = PATCH.replaceAll("tests/test_tools/test_file.py", "conftest.py");
    const suffix = PATCH.replaceAll("tests/test_tools/test_file.py", "pkg/file_test.py");
    expect(isTestsOnly(conftest)).toBe(true);
    expect(isTestsOnly(suffix)).toBe(true);
  });
});
