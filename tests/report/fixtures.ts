import type { CaseRecord } from "../../src/workflow/night.js";

export const NIGHT = "2026-12-20";
export const VICTIM = "tests/test_tools/test_tools.py::TestTools::test_new_header";
export const CULPRIT = "tests/test_fileutils/test_fileutils.py::TestMarkdownFile::test_create_file";

const base = (caseId: string, verdict: string): CaseRecord => ({
  caseId,
  repo: `https://github.com/example/${caseId}`,
  commit: "2ef859e",
  verdict,
  culprits: [],
  accomplices: [],
  evidence: [],
  investigations: [],
  updatedAt: `${NIGHT}T03:00:00.000Z`,
});

const proven = (caseId: string, verdict: string): CaseRecord => ({
  ...base(caseId, verdict),
  victim: VICTIM,
  culprits: [CULPRIT],
  evidence: [
    { label: "alone", order: [VICTIM], result: "0/5 failed" },
    { label: "culprit→victim", order: ["tests/a.py::t1", CULPRIT, "tests/a.py::t2", VICTIM], result: "5/5 failed" },
    { label: "culprit→victim", order: [CULPRIT, VICTIM], result: "1/1 failed" },
    { label: "reverse", order: [VICTIM, CULPRIT], result: "0/1 failed" },
  ],
  leak: { leak: "cwd", explanation: "os.chdir into a temporary directory that is deleted", costUsd: 0.02 },
});

/** The PR commit the mdutils case's SonarQube gate passed. */
export const PASSED_SHA = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";

/** One night with a case of every kind. */
export function nightRecords(): CaseRecord[] {
  const repaired: CaseRecord = {
    ...proven("mdutils", "repaired"),
    repair: {
      status: "attempted",
      attempts: [{ outcome: "succeeded", sessionId: "s1", costUsd: 0.4, patchPath: "/p/tirion-mdutils-1.diff", patchHash: "abc123", reused: false }],
    },
    judgement: {
      verdict: "repaired",
      attempts: [
        {
          attempt: 1,
          verdict: "repaired",
          checks: [
            { name: "integrity", pass: true, detail: "clean" },
            { name: "fresh-orders", pass: true, detail: "passed" },
          ],
          reasons: [],
          retry: false,
          patchHash: "abc123",
          pr: { number: 42, url: "https://github.com/prx-my/mdutils-mafia/pull/42", reused: false },
          gate: "OK",
          gateSha: PASSED_SHA,
        },
      ],
    },
  };
  const rejected: CaseRecord = {
    ...proven("odrepo", "repair-rejected:gate"),
    judgement: {
      verdict: "repair-rejected:gate",
      attempts: [
        {
          attempt: 1,
          verdict: "repair-rejected:gate",
          checks: [{ name: "integrity", pass: true, detail: "clean" }],
          reasons: ["gate: SonarQube quality gate ERROR on PR #7 (https://github.com/prx-my/odrepo-mafia/pull/7)"],
          retry: true,
          patchHash: "def456",
          pr: { number: 7, url: "https://github.com/prx-my/odrepo-mafia/pull/7", reused: false },
          gate: "ERROR",
        },
      ],
    },
  };
  const local: CaseRecord = {
    ...proven("localonly", "verified-locally:no-gate"),
    judgement: { verdict: "verified-locally:no-gate", attempts: [{ attempt: 1, verdict: "verified-locally:no-gate", checks: [], reasons: [], retry: false }] },
  };
  return [
    repaired,
    rejected,
    local,
    base("flaky", "inconclusive:not-OD"),
    base("brit", "brittle"),
    base("broken", "skipped: won't install"),
  ];
}

const at = (minute: number) => `${NIGHT}T0${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, "0")}:00.000Z`;

/** The runs log of that night: 7 cases, one of them crashed and was resumed, then failed. */
export function nightLog(): Record<string, unknown>[] {
  const ids = ["mdutils", "odrepo", "localonly", "flaky", "brit", "broken"];
  return [
    { at: at(0), event: "night-started", deadline: `${NIGHT}T06:30:00.000Z`, openRuns: [] },
    ...ids.flatMap((caseId, i) => [
      { at: at(i * 10 + 1), event: "case-started", caseId, source: "benchmark" },
      { at: at(i * 10 + 9), event: "case", caseId, verdict: "x" },
    ]),
    { at: at(80), event: "case-started", caseId: "crashed", source: "backlog" },
    { at: at(85), event: "resumed", runId: "r2", resumed_from: "r1", interrupted: 1, caseId: "crashed" },
    { at: at(90), event: "finished", runId: "r2", caseId: "crashed", status: "failed", error: "docker died" },
    { at: at(95), event: "night-finished", stopReason: "queue empty", started: 7, resumed: 0, finished: 7 },
  ];
}
