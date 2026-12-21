# The Night Shift Gazette: 2026-12-21

_Some tests only fail when another test runs before them and leaves something behind (a changed folder, a global setting, a file)._
_Each night Mafia CI finds those pairs, proves them, and asks Tirion to fix the leak._

**By dawn, 2 failing tests had a proven cause.**

Mafia CI ran tests 354 times across 6 projects. 1 run stopped before reaching a result. 1 project couldn't be installed.

## Night totals

- Test runs: 354 (repeated after a restart: 0)
- Projects checked: 6; causes proven: 2
- Fixed and approved by SonarQube: 0; fixed, awaiting review: 0
- Fixes rejected: 0; not proven: 0; tests that fail on their own: 0
- Projects that couldn't be installed: 1; runs that stopped early: 1
- Restarts after a crash: 0; spent on AI: $0.16

## Needs a human · 1 case

- **pyro5**: The run did not reach a verdict.

## Every case

### beam: Install failed

The project's dependencies couldn't be installed, so no tests ran.

- Project: https://github.com/apache/beam, commit faae168fa34e97475df70b707f4df91c4946c6ca

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't install</code></details>

### mdutils: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/didix21/mdutils, commit 2ef859ecc1e4f1a3e24f4150c96f61180bc57ceb
- Discovery: 4 tests failed in every order; 4 passed alone, so they were investigated.
- Failing test: `tests/test_mdutils.py::TestMdUtils::test_create_md_file`
- Test that breaks it: `tests/test_fileutils/test_fileutils.py::TestMarkdownFile::test_create_file`
- Other tests that also break it: `test_append_end`, `test_read`, `test_create_file_case_1` and 3 other tests
- Likely cause: a changed working folder (The culprit calls os.chdir(tmp) inside a tempfile.TemporaryDirectory() and never restores the original directory. After the directory is deleted, the cwd points to a removed path, so the victim's open('Test_file.md', 'w+') raises FileNotFoundError).

What we ran:

- test_create_md_file passed 5 out of 5 times on its own.
- test_create_md_file failed 5 out of 5 times in the original run of 98 tests.
- test_create_md_file failed 1 out of 1 time right after test_create_file.
- test_create_md_file passed 1 out of 1 time when it ran before test_create_file.
- test_create_md_file failed 1 out of 1 time right after test_append_end.
- test_create_md_file failed 1 out of 1 time right after test_read.
- test_create_md_file failed 1 out of 1 time right after test_create_file_case_1.
- test_create_md_file failed 1 out of 1 time right after test_create_file_case_0.
- test_create_md_file failed 1 out of 1 time right after test_rewrite_all_file.
- test_create_md_file failed 1 out of 1 time right after test_append_second_line.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### pyro5: Unfinished

The run hadn't finished when this report was written.

- Why: The run did not reach a verdict.

<details><summary>Technical details</summary>Raw verdict: <code>open</code></details>

### regex4ocr: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/juntossomosmais/regex4ocr, commit a140c62e01b378ef9fc334e66eaf3450da70feed
- Discovery: 15 tests failed in every order; 15 failed alone too, so they are broken on their own, not because of the order.

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### clashogram: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/mehdisadeghi/clashogram, commit 6ea9eef543201f117749fa290df800c32eb18f54
- Discovery: 3 tests failed in every order; 3 failed alone too, so they are broken on their own, not because of the order.

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### breathe: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/mrob95/Breathe, commit 3ebcdfc9c011f1b64f00ae320f4704b78783f751
- Discovery: 2 tests failed in every order; 2 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/test_loading.py::test_loading_failure`
- Test that breaks it: `tests/test_merger.py::test_core_commands`
- Other tests that also break it: `test_top_level_command`, `test_kaldi_weight_passthrough`
- Likely cause: a changed global setting (test_core_commands calls Breathe.add_commands(None, {...}), which adds 4 BoundCompound entries to the class-level Breathe.core_commands. Nothing resets them before the victim runs, so its assert len(Breathe.core_commands) == 0 fails with 4. The only cleanup is Breathe.clear() in test_clear, which runs later).

What we ran:

- test_loading_failure passed 5 out of 5 times on its own.
- test_loading_failure failed 5 out of 5 times in the original run of 24 tests.
- test_loading_failure failed 1 out of 1 time right after test_core_commands.
- test_loading_failure passed 1 out of 1 time when it ran before test_core_commands.
- test_loading_failure failed 1 out of 1 time right after test_top_level_command.
- test_loading_failure failed 1 out of 1 time right after test_kaldi_weight_passthrough.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>
