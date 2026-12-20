# What Mafia CI found

These are order-dependent tests Mafia CI found and proved in real open-source Python projects. In each one, a test (the culprit) leaves something behind, and a different test (the victim) fails because of it, but only when it runs after the culprit.

The first three are new: none is in [IDoFT](https://github.com/TestingResearchIllinois/idoft) (the public dataset of known order-dependent tests), and a search of each project's GitHub issues found no report of them. That search is not exhaustive. **None of them has been reported upstream yet.**

## How each one was proven

Each was found by `npm run investigate` (8 shuffled orders of the whole suite, then experiments) and then checked by reading the code. For every one, the same three controls held:

- the victim run **alone** passes (0 failures in 5 runs);
- the victim run **after the culprit** fails (5 failures in 5 runs);
- the pair in **reverse order** passes.

These projects have no SonarQube gate repo, so when the night repairs them, the verdict is `verified-locally:no-gate` and nothing is posted to the project.

## 1. cookiecutter: a folder left behind

- **Project and commit:** [cookiecutter/cookiecutter](https://github.com/cookiecutter/cookiecutter) at `c88fbe9` (main on 2026-12-20).
- **Culprit:** `tests/repository/test_determine_repo_dir_finds_subdirectories.py::test_should_find_existing_cookiecutter`. Its accomplice is `test_local_repo_typo` in the same file.
- **Victim:** `tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter`.
- **The leak, in plain words:** a folder on disk. The `user_config_data` fixture is session-scoped, so every test shares one `cookiecutters_dir`. The culprit's fixture creates `cookiecutter-pytest-plugin/` in it and never removes it (its comment says it "might exist from other tests"). The victim's fixture then calls a plain `os.mkdir` on the same path and fails with `FileExistsError`.
- **Repair:** the full pipeline ran on this case. Tirion's fix makes the fixture `yield` and then `shutil.rmtree` only the folders it created. One Tirion attempt, and all 8 Judge checks passed. Verdict: `verified-locally:no-gate`.
- **Status:** not yet reported upstream.

## 2. pydantic-settings: an environment variable left set

- **Project and commit:** [pydantic/pydantic-settings](https://github.com/pydantic/pydantic-settings) at `22c7671` (main on 2026-12-20).
- **Culprit:** `tests/test_docs.py::test_docs_examples[docs/index.md:847-869]`. Its accomplices are the docs examples at `docs/index.md` lines 714-755, 762-778 and 783-804.
- **Victim:** `tests/test_source_cli.py::test_cli_app_run_alias_path_positive_and_negative_indexes`.
- **The leak, in plain words:** an environment variable. The docs examples run `os.environ['numbers'] = '1,2,3'` and never unset it. The victim's CLI app then reads `numbers` from the environment and gets the wrong value.
- **Status:** not yet reported upstream.

## 3. Pyro5: a class attribute left on a class

- **Project and commit:** [irmen/Pyro5](https://github.com/irmen/Pyro5) at `f087f74` (main on 2026-12-06), case `pyro5-main`.
- **Culprit:** `tests/test_daemon.py::TestDaemon::testRegisterInstanceAndClass`.
- **Victim:** `tests/test_daemon.py::TestDaemon::testRegisterTwice`.
- **The leak, in plain words:** a class attribute. `d.register(MyObj)` registers the class itself, which sets `_pyroId` on `MyObj`, and nothing removes it. Every later `MyObj` instance inherits it, so the victim's first `register` raises "object or class already has a Pyro id".
- **Status:** not yet reported upstream.

### Pyro5: a second leak

Proven on the older IDoFT commit `55bec91` (the `pyro5` benchmark case):

- **Culprit:** `tests/test_server.py::TestServerOnce::testProxyAnnotations`.
- **Victim:** `tests/test_daemon.py::TestDaemon::testCustomHandshake`.
- **The leak:** `testProxyAnnotations` sets `current_context.annotations` and never resets it.
- The same code is still on main, but the shuffled orders on main did not bring this pair up.
- On that run, Mafia CI missed the victim IDoFT lists for this commit, `test_compat_config` (see the benchmark results in the [README](../README.md#proof-it-works)).
- **Status:** not yet reported upstream.

## The benchmark case with a live PR: mdutils

- **Project and commit:** [didix21/mdutils](https://github.com/didix21/mdutils) at `2ef859e` ([`cases/mdutils.json`](../cases/mdutils.json)). This is a known IDoFT case, fixed upstream in [didix21/mdutils#76](https://github.com/didix21/mdutils/pull/76); its hand labels are in [`benchmark/ground-truth/mdutils.json`](../benchmark/ground-truth/mdutils.json).
- **The leak:** the working directory (`cwd`). Tests in `tests/test_fileutils/test_fileutils.py` leave the working directory changed, and tests in `tests/test_mdutils.py` such as `TestMdUtils::test_create_md_file` then fail.
- **Result:** proven. All 7 culprits match the ground truth, and 4 of the 8 labelled victims were found in the scratch run on 2026-12-20.
- **Repair PR:** [prx-my/mdutils-mafia#1](https://github.com/prx-my/mdutils-mafia/pull/1), on a fork that has a SonarQube project. Tirion's fix is 3 added lines, in test code only. The PR has the labels `mafia-ci`, `order-dependent-test`, `tests-only` and `gate: passed`, and its verdict comment reads "Verdict: repaired". The SonarQube quality gate passed on the PR's exact head commit, `5941ae4` ([SonarCloud PR dashboard](https://sonarcloud.io/summary/new_code?id=prx-my_mdutils-mafia&pullRequest=1)).
- **Re-run on 2026-12-21,** end to end, with the gate checked against the exact commit: 252 experiments, 0 repeated, 1 Tirion attempt, 8 of 8 checks passed, the PR reused and refreshed, the gate OK on `5941ae4`, in 2 min 47 s.
