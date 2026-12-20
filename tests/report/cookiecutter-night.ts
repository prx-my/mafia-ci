import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeEvidencePages } from "../../src/report/evidence-page.js";
import { buildGazette, saveGazette, type GazetteCase, type GazetteFacts, type GazetteProse } from "../../src/report/gazette.js";
import type { CaseRecord, NightPaths } from "../../src/workflow/night.js";

/** The cookiecutter night of the approved newspaper mockup (docs/design/gazette-newspaper/mockup.html). */
export const CC_NIGHT = "2026-12-20";
export const CC_SHA = "c88fbe921c97c58b65f1883ba90a0ab53cc91b34";
const DIR = "tests/repository";
export const CC_CULPRIT = `${DIR}/test_determine_repo_dir_finds_subdirectories.py::test_should_find_existing_cookiecutter`;
export const CC_VICTIM = `${DIR}/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter`;
export const CC_ACCOMPLICE = `${DIR}/test_determine_repo_dir_finds_subdirectories.py::test_local_repo_typo`;

export const CC_CHECKS = [
  ["integrity", "clean"],
  ["repro-before", "5/5 failed before the patch"],
  ["baseline", "107 failures before the patch"],
  ["repro-after", "0/5 failed after the patch"],
  ["alone", "both passed alone"],
  ["reverse", "passed"],
  ["full-suite", "no new failures"],
  ["fresh-orders", "10/10 fresh orders passed"],
] as const;

const FILE = `${DIR}/test_determine_repo_dir_finds_subdirectories.py`;
export const CC_DIFF = [
  `diff --git a/${FILE} b/${FILE}`,
  "index f2f492e..916c87e 100644",
  `--- a/${FILE}`,
  `+++ b/${FILE}`,
  "@@ -1,6 +1,7 @@",
  ' """Tests around locally cached cookiecutter template repositories."""',
  " ",
  " import os",
  "+import shutil",
  " from pathlib import Path",
  " ",
  " import pytest",
  "@@ -20,15 +21,22 @@ def cloned_cookiecutter_path(user_config_data, template):",
  "     cookiecutters_dir = user_config_data['cookiecutters_dir']",
  " ",
  "     cloned_template_path = os.path.join(cookiecutters_dir, template)",
  "-    if not os.path.exists(cloned_template_path):",
  "+    created_template_path = not os.path.exists(cloned_template_path)",
  "+    if created_template_path:",
  "         os.mkdir(cloned_template_path)  # might exist from other tests.",
  " ",
  "     subdir_template_path = os.path.join(cloned_template_path, 'my-dir')",
  "-    if not os.path.exists(subdir_template_path):",
  "+    created_subdir_path = not os.path.exists(subdir_template_path)",
  "+    if created_subdir_path:",
  "         os.mkdir(subdir_template_path)",
  "     Path(subdir_template_path, 'cookiecutter.json').touch()  # creates file",
  " ",
  "-    return subdir_template_path",
  "+    yield subdir_template_path",
  "+",
  "+    if created_template_path:",
  "+        shutil.rmtree(cloned_template_path, ignore_errors=True)",
  "+    elif created_subdir_path:",
  "+        shutil.rmtree(subdir_template_path, ignore_errors=True)",
  " ",
  " ",
  " def test_should_find_existing_cookiecutter(",
  "",
].join("\n");

/** The case record, its patch written under `root/patches/`. */
export function ccRecord(root: string): CaseRecord {
  const patchPath = join(root, "patches", "tirion-cookiecutter-1.diff");
  mkdirSync(join(root, "patches"), { recursive: true });
  writeFileSync(patchPath, CC_DIFF);
  return {
    caseId: "cookiecutter",
    repo: "https://github.com/cookiecutter/cookiecutter",
    commit: CC_SHA,
    verdict: "verified-locally:no-gate",
    victim: CC_VICTIM,
    culprits: [CC_CULPRIT],
    accomplices: [CC_ACCOMPLICE],
    evidence: [
      { label: "alone", order: [CC_VICTIM], result: "0/5 failed" },
      { label: "culprit→victim", order: [`${DIR}/test_a.py::t1`, CC_CULPRIT, `${DIR}/test_b.py::t2`, CC_VICTIM], result: "5/5 failed" },
      { label: "culprit→victim", order: [CC_CULPRIT, CC_VICTIM], result: "5/5 failed" },
      { label: "reverse", order: [CC_VICTIM, CC_CULPRIT], result: "0/1 failed" },
    ],
    investigations: [],
    leak: {
      leak: "file",
      explanation:
        "Its fixture left cookiecutter-pytest-plugin in a configuration directory shared for the whole test session; it called os.mkdir to create the same folder, and Python raised FileExistsError because the folder was already there",
      costUsd: 0.01,
    },
    repair: { status: "attempted", attempts: [{ outcome: "succeeded", sessionId: "s1", costUsd: 0.3, patchPath, patchHash: "cc1", reused: false }] },
    judgement: {
      verdict: "verified-locally:no-gate",
      attempts: [
        {
          attempt: 1,
          verdict: "verified-locally:no-gate",
          checks: CC_CHECKS.map(([name, detail]) => ({ name, pass: true, detail })),
          reasons: [],
          retry: false,
          patchHash: "cc1",
          reason: "no gate repo",
        },
      ],
    },
    updatedAt: `${CC_NIGHT}T03:00:00.000Z`,
  };
}

/** The night's facts: one case in 131 test runs, 33 cents of AI. */
export function ccFacts(root: string): GazetteFacts {
  const log = [
    { at: `${CC_NIGHT}T01:00:00.000Z`, event: "case-started", caseId: "cookiecutter" },
    { at: `${CC_NIGHT}T02:00:00.000Z`, event: "case", caseId: "cookiecutter", verdict: "verified-locally:no-gate" },
  ];
  return buildGazette({ night: CC_NIGHT, log, cases: [ccRecord(root)], experiments: 131, repeated: 0, spendUsd: 0.33 });
}

export const ccCase = (root: string): GazetteCase => ccFacts(root).cases[0] as GazetteCase;

/** Prose in the mockup's voice, every number from the case. */
export const CC_PROSE: GazetteProse = {
  headline: "A stray folder trips up Cookiecutter",
  intro: "The night shift traced one failure to a folder left behind.",
  signoff: "Filed at dawn by the night shift.",
  cases: [
    {
      caseId: "cookiecutter",
      headline: "A stray folder trips up Cookiecutter",
      deck: "Two tests tried to create the same directory. A cleanup fix passed all 8 local checks.",
      story: [
        "5 times the test ran alone. 5 times it passed. Then another test ran just before it, and it failed on all 5 attempts.",
        "The clue was a folder in a shared directory. The first test made it and left it behind.",
        "Tirion gave the first test a cleanup step. The pair then passed in the very order that used to break it.",
      ],
      fix: "The fixture now removes only the directories it created.",
    },
  ],
};

/**
 * Writes the night as `npm run gazette` does, without a model and without posting: the case pages,
 * then gazette.{json,md} and index.html with their assets. Returns the night folder.
 */
export function writeCcNight(root: string, prose?: GazetteProse): string {
  const paths: NightPaths = { stateDir: join(root, "state"), runsDir: join(root, "runs") } as NightPaths;
  mkdirSync(paths.stateDir, { recursive: true });
  const facts = ccFacts(root);
  writeEvidencePages(paths, CC_NIGHT, facts, [ccRecord(root)], {}, prose);
  saveGazette(paths.runsDir, { facts, ...(prose ? { prose } : {}) });
  return join(paths.runsDir, CC_NIGHT);
}
