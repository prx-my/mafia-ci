# What Mafia CI found

These are order-dependent tests Mafia CI found and proved in real open-source Python projects. In each one, a test (the culprit) leaves something behind, and a different test (the victim) fails because of it, but only when it runs after the culprit.

The first three are new: none is in [IDoFT](https://github.com/TestingResearchIllinois/idoft) (the public dataset of known order-dependent tests), and a search of each project's GitHub issues found no report of them. That search is not exhaustive. All three were reported to their projects on 2026-12-22: see [Reported upstream](#reported-upstream).

## How each one was proven

Each was found by `npm run investigate` (8 shuffled orders of the whole suite, then experiments) and then checked by reading the code. For every one, the same three controls held:

- the victim run **alone** passes (0 failures in 5 runs);
- the victim run **after the culprit** fails (5 failures in 5 runs);
- the pair in **reverse order** passes.

These projects had no SonarQube gate repo during the night, so the night's repairs ended as `verified-locally:no-gate` and nothing was posted to the project. All three have one now: see [Five more repairs through SonarQube](#five-more-repairs-through-sonarqube).

## 1. cookiecutter: a folder left behind

- **Project and commit:** [cookiecutter/cookiecutter](https://github.com/cookiecutter/cookiecutter) at `c88fbe9` (main on 2026-12-20).
- **Culprit:** `tests/repository/test_determine_repo_dir_finds_subdirectories.py::test_should_find_existing_cookiecutter`. Its accomplice is `test_local_repo_typo` in the same file.
- **Victim:** `tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter`.
- **The leak, in plain words:** a folder on disk. The `user_config_data` fixture is session-scoped, so every test shares one `cookiecutters_dir`. The culprit's fixture creates `cookiecutter-pytest-plugin/` in it and never removes it (its comment says it "might exist from other tests"). The victim's fixture then calls a plain `os.mkdir` on the same path and fails with `FileExistsError`.
- **Repair:** the full pipeline ran on this case. Tirion's fix makes the fixture `yield` and then `shutil.rmtree` only the folders it created. One Tirion attempt, and all 8 Judge checks passed. Verdict: `verified-locally:no-gate`.
- **Status:** reported in [issue #2323](https://github.com/cookiecutter/cookiecutter/issues/2323), with a fix in [PR #2324](https://github.com/cookiecutter/cookiecutter/pull/2324).

## 2. pydantic-settings: an environment variable left set

- **Project and commit:** [pydantic/pydantic-settings](https://github.com/pydantic/pydantic-settings) at `22c7671` (main on 2026-12-20).
- **Culprit:** `tests/test_docs.py::test_docs_examples[docs/index.md:847-869]`. Its accomplices are the docs examples at `docs/index.md` lines 714-755, 762-778 and 783-804.
- **Victim:** `tests/test_source_cli.py::test_cli_app_run_alias_path_positive_and_negative_indexes`.
- **The leak, in plain words:** an environment variable. The docs examples run `os.environ['numbers'] = '1,2,3'` and never unset it. The victim's CLI app then reads `numbers` from the environment and gets the wrong value.
- **Status:** reported in [issue #1245](https://github.com/pydantic/pydantic-settings/issues/1245), with a fix in [PR #1246](https://github.com/pydantic/pydantic-settings/pull/1246), merged on 2026-12-25 after a maintainer added a small tidy-up commit.

## 3. Pyro5: a class attribute left on a class

- **Project and commit:** [irmen/Pyro5](https://github.com/irmen/Pyro5) at `f087f74` (main on 2026-12-06), case `pyro5-main`.
- **Culprit:** `tests/test_daemon.py::TestDaemon::testRegisterInstanceAndClass`.
- **Victim:** `tests/test_daemon.py::TestDaemon::testRegisterTwice`.
- **The leak, in plain words:** a class attribute. `d.register(MyObj)` registers the class itself, which sets `_pyroId` on `MyObj`, and nothing removes it. Every later `MyObj` instance inherits it, so the victim's first `register` raises "object or class already has a Pyro id".
- **Status:** reported in [issue #120](https://github.com/irmen/Pyro5/issues/120), with a fix in [PR #121](https://github.com/irmen/Pyro5/pull/121), merged by the project's owner on 2026-12-22.

### Pyro5: a second leak

Proven on the older IDoFT commit `55bec91` (the `pyro5` benchmark case):

- **Culprit:** `tests/test_server.py::TestServerOnce::testProxyAnnotations`.
- **Victim:** `tests/test_daemon.py::TestDaemon::testCustomHandshake`.
- **The leak:** `testProxyAnnotations` sets `current_context.annotations` and never resets it.
- The same code is still on main, but the shuffled orders on main did not bring this pair up.
- On that run, Mafia CI missed the victim IDoFT lists for this commit, `test_compat_config` (see the benchmark results in the [README](../README.md#proof-it-works)).
- **Status:** not reported, because it has not been proven on main.

## Reported upstream

On 2026-12-22, after the night, 11 leaks were reported to their projects and 10 fixes were sent as pull requests. Four are merged: h5nav and Pyro5 on 2026-12-22, pydantic-settings on 2026-12-25 and typeguard on 2026-12-28. As of 2026-12-29, the other 6 pull requests are open. The owner of sporco fixed the leak reported there on 2026-12-22, with their own commit.

| Project | Issue | Pull request | Failing test already in IDoFT |
|---|---|---|---|
| cookiecutter/cookiecutter | [#2323](https://github.com/cookiecutter/cookiecutter/issues/2323) | [#2324](https://github.com/cookiecutter/cookiecutter/pull/2324) | no |
| pydantic/pydantic-settings | [#1245](https://github.com/pydantic/pydantic-settings/issues/1245) | [#1246](https://github.com/pydantic/pydantic-settings/pull/1246), merged | no |
| irmen/Pyro5 | [#120](https://github.com/irmen/Pyro5/issues/120) | [#121](https://github.com/irmen/Pyro5/pull/121), merged | no |
| agronholm/typeguard | [#674](https://github.com/agronholm/typeguard/issues/674) | [#675](https://github.com/agronholm/typeguard/pull/675), merged | no |
| datacommonsorg/api-python | [#295](https://github.com/datacommonsorg/api-python/issues/295) | [#296](https://github.com/datacommonsorg/api-python/pull/296) | no |
| ECSHackWeek/impedance.py | [#340](https://github.com/ECSHackWeek/impedance.py/issues/340) | [#341](https://github.com/ECSHackWeek/impedance.py/pull/341) | yes |
| benjaminp/six | [#415](https://github.com/benjaminp/six/issues/415) | [#416](https://github.com/benjaminp/six/pull/416) | yes |
| Avature/confight | [#36](https://github.com/Avature/confight/issues/36) | [#37](https://github.com/Avature/confight/pull/37) | yes |
| bwohlberg/sporco | [#40](https://github.com/bwohlberg/sporco/issues/40) | none sent; fixed by the owner in [e9c3100](https://github.com/bwohlberg/sporco/commit/e9c31009b418750b0a0ad25540b51203973709cb) | yes |
| clapeyre/h5nav | [#8](https://github.com/clapeyre/h5nav/issues/8) | [#9](https://github.com/clapeyre/h5nav/pull/9), merged | yes |
| dvc94ch/pykicad | [#45](https://github.com/dvc94ch/pykicad/issues/45) | [#46](https://github.com/dvc94ch/pykicad/pull/46) | yes |

The night sends nothing to these projects by itself: a person decided to report these. Each failing pair was run again first, on the project's latest commit. Tirion wrote the code in the pull requests from new briefs, so most of it is simpler than the night's own patch. Each fix was tested in Docker on Python 3.12: the pair passes in both orders, none of six shuffled runs shows the failure, and the default order has no new failures.

## Five more repairs through SonarQube

Later on 2026-12-22, in a separate run, five projects the night had repaired without a gate got a public copy and a SonarQube Cloud project. Mafia CI ran their cases again, and SonarQube passed a fix in each, on the pull request's exact commit. None of these numbers are part of the night's.

| Project | Pull request | Exact commit |
|---|---|---|
| six | [prx-my/six-mafia#1](https://github.com/prx-my/six-mafia/pull/1) | `b1b12ea` |
| h5nav | [prx-my/h5nav-mafia#1](https://github.com/prx-my/h5nav-mafia/pull/1) | `2004c63` |
| Pyro5 | [prx-my/pyro5-mafia#1](https://github.com/prx-my/pyro5-mafia/pull/1) | `b54e34b` |
| cookiecutter | [prx-my/cookiecutter-mafia#1](https://github.com/prx-my/cookiecutter-mafia/pull/1) | `237efc2` |
| pydantic-settings | [prx-my/pydantic-settings-mafia#1](https://github.com/prx-my/pydantic-settings-mafia/pull/1) | `f7313d8` |

What went wrong ([the record](../runs/2026-12-22-gate/README.md)):

- It was not unattended: a person gave SonarQube's GitHub app access to the new copies, and closed and reopened the six and h5nav pull requests so SonarQube would scan them.
- cookiecutter and pydantic-settings failed the first time, because a second run reopened the earlier Tirion session and got an empty patch; after Tirion's fix in `81d50b2`, both ran again in new sessions.
- six, h5nav and Pyro5 continued Tirion sessions from earlier runs, so their fixes were not made from scratch.

## The benchmark case with a live PR: mdutils

- **Project and commit:** [didix21/mdutils](https://github.com/didix21/mdutils) at `2ef859e` ([`cases/mdutils.json`](../cases/mdutils.json)). This is a known IDoFT case, fixed upstream in [didix21/mdutils#76](https://github.com/didix21/mdutils/pull/76); its hand labels are in [`benchmark/ground-truth/mdutils.json`](../benchmark/ground-truth/mdutils.json).
- **The leak:** the working directory (`cwd`). Tests in `tests/test_fileutils/test_fileutils.py` leave the working directory changed, and tests in `tests/test_mdutils.py` such as `TestMdUtils::test_create_md_file` then fail.
- **Result:** proven. All 7 culprits match the ground truth, and 4 of the 8 labelled victims were found in the scratch run on 2026-12-20.
- **Repair PR:** [prx-my/mdutils-mafia#1](https://github.com/prx-my/mdutils-mafia/pull/1), on a fork that has a SonarQube project. Tirion's fix is 3 added lines, in test code only. The PR has the labels `mafia-ci`, `order-dependent-test`, `tests-only` and `gate: passed`, and its verdict comment reads "Verdict: repaired". The SonarQube quality gate passed on the PR's exact head commit, `5941ae4` ([SonarCloud PR dashboard](https://sonarcloud.io/summary/new_code?id=prx-my_mdutils-mafia&pullRequest=1)).
- **Re-run on 2026-12-21,** end to end, with the gate checked against the exact commit: 252 experiments, 0 repeated, 1 Tirion attempt, 8 of 8 checks passed, the PR reused and refreshed, the gate OK on `5941ae4`, in 2 min 47 s.
