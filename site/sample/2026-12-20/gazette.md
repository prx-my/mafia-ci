# The Night Shift Gazette: 2026-12-20

_Some tests only fail when another test runs before them and leaves something behind (a changed folder, a global setting, a file)._
_Each night Mafia CI finds those pairs, proves them, and asks Tirion to fix the leak._

**By dawn, 1 failing test had a proven cause.**

Mafia CI ran tests 131 times across 1 project. 1 fix was checked on this machine and awaits SonarQube review.

## Night totals

- Test runs: 131 (repeated after a restart: 0)
- Projects checked: 1; causes proven: 1
- Fixed and approved by SonarQube: 0; fixed, awaiting review: 1
- Fixes rejected: 0; not proven: 0; tests that fail on their own: 0
- Projects that couldn't be installed: 0; runs that stopped early: 0
- Restarts after a crash: 0; spent on AI: $0.33

## Every case

### cookiecutter: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/cookiecutter/cookiecutter, commit c88fbe921c97c58b65f1883ba90a0ab53cc91b34
- Failing test: `tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter`
- Test that breaks it: `tests/repository/test_determine_repo_dir_finds_subdirectories.py::test_should_find_existing_cookiecutter`
- Other tests that also break it: `tests/repository/test_determine_repo_dir_finds_subdirectories.py::test_local_repo_typo`
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter passed 5 out of 5 times on its own.
- tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter failed 5 out of 5 times in the original run of 349 tests.
- tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter failed 1 out of 1 time right after tests/repository/test_determine_repo_dir_finds_subdirectories.py::test_should_find_existing_cookiecutter.
- tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter passed 1 out of 1 time when it ran before tests/repository/test_determine_repo_dir_finds_subdirectories.py::test_should_find_existing_cookiecutter.
- tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter failed 1 out of 1 time right after tests/repository/test_determine_repo_dir_finds_subdirectories.py::test_local_repo_typo.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>
