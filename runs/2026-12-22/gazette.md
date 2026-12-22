# The Night Shift Gazette: 2026-12-22

_Some tests only fail when another test runs before them and leaves something behind (a changed folder, a global setting, a file)._
_Each night Mafia CI finds those pairs, proves them, and asks Tirion to fix the leak._

**By dawn, 44 failing tests had a proven cause.**

Mafia CI ran tests 17688 times across 120 projects. 1 fix passed every check and the SonarQube review. 18 fixes were checked on this machine and await SonarQube review. 8 fixes were rejected.

## Night totals

- Test runs: 17688 (repeated after a restart: 0)
- Projects checked: 120; causes proven: 44
- Fixed and approved by SonarQube: 1; fixed, awaiting review: 18
- Fixes rejected: 8; not proven: 6; tests that fail on their own: 10
- Projects that couldn't be installed: 11; runs that stopped early: 2
- Restarts after a crash: 0; spent on AI: $18.22

## Needs a human · 11 cases

- **mdutils**: Approve or reject the fix. [Pull request #2](https://github.com/prx-my/mdutils-mafia/pull/2)
- **breathe**: The fix made test_context_commands, test_grammar_numbers, test_reloading and 5 other tests fail when the tests ran in a…
- **pyro5**: The fix made testGetInterface fail when the tests ran in a new random order (seed 9).
- **plcx-eba01c1**: The fix made test_clientx[1], test_clientx_context[111], test_clientx_context[321] and 3 other tests fail when the test…
- **coinbase-commerce-python-91af61a**: The fix made test_authentication_error fail when the tests ran in a new random order (seed 5).
- **devtracker-ea892d6**: The fix made test_current_status, test_full_report, test_today_report_err_one and 2 other tests fail when the tests ran…
- **pydash-1d9fc7e**: The fix made pydash.utilities.unique_id fail when the tests ran in a new random order (seed 8).
- **logx-c53fabb**: The fix made test_plain_output fail when the tests ran in a new random order (seed 8).
- **tokendito-410296f**: The fix made test_setup_logging fail when the tests ran in a new random order (seed 5).
- **reframe-37c47da**: Cannot create a string longer than 0x1fffffe8 characters.
- **dcard-spider-ac64cbc**: The run did not reach a verdict.

## Every case

### mdutils: Fixed and approved by SonarQube

The fix passed every check and the SonarQube review. Read the pull request before merging.

- Project: https://github.com/didix21/mdutils, commit 2ef859ecc1e4f1a3e24f4150c96f61180bc57ceb
- Discovery: 4 tests failed in every order; 4 passed alone, so they were investigated.
- Failing test: `tests/test_mdutils.py::TestMdUtils::test_create_md_file`
- Test that breaks it: `tests/test_fileutils/test_fileutils.py::TestMarkdownFile::test_create_file`
- Other tests that also break it: `test_append_end`, `test_read`, `test_create_file_case_1` and 3 other tests
- Likely cause: a changed working folder (The culprit calls os.chdir(tmp) inside a TemporaryDirectory and never restores the original directory. The directory is then deleted, so the victim's open('Test_file.md', 'w+') runs in a removed cwd and raises FileNotFoundError).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8
- Pull request: #2 https://github.com/prx-my/mdutils-mafia/pull/2
- SonarQube review: passed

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

<details><summary>Technical details</summary>Raw verdict: <code>repaired</code></details>

### cookiecutter: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/cookiecutter/cookiecutter, commit c88fbe921c97c58b65f1883ba90a0ab53cc91b34
- Discovery: 107 tests failed in every order; 25 ran alone; 82 more were not checked (over the limit of 25 per project); 25 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter`
- Test that breaks it: `tests/repository/test_determine_repo_dir_finds_subdirectories.py::test_should_find_existing_cookiecutter`
- Other tests that also break it: `tests/repository/test_determine_repo_dir_finds_subdirectories.py::test_local_repo_typo`
- Likely cause: a file left behind (The culprit's cloned_cookiecutter_path fixture runs os.mkdir(cloned_template_path) and leaves the 'cookiecutter-pytest-plugin' directory in the shared user_dir0/cookiecutters folder. The victim fixture then calls os.mkdir on the same path and fails with FileExistsError).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter passed 5 out of 5 times on its own.
- tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter failed 5 out of 5 times in the original run of 349 tests.
- tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter failed 1 out of 1 time right after tests/repository/test_determine_repo_dir_finds_subdirectories.py::test_should_find_existing_cookiecutter.
- tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter passed 1 out of 1 time when it ran before tests/repository/test_determine_repo_dir_finds_subdirectories.py::test_should_find_existing_cookiecutter.
- tests/repository/test_determine_repo_dir_finds_existing_cookiecutter.py::test_should_find_existing_cookiecutter failed 1 out of 1 time right after tests/repository/test_determine_repo_dir_finds_subdirectories.py::test_local_repo_typo.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### pydantic-settings: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/pydantic/pydantic-settings, commit 22c76710eeaa2e4777d1ddf2afc0074a0bfdc8c6
- Discovery: 5 tests failed in every order; 2 passed alone, so they were investigated; 3 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/test_source_cli.py::test_cli_app_run_alias_path_positive_and_negative_indexes`
- Test that breaks it: `tests/test_docs.py::test_docs_examples[docs/index.md:847-869]`
- Other tests that also break it: `test_docs_examples[docs/index.md:762-778]`, `test_docs_examples[docs/index.md:783-804]`, `test_docs_examples[docs/index.md:714-755]`
- Likely cause: a changed environment variable (The victim's EnvSettingsSource read an environment value '1,2,3' that its own test never set. It most likely comes from a docs example executed by `eval_example.run_print_check(example, ...)` in `test_docs_examples`, which sets `os.environ[...]` (probably NUMBERS) and leaves it behind. The culprit source shown does not contain that assignment, so this is inferred rather than proven).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- test_cli_app_run_alias_path_positive_and_negative_indexes passed 5 out of 5 times on its own.
- test_cli_app_run_alias_path_positive_and_negative_indexes failed 5 out of 5 times in the original run of 1487 tests.
- test_cli_app_run_alias_path_positive_and_negative_indexes failed 1 out of 1 time right after test_docs_examples[docs/index.md:847-869].
- test_cli_app_run_alias_path_positive_and_negative_indexes passed 1 out of 1 time when it ran before test_docs_examples[docs/index.md:847-869].
- test_cli_app_run_alias_path_positive_and_negative_indexes failed 1 out of 1 time right after test_docs_examples[docs/index.md:762-778].
- test_cli_app_run_alias_path_positive_and_negative_indexes failed 1 out of 1 time right after test_docs_examples[docs/index.md:783-804].
- test_cli_app_run_alias_path_positive_and_negative_indexes failed 1 out of 1 time right after test_docs_examples[docs/index.md:714-755].

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### pyro5-main: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/irmen/Pyro5, commit f087f74b8b654381e47593da6550123a59536876
- Discovery: 13 tests failed in every order; 13 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/test_daemon.py::TestDaemon::testRegisterTwice`
- Test that breaks it: `tests/test_daemon.py::TestDaemon::testRegisterInstanceAndClass`
- Likely cause: a changed global setting (The culprit most likely is testRegisterInstanceAndClass: its `d.register(MyObj)` sets `_pyroId` as a class attribute on the shared MyObj and never unregisters it. In the victim, `hasattr(o1, "_pyroId")` stays true after `d.unregister(o1)` because of that inherited class attribute. The culprit source was cut off, so this is inferred from the visible tests).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- testRegisterTwice passed 5 out of 5 times on its own.
- testRegisterTwice failed 5 out of 5 times in the original run of 209 tests.
- testRegisterTwice failed 1 out of 1 time right after testRegisterInstanceAndClass.
- testRegisterTwice passed 1 out of 1 time when it ran before testRegisterInstanceAndClass.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### typeguard-0322f44: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/agronholm/typeguard, commit 0322f447717ee11ca96b37ffb2d123847ef7ebe6
- Discovery: 3 tests failed in every order; 1 passed alone, so it was investigated; 2 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/test_importhook.py::test_debug_instrumentation`
- Test that breaks it: `tests/test_instrumentation.py::test_multi_assign_iterable[typechecked]`
- Other tests that also break it: `test_typeis_return_invalid[importhook-truthy]`, `test_literal_in_union[importhook]`, `test_unpacking_assign_single_item_tuple[typechecked]` and 102 other tests
- Likely cause: a changed global setting (The culprit's `_fixture_module` imports and reloads `dummymodule` via `import_module(name)`, leaving it cached in `sys.modules` (the `sys.modules.pop(name, None)` line is commented out). The victim's import then reuses it and never re-instrumentes it, so no debug source is printed to stderr).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- tests/test_importhook.py::test_debug_instrumentation passed 5 out of 5 times on its own.
- tests/test_importhook.py::test_debug_instrumentation failed 5 out of 5 times in the original run of 624 tests.
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_multi_assign_iterable[typechecked].
- tests/test_importhook.py::test_debug_instrumentation passed 1 out of 1 time when it ran before test_multi_assign_iterable[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typeis_return_invalid[importhook-truthy].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_literal_in_union[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_unpacking_assign_single_item_tuple[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_inner_class_staticmethod[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_multi_assign_iterable[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_non_type_checked_func[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_attribute_assign_unpacking[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_outer_class_typecheck_fail_callback[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_multi_assign_single_value[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_subscript_nested[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_asyncgen_valid[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_overload[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_contextmanager[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typevar_forwardref[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after TestVariableArguments::test_success[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typeis_return_invalid[importhook-1].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_type_checked_staticmethod[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_unpacking_assign[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_type_checked_method[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_asyncgen_valid[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typecheck_fail_callback[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typeis_return_valid[importhook-False].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_generator_valid[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_overload[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typeguard_ignored_func[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_async_func[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_empty_tuple_fail[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_unpacking_assign_star_no_annotation_success[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_subscript_toplevel[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_literal_in_union[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_type_checked_func_error[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_literal[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_suppress_annotated_multi_assignment[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after TestVariableArguments::test_success[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_generator_valid[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_empty_tuple[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_inner_class_method[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_inner_class_classmethod[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_unpacking_assign_star_with_annotation[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_generator_bad_return_type[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_plain[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typevar_forwardref[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_pep_604_union_retval[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_non_type_checked_func[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_override_collection_check_strategy[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_forward_ref_policy[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_async_func[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_builtin_generic_collections[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_unpacking_assign_star_no_annotation_fail[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_literal[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typecheck_fail_callback[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_type_checked_method[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_unpacking_assign_star_no_annotation_success[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_unpacking_assign[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_suppress_annotated_assignment[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_unpacking_assign_star_no_annotation_fail[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typeis_return_valid[typechecked-False].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_args_fail[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_inner_class_classmethod[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_missing_return[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typeis_return_valid[importhook-True].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_subscript_nested[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_inner_class_no_overrides[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_type_checked_func_error[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_plain[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typeis_return_invalid[typechecked-truthy].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_local_class_instance[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_multi_assign_single_value[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_subscript_toplevel[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_forward_ref_policy[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typeis_return_invalid[importhook-None].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_local_class_instance[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typeis_return_invalid[typechecked-1].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_outer_class_typecheck_fail_callback[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_args_fail[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_generator_bad_yield_type[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_type_checked_staticmethod[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_pep_604_union_retval[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_contextmanager[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_attribute_assign_unpacking[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_inner_class_method[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_inner_class_no_overrides[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_kwargs_fail[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typeguard_ignored_func[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_type_checked_classmethod[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_type_checked_func[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_builtin_generic_collections[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_typeis_return_valid[typechecked-True].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_suppress_annotated_assignment[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_generator_bad_yield_type[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_kwargs_fail[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_augmented_assign[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_unpacking_assign_star_with_annotation[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_asyncgen_bad_yield_type[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_suppress_annotated_multi_assignment[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_type_checked_classmethod[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_override_collection_check_strategy[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_type_checked_func[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_augmented_assign[typechecked].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_pep_604_union_args[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_empty_tuple_fail[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_missing_return[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_unpacking_assign_single_item_tuple[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_empty_tuple[importhook].
- tests/test_importhook.py::test_debug_instrumentation failed 1 out of 1 time right after test_paramspec[typechecked].

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### wopmars-9d50095: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/aitgon/wopmars, commit 9d500954a7501bdf51e74da85f56b5dad86ea9ee
- Discovery: 4 tests failed in every order; 4 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `wopmars/tests/test_wopmars.py::TestWopmars::test_run_sourcerule_fail`
- Test that breaks it: `wopmars/tests/test_tool_wrapper_thread.py::TestToolWrapperThread::test_run`
- Likely cause: a changed global setting (The culprit's setUp calls OptionManager.initial_test_setup() and uses the SQLManager.instance() singleton. Both are module-level state that outlives the test, and the tearDown only closes the session and drops tables. The victim's log shows it running against the same SQLManager. The evidence does not show the victim's actual assertion, so this classification is a best guess, not proven).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- test_run_sourcerule_fail passed 5 out of 5 times on its own.
- test_run_sourcerule_fail failed 5 out of 5 times in the original run of 53 tests.
- test_run_sourcerule_fail failed 1 out of 1 time right after TestToolWrapperThread::test_run.
- test_run_sourcerule_fail passed 1 out of 1 time when it ran before TestToolWrapperThread::test_run.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### schematics_to_swagger-d9c1c9e: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/Alexei-Kornienko/schematics_to_swagger, commit d9c1c9e43a25c5a4ff60701b3bf22fc039c815c2
- Discovery: 1 test failed in every order; 1 passed alone, so it was investigated.
- Failing test: `tests/test_model.py::test_compound_type`
- Test that breaks it: `tests/test_model.py::test_model_type_with_metadata_v3`
- Other tests that also break it: `test_model_type_required_with_metadata_v3`, `test_read_models_from_module_v3`
- Likely cause: a changed global setting (test_model_type_with_metadata_v3 calls schematics_to_swagger.version_dependencies(3), which switches module-level state to OpenAPI v3 and never resets it, so test_compound_type later emits '#/components/schemas/...' refs instead of '#/definitions/...').
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- test_compound_type passed 5 out of 5 times on its own.
- test_compound_type failed 5 out of 5 times in the original run of 7 tests.
- test_compound_type failed 1 out of 1 time right after test_model_type_with_metadata_v3.
- test_compound_type passed 1 out of 1 time when it ran before test_model_type_with_metadata_v3.
- test_compound_type failed 1 out of 1 time right after test_model_type_required_with_metadata_v3.
- test_compound_type failed 1 out of 1 time right after test_read_models_from_module_v3.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### confight-16d6b62: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/avature/confight, commit 16d6b62f36f1fc1c8cd9104d9f243627535b00f3
- Discovery: 3 tests failed in every order; 3 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `test_confight.py::TestLoad::test_it_should_load_and_merge_lists_of_paths`
- Test that breaks it: `test_confight.py::TestLoad::test_it_should_load_paths_for_given_format`
- Likely cause: a changed global setting (Repository declares `_files = {}` at class level, so the `examples.get()` cache is shared across tests. The culprit leaves entries pointing at its own tmpdir, so the victim's `sorted(examples.get_many(SORTED_FILES))` reuses stale paths. The sort order then changes and '00_base.toml' ('zero') merges last).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- test_it_should_load_and_merge_lists_of_paths passed 5 out of 5 times on its own.
- test_it_should_load_and_merge_lists_of_paths failed 5 out of 5 times in the original run of 54 tests.
- test_it_should_load_and_merge_lists_of_paths failed 1 out of 1 time right after test_it_should_load_paths_for_given_format.
- test_it_should_load_and_merge_lists_of_paths passed 1 out of 1 time when it ran before test_it_should_load_paths_for_given_format.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### six-c8e3940: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/benjaminp/six, commit c8e394065cd541a16c040515dc0afb85cf22a7c3
- Failing test: `test_six.py::test_lazy`
- Test that breaks it: `test_six.py::test_move_items[html_parser]`
- Likely cause: a changed global setting (The culprit imports html.parser (e.g. via six.moves.html_parser or the test_move_items parametrized tests), which stays cached in sys.modules, so test_lazy's `assert html_name not in sys.modules` fails. This is module-level import state that persists across tests. The culprit source is truncated, so the exact importing line is inferred).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- test_lazy passed 5 out of 5 times on its own.
- test_lazy failed 5 out of 5 times in the original run of 153 tests.
- test_lazy failed 1 out of 1 time right after test_move_items[html_parser].
- test_lazy passed 1 out of 1 time when it ran before test_move_items[html_parser].

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### sporco-52c20b5: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/bwohlberg/sporco, commit 52c20b554c01844023a651fd7c140d931cee80fc
- Failing test: `tests/test_plot.py::TestSet01::test_09`
- Test that breaks it: `tests/test_plot.py::TestSet01::test_15`
- Likely cause: a changed global setting (test_15 calls plot.config_notebook_plotting(), which permanently replaces module-level plot.plot (and likely imview) with the 'plot_wrap' wrapper, so later plot.imview returns None and test_09 cannot unpack it. The leaked state is the module attribute replacement).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- tests/test_plot.py::TestSet01::test_09 passed 5 out of 5 times on its own.
- tests/test_plot.py::TestSet01::test_09 failed 5 out of 5 times in the original run of 440 tests.
- tests/test_plot.py::TestSet01::test_09 failed 1 out of 1 time right after tests/test_plot.py::TestSet01::test_15.
- tests/test_plot.py::TestSet01::test_09 passed 1 out of 1 time when it ran before tests/test_plot.py::TestSet01::test_15.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### python-httpproblem-58566c7: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/cbornet/python-httpproblem, commit 58566c7072fb288243fbc1596f09b8f6d52a80c6
- Failing test: `tests/test_problem.py::test_exception_to_http_response`
- Test that breaks it: `tests/test_problem.py::test_set_serialize_function`
- Likely cause: a changed global setting (test_set_serialize_function calls set_serialize_function(lambda data: 'dummy') and never restores it, so the module-level serializer stays replaced and later to_http_response() bodies are 'dummy', which json.loads cannot parse).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- test_exception_to_http_response passed 5 out of 5 times on its own.
- test_exception_to_http_response failed 5 out of 5 times in the original run of 16 tests.
- test_exception_to_http_response failed 1 out of 1 time right after test_set_serialize_function.
- test_exception_to_http_response passed 1 out of 1 time when it ran before test_set_serialize_function.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### h5nav-3bbcecf: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/clapeyre/h5nav, commit 3bbcecf897e5fc97014be0561c0e9c64b91f3acf
- Discovery: 1 test failed in every order; 1 failed alone too, so it is broken on its own, not because of the order.
- Failing test: `tests/test_cli.py::test_cat_star`
- Test that breaks it: `tests/test_cli.py::test_rm_dataset`
- Likely cause: a file left behind (The culprit is test_rm_dataset: its `interp.do_rm("field1")` call deletes Group1/Subgroup1/field1 from the shared HDF5 file made in setup_module. When test_cat_star runs afterwards, `do_cat("*")` no longer prints field1, which is the missing output in the diff. This is inferred from the source and the diff, since no minimised-culprit or reverse-order run was supplied).
- Fix attempts: 2
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- test_cat_star passed 5 out of 5 times on its own.
- test_cat_star failed 5 out of 5 times in the original run of 19 tests.
- test_cat_star failed 1 out of 1 time right after test_rm_dataset.
- test_cat_star passed 1 out of 1 time when it ran before test_rm_dataset.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### krllint-2f9376c: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/d4nuu8/krllint, commit 2f9376cdae14c201364d9c31b4c19a8ff2f708d2
- Failing test: `tests/test_indentation_checker.py::IndentationCheckerTestCase::test_rule_with_fix`
- Test that breaks it: `tests/test_lower_or_mixed_case_keyword.py::LowerOrMixedCaseKeywordTestCase::test_rule_with_fix`
- Likely cause: a changed global setting (The culprit's `reload(config)` followed by `config.REPORTER = MemoryReporter` mutates the shared `krllint.config` module state, which persists across tests and leaves the victim with altered config (extra indentation applied), so the victim's `--fix` output differs).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- IndentationCheckerTestCase::test_rule_with_fix passed 5 out of 5 times on its own.
- IndentationCheckerTestCase::test_rule_with_fix failed 5 out of 5 times in the original run of 6 tests.
- IndentationCheckerTestCase::test_rule_with_fix failed 1 out of 1 time right after LowerOrMixedCaseKeywordTestCase::test_rule_with_fix.
- IndentationCheckerTestCase::test_rule_with_fix passed 1 out of 1 time when it ran before LowerOrMixedCaseKeywordTestCase::test_rule_with_fix.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### ljson-374cc5e: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/daknuett/ljson, commit 374cc5ef070d0565f55286b4e17182348c7e1aa4
- Discovery: 4 tests failed in every order; 4 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `test/test_ljson_disk.py::test_contains`
- Test that breaks it: `test/test_ljson_mem.py::test_edit`
- Likely cause: a changed global setting (test_edit does `data_ = copy.copy(data)` (a shallow copy) and then `table[{"lname": "griffin"}]["lname"] = "Griffin"`, which mutates the row dicts in the shared module-level `data`. The victim's `{"lname": "griffin"} in table` then finds no match. This is inferred from the code, since no minimised culprit set or reverse-order run was provided).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- test/test_ljson_disk.py::test_contains passed 5 out of 5 times on its own.
- test/test_ljson_disk.py::test_contains failed 5 out of 5 times in the original run of 29 tests.
- test/test_ljson_disk.py::test_contains failed 1 out of 1 time right after test/test_ljson_mem.py::test_edit.
- test/test_ljson_disk.py::test_contains passed 1 out of 1 time when it ran before test/test_ljson_mem.py::test_edit.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### api-python-ce8f995: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/datacommonsorg/api-python, commit ce8f9959f4e7ca94e8c2265cdd1a062977966f01
- Failing test: `datacommons_client/tests/test_client.py::test_observations_dataframe_calls_fetch_observations_by_entity`
- Test that breaks it: `datacommons_client/tests/test_decorators.py::test_importerror_handling`
- Likely cause: a changed global setting (test_importerror_handling calls importlib.reload(datacommons_client.utils.decorators) while sys.modules has pandas=None, so the module-level `pd` is rebound to None and stays None after the patch.dict exits, which makes the victim's requires_pandas wrapper raise ImportError).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- test_observations_dataframe_calls_fetch_observations_by_entity passed 5 out of 5 times on its own.
- test_observations_dataframe_calls_fetch_observations_by_entity failed 5 out of 5 times in the original run of 181 tests.
- test_observations_dataframe_calls_fetch_observations_by_entity failed 1 out of 1 time right after test_importerror_handling.
- test_observations_dataframe_calls_fetch_observations_by_entity passed 1 out of 1 time when it ran before test_importerror_handling.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### pysyncdroid-9a217a5: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/DusanMadar/PySyncDroid, commit 9a217a54f4286af8e7505c184eb2a6775f52d815
- Discovery: 7 tests failed in every order; 7 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/test_sync.py::TestSync::test_do_sync`
- Test that breaks it: `tests/test_sync.py::TestSync::test_do_sync_overwrite`
- Likely cause: a changed global setting (The culprit (likely test_do_sync_overwrite) calls sync.do_sync(FAKE_SYNC_DATA), which mutates the module-level FAKE_SYNC_DATA dict's dst_dir_fls. demo.mp3 is then missing from the destination list in test_do_sync, so copy_file is called twice instead of once).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- test_do_sync passed 5 out of 5 times on its own.
- test_do_sync failed 5 out of 5 times in the original run of 45 tests.
- test_do_sync failed 1 out of 1 time right after test_do_sync_overwrite.
- test_do_sync passed 1 out of 1 time when it ran before test_do_sync_overwrite.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### pykicad-fd13d72: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/dvc94ch/pykicad, commit fd13d72b8dede7552a72575377741c84651d26e4
- Discovery: 18 tests failed in every order; 18 passed alone, so they were investigated.
- Failing test: `tests/test_module.py::CurveTests::test_curve`
- Test that breaks it: `tests/test_sexpr.py::ASTTests::test_optional_tag`
- Other tests that also break it: `test_nested_with_attr`, `test_positional_sexpr`, `test_composite_leaf_tag` and 14 other tests
- Likely cause: a changed global setting (The culprit tests call AST.from_schema('sexpr', ...), which sets class-level parser state on AST (cls._parser). The later victim parse of '(fp_curve ...)' then fails with "Expected 'sexpr', found 'fp'" because the leftover 'sexpr' schema is still in place. The last such call, e.g. AST.from_schema('sexpr', {'_parser': number}) in test_optional_tag, is the leaking line).
- Fix attempts: 2
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- test_curve passed 5 out of 5 times on its own.
- test_curve failed 5 out of 5 times in the original run of 42 tests.
- test_curve failed 1 out of 1 time right after test_optional_tag.
- test_curve passed 1 out of 1 time when it ran before test_optional_tag.
- test_curve failed 1 out of 1 time right after test_nested_with_attr.
- test_curve failed 1 out of 1 time right after test_positional_sexpr.
- test_curve failed 1 out of 1 time right after test_composite_leaf_tag.
- test_curve failed 1 out of 1 time right after test_tag_and_attr_schema.
- test_curve failed 1 out of 1 time right after test_tag_with_named_positional.
- test_curve failed 1 out of 1 time right after test_multiple_multiple.
- test_curve failed 1 out of 1 time right after test_multiple_nested_tags.
- test_curve failed 1 out of 1 time right after test_tag_with_explicit_parser_attr.
- test_curve failed 1 out of 1 time right after test_ast.
- test_curve failed 1 out of 1 time right after test_positional_nested.
- test_curve failed 1 out of 1 time right after test_tag_with_multiple_named_positional.
- test_curve failed 1 out of 1 time right after test_simple_leaf_tag.
- test_curve failed 1 out of 1 time right after test_nested_tags.
- test_curve failed 1 out of 1 time right after test_positional_ast.
- test_curve failed 1 out of 1 time right after test_nested_tags_with_composite_leaf.
- test_curve failed 1 out of 1 time right after test_positional_multiple_ast.
- test_curve failed 1 out of 1 time right after test_multiple.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### impedance.py-e175ad2: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/ECSHackWeek/impedance.py, commit e175ad2b2ce66006423038480cc8ce4d899d7886
- Discovery: 4 tests failed in every order; 2 passed alone, so they were investigated; 2 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `impedance/tests/test_circuit_elements.py::test_each_element`
- Test that breaks it: `impedance/tests/test_circuit_elements.py::test_add_element_overwrite`
- Other tests that also break it: `test_add_element_overwrite_fails`, `test_add_element`, `test_model_io` and 5 other tests
- Likely cause: a changed global setting (test_add_element_overwrite registers a custom element via @element(..., overwrite=True) on NE3, which adds it to the module-level circuit_elements dict and never removes it. test_each_element then iterates over circuit_elements, hits the leaked NE3 and calls it with list params, which raises the TypeError).
- Fix attempts: 1
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- test_each_element passed 5 out of 5 times on its own.
- test_each_element failed 5 out of 5 times in the original run of 28 tests.
- test_each_element failed 1 out of 1 time right after test_add_element_overwrite.
- test_each_element passed 1 out of 1 time when it ran before test_add_element_overwrite.
- test_each_element failed 1 out of 1 time right after test_add_element_overwrite_fails.
- test_each_element failed 1 out of 1 time right after test_add_element.
- test_each_element failed 1 out of 1 time right after test_model_io.
- test_each_element failed 1 out of 1 time right after test_CustomCircuit.
- test_each_element failed 1 out of 1 time right after test_set_default_bounds.
- test_each_element failed 1 out of 1 time right after test_buildCircuit.
- test_each_element failed 1 out of 1 time right after test_circuit_fit.
- test_each_element failed 1 out of 1 time right after test_eval_linKK.

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### colonyscanalyser-41bb5db: Fixed, awaiting review

Fixed and checked on this machine; not yet reviewed by SonarQube. A developer should review the change.

- Project: https://github.com/Erik-White/ColonyScanalyser, commit 41bb5dbfb2715da19a3af3c034355e3dfe15be4b
- Discovery: 52 tests failed in every order; 25 ran alone; 27 more were not checked (over the limit of 25 per project); 1 passed alone, so it was investigated; 24 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/unit/test_base.py::TestUnique::test_init`
- Test that breaks it: `tests/unit/test_base.py::TestUnique::test_id[1]`
- Other tests that also break it: `test_id[2]`, `TestUnique::test_id[10000000]`
- Likely cause: a changed global setting (The culprit (likely TestIdentified.test_id, which creates an Identified/Unique object, or an earlier Unique() call) advances the class-level id counter on Unique. The victim's class-scoped fixture then gets id 2 instead of 1 and `assert unique.id == 1` fails).
- Fix attempts: 2
- Checks passed on the last fix attempt: 8 of 8

What we ran:

- TestUnique::test_init passed 5 out of 5 times on its own.
- TestUnique::test_init failed 5 out of 5 times in the original run of 211 tests.
- TestUnique::test_init failed 1 out of 1 time right after TestUnique::test_id[1].
- TestUnique::test_init passed 1 out of 1 time when it ran before TestUnique::test_id[1].
- TestUnique::test_init failed 1 out of 1 time right after test_id[2].
- TestUnique::test_init failed 1 out of 1 time right after TestUnique::test_id[10000000].

<details><summary>Technical details</summary>Raw verdict: <code>verified-locally:no-gate</code></details>

### breathe: Fix rejected

The fix made a test fail when the tests ran in a new random order.

- Project: https://github.com/mrob95/Breathe, commit 3ebcdfc9c011f1b64f00ae320f4704b78783f751
- Discovery: 3 tests failed in every order; 3 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/test_loading.py::test_loading_failure`
- Test that breaks it: `tests/test_merger.py::test_core_commands`
- Other tests that also break it: `test_top_level_command`, `test_kaldi_weight_passthrough`
- Likely cause: a changed global setting (test_core_commands calls Breathe.add_commands(None, {...}) which adds four commands to the class-level Breathe.core_commands, and nothing clears them before the victim; the later Breathe.clear() in test_clear is not run in the failing order, so the victim sees 4 instead of 0).
- Fix attempts: 2
- Checks passed on the last fix attempt: 7 of 8
- Why: The fix made test_context_commands, test_grammar_numbers, test_reloading and 5 other tests fail when the tests ran in a…

What we ran:

- test_loading_failure passed 5 out of 5 times on its own.
- test_loading_failure failed 5 out of 5 times in the original run of 24 tests.
- test_loading_failure failed 1 out of 1 time right after test_core_commands.
- test_loading_failure passed 1 out of 1 time when it ran before test_core_commands.
- test_loading_failure failed 1 out of 1 time right after test_top_level_command.
- test_loading_failure failed 1 out of 1 time right after test_kaldi_weight_passthrough.

<details><summary>Technical details</summary>Raw verdict: <code>repair-rejected:fresh-orders</code></details>

### pyro5: Fix rejected

The fix made a test fail when the tests ran in a new random order.

- Project: https://github.com/irmen/Pyro5, commit 55bec91891bb9007441024186f3c62b06a3a6870
- Discovery: 22 tests failed in every order; 22 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/test_daemon.py::TestDaemon::testCustomHandshake`
- Test that breaks it: `tests/test_server.py::TestServerOnce::testProxyAnnotations`
- Likely cause: a changed global setting (testProxyAnnotations assigns Pyro5.callcontext.current_context.annotations and later reads response_annotations['ANN2'], and nothing resets that module-level context. The leftover 'ANN2'/'XYZZ' entries then appear as an extra annotation in testCustomHandshake's handshake message (2 != 1)).
- Fix attempts: 2
- Checks passed on the last fix attempt: 7 of 8
- Why: The fix made testGetInterface fail when the tests ran in a new random order (seed 9).

What we ran:

- testCustomHandshake passed 5 out of 5 times on its own.
- testCustomHandshake failed 5 out of 5 times in the original run of 143 tests.
- testCustomHandshake failed 1 out of 1 time right after testProxyAnnotations.
- testCustomHandshake passed 1 out of 1 time when it ran before testProxyAnnotations.

<details><summary>Technical details</summary>Raw verdict: <code>repair-rejected:fresh-orders</code></details>

### plcx-eba01c1: Fix rejected

The fix made a test fail when the tests ran in a new random order.

- Project: https://github.com/Cognexa/plcx, commit eba01c1b25b263bbb9f0aa3708cba971007c8362
- Discovery: 6 tests failed in every order; 6 passed alone, so they were investigated.
- Failing test: `plcx/tests/comm/test_client.py::test_clientx[123]`
- Test that breaks it: `plcx/tests/utils/test_coroutine.py::test_await_if_coroutine[is_coroutine-2-args2]`
- Other tests that also break it: `test_await_if_coroutine[not_coroutine-a-args1]`, `test_clientx_error`, `test_await_if_coroutine[is_coroutine-a-args3]` and 1 other test
- Likely cause: a changed global setting (The culprit's `asyncio.run(...)` call closes its loop and then calls `set_event_loop(None)`, leaving the event loop policy's thread-local state with `_set_called=True` and no loop. The victim's `asyncio.get_event_loop()` then raises `RuntimeError: There is no current event loop`).
- Fix attempts: 2
- Checks passed on the last fix attempt: 7 of 8
- Why: The fix made test_clientx[1], test_clientx_context[111], test_clientx_context[321] and 3 other tests fail when the test…

What we ran:

- test_clientx[123] passed 5 out of 5 times on its own.
- test_clientx[123] failed 5 out of 5 times in the original run of 69 tests.
- test_clientx[123] failed 1 out of 1 time right after test_await_if_coroutine[is_coroutine-2-args2].
- test_clientx[123] passed 1 out of 1 time when it ran before test_await_if_coroutine[is_coroutine-2-args2].
- test_clientx[123] failed 1 out of 1 time right after test_await_if_coroutine[not_coroutine-a-args1].
- test_clientx[123] failed 1 out of 1 time right after test_clientx_error.
- test_clientx[123] failed 1 out of 1 time right after test_await_if_coroutine[is_coroutine-a-args3].
- test_clientx[123] failed 1 out of 1 time right after test_await_if_coroutine[not_coroutine-2-args0].

<details><summary>Technical details</summary>Raw verdict: <code>repair-rejected:fresh-orders</code></details>

### coinbase-commerce-python-91af61a: Fix rejected

The fix made a test fail when the tests ran in a new random order.

- Project: https://github.com/coinbase/coinbase-commerce-python, commit 91af61acf8cae6390dac91220e0cb3aa93983ca8
- Failing test: `tests/api_resources/base/test_create_api_resource.py::TestCreateAPIResource::test_create`
- Test that breaks it: `tests/test_utils.py::TestUtils::test_register_resource_cls`
- Likely cause: a changed global setting (test_register_resource_cls calls RESOURCE_MAP.clear() and never restores it, so the module-level registry loses the 'checkout' entry. The victim's response is then deserialized as TestCreateResource instead of Checkout).
- Fix attempts: 2
- Checks passed on the last fix attempt: 7 of 8
- Why: The fix made test_authentication_error fail when the tests ran in a new random order (seed 5).

What we ran:

- TestCreateAPIResource::test_create passed 5 out of 5 times on its own.
- TestCreateAPIResource::test_create failed 5 out of 5 times in the original run of 69 tests.
- TestCreateAPIResource::test_create failed 1 out of 1 time right after test_register_resource_cls.
- TestCreateAPIResource::test_create passed 1 out of 1 time when it ran before test_register_resource_cls.

<details><summary>Technical details</summary>Raw verdict: <code>repair-rejected:fresh-orders</code></details>

### devtracker-ea892d6: Fix rejected

The fix made a test fail when the tests ran in a new random order.

- Project: https://github.com/ConSou/devtracker, commit ea892d6d48aa5d4627b429469b59ae3f0ce7f10f
- Discovery: 3 tests failed in every order; 3 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `devtracker/test_devtracker.py::test_add_start`
- Test that breaks it: `devtracker/test_devtracker.py::test_remove`
- Likely cause: a file left behind (The module-level `make_project_csv('test')` creates ~/devtrack_projects/test.csv at import time, and `test_remove` (`os.remove(path)`) deletes it; test_add_start's `start_time('test')` then raises FileNotFoundError when the csv is missing. The failing order shows only a passing test and the victim, so the file state left or removed by the culprit decides the outcome).
- Fix attempts: 2
- Checks passed on the last fix attempt: 7 of 8
- Why: The fix made test_current_status, test_full_report, test_today_report_err_one and 2 other tests fail when the tests ran…

What we ran:

- test_add_start passed 5 out of 5 times on its own.
- test_add_start failed 5 out of 5 times in the original run of 7 tests.
- test_add_start failed 1 out of 1 time right after test_remove.
- test_add_start passed 1 out of 1 time when it ran before test_remove.

<details><summary>Technical details</summary>Raw verdict: <code>repair-rejected:fresh-orders</code></details>

### pydash-1d9fc7e: Fix rejected

The fix made a test fail when the tests ran in a new random order.

- Project: https://github.com/dgilland/pydash, commit 1d9fc7e480803cd7e57a130f1b591ebc3d6e45b9
- Discovery: 334 tests failed in every order; 25 ran alone; 309 more were not checked (over the limit of 25 per project); 25 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/test_utilities.py::test_unique_id[case0-1]`
- Test that breaks it: `tests/test_utilities.py::test_unique_id[case1-foo2]`
- Other tests that also break it: `pydash.utilities.unique_id`, `test_mypy_unique_id`
- Likely cause: a changed global setting (The unique_id counter is module-level state in pydash. A test in the culprit file (the cut-off part likely calls _.unique_id) advances it, so test_unique_id sees '2' and 'foo1' instead of '1' and 'foo2'. Because the culprit's unique_id call is not visible in the shown source, this is inferred from the victim's counter values).
- Fix attempts: 2
- Checks passed on the last fix attempt: 7 of 8
- Why: The fix made pydash.utilities.unique_id fail when the tests ran in a new random order (seed 8).

What we ran:

- test_unique_id[case0-1] passed 5 out of 5 times on its own.
- test_unique_id[case0-1] failed 5 out of 5 times in the original run of 4789 tests.
- test_unique_id[case0-1] failed 1 out of 1 time right after test_unique_id[case1-foo2].
- test_unique_id[case0-1] passed 1 out of 1 time when it ran before test_unique_id[case1-foo2].
- test_unique_id[case0-1] failed 1 out of 1 time right after pydash.utilities.unique_id.
- test_unique_id[case0-1] failed 1 out of 1 time right after test_mypy_unique_id.

<details><summary>Technical details</summary>Raw verdict: <code>repair-rejected:fresh-orders</code></details>

### logx-c53fabb: Fix rejected

The fix made a test fail when the tests ran in a new random order.

- Project: https://github.com/djrobstep/logx, commit c53fabbc160fb8d70fa878684ea36f0c22fd5caa
- Failing test: `tests/test_logx.py::test_formatted_output`
- Test that breaks it: `tests/test_logx.py::test_level_change_output`
- Likely cause: a changed global setting (test_level_change_output calls log.set_level("warn") on the shared module-level logx logger and never resets it. In test_formatted_output, log.set_default_format() does not restore the level, so the debug record is not written to stdout and out is ''. This is inferred from the failing output; the logx source was not shown).
- Fix attempts: 2
- Checks passed on the last fix attempt: 7 of 8
- Why: The fix made test_plain_output fail when the tests ran in a new random order (seed 8).

What we ran:

- test_formatted_output passed 5 out of 5 times on its own.
- test_formatted_output failed 5 out of 5 times in the original run of 7 tests.
- test_formatted_output failed 1 out of 1 time right after test_level_change_output.
- test_formatted_output passed 1 out of 1 time when it ran before test_level_change_output.

<details><summary>Technical details</summary>Raw verdict: <code>repair-rejected:fresh-orders</code></details>

### tokendito-410296f: Fix rejected

The fix made a test fail when the tests ran in a new random order.

- Project: https://github.com/dowjones/tokendito, commit 410296f8a444aba163c154784771e29cd9991eda
- Discovery: 11 tests failed in every order; 11 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/unit/test_user.py::test_correct_role_selection[arn:aws:iam::123456789012:role/pytest_role_1]`
- Test that breaks it: `tests/unit/test_user.py::test_incorrect_role_arn`
- Other tests that also break it: `test_repeated_line_select_role_arn`
- Likely cause: a changed global setting (The victim fails because the shared module-level `tokendito.user.config.aws["role_arn"]` is still "pytest_failure", so `select_role_arn` hits sys.exit(2). The culprit's line that sets it is in the cut-off part of the source, but this test file mutates `user.config.aws[...]` directly (e.g. in `test_set_local_credentials`) with no restore).
- Fix attempts: 2
- Checks passed on the last fix attempt: 7 of 8
- Why: The fix made test_setup_logging fail when the tests ran in a new random order (seed 5).

What we ran:

- 123456789012:role/pytest_role_1] passed 5 out of 5 times on its own.
- 123456789012:role/pytest_role_1] failed 5 out of 5 times in the original run of 230 tests.
- 123456789012:role/pytest_role_1] failed 1 out of 1 time right after test_incorrect_role_arn.
- 123456789012:role/pytest_role_1] passed 1 out of 1 time when it ran before test_incorrect_role_arn.
- 123456789012:role/pytest_role_1] failed 1 out of 1 time right after test_repeated_line_select_role_arn.

<details><summary>Technical details</summary>Raw verdict: <code>repair-rejected:fresh-orders</code></details>

### filestack-python-0e44e33: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/filestack/filestack-python, commit 0e44e337e88051ade0b2873c600ada0744d10794
- Failing test: `tests/intelligent_ingestion_test.py::test_upload_part_success`
- Test that breaks it: `tests/intelligent_ingestion_test.py::test_min_chunk_size_exception`
- Other tests that also break it: `test_upload_part_with_resize`

What we ran:

- test_upload_part_success passed 5 out of 5 times on its own.
- test_upload_part_success failed 5 out of 5 times in the original run of 74 tests.
- test_upload_part_success failed 1 out of 1 time right after test_min_chunk_size_exception.
- test_upload_part_success passed 1 out of 1 time when it ran before test_min_chunk_size_exception.
- test_upload_part_success failed 1 out of 1 time right after test_upload_part_with_resize.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### json-storage-manager-c7521fc: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/hefnawi/json-storage-manager, commit c7521fc4a576cf23a8c2454106bed6fb8c951b8d
- Failing test: `tests/test_main.py::test_set_item`
- Test that breaks it: `tests/test_main.py::test_set_item_fail`

What we ran:

- test_set_item passed 5 out of 5 times on its own.
- test_set_item failed 5 out of 5 times in the original run of 6 tests.
- test_set_item failed 1 out of 1 time right after test_set_item_fail.
- test_set_item passed 1 out of 1 time when it ran before test_set_item_fail.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### webssh-aaac2af: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/huashengdun/webssh, commit aaac2afe2a0d0c2fb8a8fd0813462d354682888a
- Discovery: 10 tests failed in every order; 10 passed alone, so they were investigated.
- Failing test: `tests/test_app.py::TestAppBasic::test_app_auth_with_invalid_pubkey_for_user_robey`
- Tests that break it: `tests/test_app.py::TestAppBasic::test_app_with_correct_credentials_but_with_no_port`, `tests/test_settings.py::TestSettings::test_print_version`

What we ran:

- test_app_auth_with_invalid_pubkey_for_user_robey passed 5 out of 5 times on its own.
- test_app_auth_with_invalid_pubkey_for_user_robey failed 5 out of 5 times in the original run of 32 tests.
- test_app_auth_with_invalid_pubkey_for_user_robey failed 1 out of 1 time right after test_app_with_correct_credentials_but_with_no_port and test_print_version.
- test_app_auth_with_invalid_pubkey_for_user_robey passed 1 out of 1 time when it ran before test_app_with_correct_credentials_but_with_no_port and test_print_version.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### data-pypes-dcfe6fe: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/isnok/data-pypes, commit dcfe6feac2b617f9f8624cff81c44f72c0313ee6
- Failing test: `pypes/logsetup.py::pypes.logsetup.get_logconfig`
- Test that breaks it: `pypes/logsetup.py::pypes.logsetup.setup_logger`

What we ran:

- pypes.logsetup.get_logconfig passed 5 out of 5 times on its own.
- pypes.logsetup.get_logconfig failed 5 out of 5 times in the original run of 15 tests.
- pypes.logsetup.get_logconfig failed 1 out of 1 time right after pypes.logsetup.setup_logger.
- pypes.logsetup.get_logconfig passed 1 out of 1 time when it ran before pypes.logsetup.setup_logger.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### sdklib-2b5c6fe: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/ivanprjcts/sdklib, commit 2b5c6fee8f2a5c94badfc75c0bbc9d941a316538
- Discovery: 19 tests failed in every order; 19 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/test_http_context.py::TestHttpContext::test_http_context_singleton_clear`
- Test that breaks it: `tests/test_http_context.py::TestHttpContext::test_http_context_singleton_fields_to_clear`

What we ran:

- test_http_context_singleton_clear passed 5 out of 5 times on its own.
- test_http_context_singleton_clear failed 5 out of 5 times in the original run of 193 tests.
- test_http_context_singleton_clear failed 1 out of 1 time right after test_http_context_singleton_fields_to_clear.
- test_http_context_singleton_clear passed 1 out of 1 time when it ran before test_http_context_singleton_fields_to_clear.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### colltools-e50f98c: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/JakubTesarek/colltools, commit e50f98ccda33ab409fcdba277a39f071824e24c7
- Discovery: 1 test failed in every order; 1 passed alone, so it was investigated.
- Failing test: `tests/test_name_registry.py::test_name_registry_has_no_instances`
- Test that breaks it: `tests/test_name_registry.py::test_raises_error_when_name_doesnt_exist`
- Other tests that also break it: `test_cascade`, `test_gets_instance`, `test_singleton_instances` and 3 other tests

What we ran:

- test_name_registry_has_no_instances passed 5 out of 5 times on its own.
- test_name_registry_has_no_instances failed 5 out of 5 times in the original run of 16 tests.
- test_name_registry_has_no_instances failed 1 out of 1 time right after test_raises_error_when_name_doesnt_exist.
- test_name_registry_has_no_instances passed 1 out of 1 time when it ran before test_raises_error_when_name_doesnt_exist.
- test_name_registry_has_no_instances failed 1 out of 1 time right after test_cascade.
- test_name_registry_has_no_instances failed 1 out of 1 time right after test_gets_instance.
- test_name_registry_has_no_instances failed 1 out of 1 time right after test_singleton_instances.
- test_name_registry_has_no_instances failed 1 out of 1 time right after test_name_attribute.
- test_name_registry_has_no_instances failed 1 out of 1 time right after test_repr.
- test_name_registry_has_no_instances failed 1 out of 1 time right after test_gets_instance_from_superclass.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### py_ev-0a2d482: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/JBielan/py_ev, commit 0a2d48235b8ff2268254c151a179a2ece40cbd37
- Failing test: `tests/test_py_ev.py::test_reset`
- Test that breaks it: `tests/test_py_ev.py::test_set_cards`

What we ran:

- test_reset passed 5 out of 5 times on its own.
- test_reset failed 5 out of 5 times in the original run of 16 tests.
- test_reset failed 1 out of 1 time right after test_set_cards.
- test_reset passed 1 out of 1 time when it ran before test_set_cards.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### dynamic-conf-d7e948b: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/jnoortheen/dynamic-conf, commit d7e948b7c4c959750b0230768eef7a735cd4c8ac
- Failing test: `tests/test_conf.py::test_cofig_writing[.env-ARG1=VAL1\nARG2=VAL2]`
- Test that breaks it: `tests/test_conf.py::test_singleton`

What we ran:

- test_cofig_writing[.env-ARG1=VAL1\nARG2=VAL2] passed 5 out of 5 times on its own.
- test_cofig_writing[.env-ARG1=VAL1\nARG2=VAL2] failed 5 out of 5 times in the original run of 12 tests.
- test_cofig_writing[.env-ARG1=VAL1\nARG2=VAL2] failed 1 out of 1 time right after test_singleton.
- test_cofig_writing[.env-ARG1=VAL1\nARG2=VAL2] passed 1 out of 1 time when it ran before test_singleton.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### flask-jwt-router-c4441e5: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/joegasewicz/Flask-JWT-Router, commit c4441e54ffa30f410948d22bfa2666f1d5266082
- Discovery: 5 tests failed in every order; 4 passed alone, so they were investigated; 1 failed alone too, so it is broken on its own, not because of the order.
- Failing test: `tests/test_jwt_routes.py::TestJwtRoutes::test_init_app`
- Test that breaks it: `tests/test_jwt_routes.py::TestJwtRoutes::test_set_expire_days`

What we ran:

- test_init_app passed 5 out of 5 times on its own.
- test_init_app failed 5 out of 5 times in the original run of 33 tests.
- test_init_app failed 1 out of 1 time right after test_set_expire_days.
- test_init_app passed 1 out of 1 time when it ran before test_set_expire_days.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### config-better-c14638d: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/kade-robertson/config-better, commit c14638da3fe95a669a04db2602e1f6ea15591c36
- Failing test: `tests/test___init__.py::TestLinuxNoXDG::test_noxdg_cache`
- Test that breaks it: `tests/test___init__.py::TestXDG::test_xdg_cache`
- Other tests that also break it: `test_xdg_data`, `test_xdg_config`

What we ran:

- TestLinuxNoXDG::test_noxdg_cache passed 5 out of 5 times on its own.
- TestLinuxNoXDG::test_noxdg_cache failed 5 out of 5 times in the original run of 21 tests.
- TestLinuxNoXDG::test_noxdg_cache failed 1 out of 1 time right after test_xdg_cache.
- TestLinuxNoXDG::test_noxdg_cache passed 1 out of 1 time when it ran before test_xdg_cache.
- TestLinuxNoXDG::test_noxdg_cache failed 1 out of 1 time right after test_xdg_data.
- TestLinuxNoXDG::test_noxdg_cache failed 1 out of 1 time right after test_xdg_config.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### engfmt-7e38c6d: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/kenkundert/engfmt, commit 7e38c6d6480b2c81b27e8c0b828dada6321fbb70
- Failing test: `test_constants.py::test_constants`
- Test that breaks it: `test_text_processing.py::test_text_processing`
- Other tests that also break it: `test_number_recognition`

What we ran:

- test_constants passed 5 out of 5 times on its own.
- test_constants failed 5 out of 5 times in the original run of 6 tests.
- test_constants failed 1 out of 1 time right after test_text_processing.
- test_constants passed 1 out of 1 time when it ran before test_text_processing.
- test_constants failed 1 out of 1 time right after test_number_recognition.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### pysllo-8bc4d17: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/kivio/pysllo, commit 8bc4d17f9a668e9aff3c77f688f0c06ed2e7686b
- Discovery: 12 tests failed in every order; 12 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/test_propagation_logger.py::test_forcing_level_by_dict`
- Test that breaks it: `tests/test_propagation_logger.py::test_forcing_level_by_level_name`

What we ran:

- test_forcing_level_by_dict passed 5 out of 5 times on its own.
- test_forcing_level_by_dict failed 5 out of 5 times in the original run of 61 tests.
- test_forcing_level_by_dict failed 1 out of 1 time right after test_forcing_level_by_level_name.
- test_forcing_level_by_dict passed 1 out of 1 time when it ran before test_forcing_level_by_level_name.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### pdir2-f14b57f: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/laike9m/pdir2, commit f14b57ff6efa72f2fd5ae5ac440cd97dca42efb0
- Failing test: `tests/test_pdir_format.py::test_dir_without_argument`
- Test that breaks it: `tests/test_user_config.py::test_read_config_from_custom_location`
- Other tests that also break it: `test_uniform_color`, `test_config_disable_color_tty`, `test_env_disable_color_even_config_set` and 1 other test

What we ran:

- test_dir_without_argument passed 5 out of 5 times on its own.
- test_dir_without_argument failed 5 out of 5 times in the original run of 32 tests.
- test_dir_without_argument failed 1 out of 1 time right after test_read_config_from_custom_location.
- test_dir_without_argument passed 1 out of 1 time when it ran before test_read_config_from_custom_location.
- test_dir_without_argument failed 1 out of 1 time right after test_uniform_color.
- test_dir_without_argument failed 1 out of 1 time right after test_config_disable_color_tty.
- test_dir_without_argument failed 1 out of 1 time right after test_env_disable_color_even_config_set.
- test_dir_without_argument failed 1 out of 1 time right after test_read_config.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### tunacell-837d57e: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/LeBarbouze/tunacell, commit 837d57e1e6caeddf2e6bcdd2db2986fb456dd605
- Discovery: 19 tests failed in every order; 19 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tunacell/tests/test_filters.py::test_cell_any`
- Test that breaks it: `tunacell/tests/test_filters.py::test_unroll`

What we ran:

- test_cell_any passed 5 out of 5 times on its own.
- test_cell_any failed 5 out of 5 times in the original run of 38 tests.
- test_cell_any failed 1 out of 1 time right after test_unroll.
- test_cell_any passed 1 out of 1 time when it ran before test_unroll.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### jupyter-sigplot-498cda8: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/LGSInnovations/jupyter-sigplot, commit 498cda8f3648282cba84745d97e8973d2a02ed89
- Failing test: `test/test_jupyter_sigplot.py::test_empty_object`
- Test that breaks it: `test/test_jupyter_sigplot.py::test_class_level_resolver`

What we ran:

- test_empty_object passed 5 out of 5 times on its own.
- test_empty_object failed 5 out of 5 times in the original run of 24 tests.
- test_empty_object failed 1 out of 1 time right after test_class_level_resolver.
- test_empty_object passed 1 out of 1 time when it ran before test_class_level_resolver.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### pyjsonfriendly-8b1ee49: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/maboualidev/PyJsonFriendly, commit 8b1ee498bc7a27024851b5101bf09913031e2477
- Discovery: 1 test failed in every order; 1 failed alone too, so it is broken on its own, not because of the order.
- Failing test: `tests/test_pyJsonFriendly.py::TestPyJsonFriendly::test_01`
- Test that breaks it: `tests/test_pyJsonFriendly.py::TestPyJsonFriendly::test_04`

What we ran:

- TestPyJsonFriendly::test_01 passed 5 out of 5 times on its own.
- TestPyJsonFriendly::test_01 failed 5 out of 5 times in the original run of 7 tests.
- TestPyJsonFriendly::test_01 failed 1 out of 1 time right after test_04.
- TestPyJsonFriendly::test_01 passed 1 out of 1 time when it ran before test_04.

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

### flask-smorest-fcd7206: Cause proven

Running one test first made the failing test fail. No decision about a fix was recorded.

- Project: https://github.com/marshmallow-code/flask-smorest, commit fcd7206fa6e7ca29fdbf16862f8b83aa4f926b96
- Discovery: 5 tests failed in every order; 5 failed alone too, so they are broken on their own, not because of the order.
- Failing test: `tests/test_pagination.py::TestPagination::test_pagination_max_page_size[app_fixture0-AppConfig-1000]`
- Test that breaks it: `tests/test_pagination.py::TestPagination::test_pagination_documents_error_response[AppConfig-2.0-400]`
- Other tests that also break it: `test_pagination_documents_error_response[AppConfig-3.0.2-400]`

What we ran:

- test_pagination_max_page_size[app_fixture0-AppConfig-1000] passed 5 out of 5 times on its own.
- test_pagination_max_page_size[app_fixture0-AppConfig-1000] failed 5 out of 5 times in the original run of 434 tests.
- test_pagination_max_page_size[app_fixture0-AppConfig-1000] failed 1 out of 1 time right after test_pagination_documents_error_response[AppConfig-2.0-400].
- test_pagination_max_page_size[app_fixture0-AppConfig-1000] passed 1 out of 1 time when it ran before test_pagination_documents_error_response[AppConfig-2.0-400].
- test_pagination_max_page_size[app_fixture0-AppConfig-1000] failed 1 out of 1 time right after test_pagination_documents_error_response[AppConfig-3.0.2-400].

<details><summary>Technical details</summary>Raw verdict: <code>proven</code></details>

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

### pingouin: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/raphaelvallat/pingouin, commit 08560bb978949e97653b203f7374e90b022b88fb
- Discovery: 27 tests failed in every order; 25 ran alone; 2 more were not checked (over the limit of 25 per project); 25 failed alone too, so they are broken on their own, not because of the order.

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### pygraph: Not proven

The failure came and went, so no single test could be blamed.

- Project: https://github.com/richecr/PyGraph, commit e81c3a0f543f5bfcda1a603c6dcecde13d582c57
- Discovery: 14 tests failed in every order; 14 failed alone too, so they are broken on their own, not because of the order.

What we ran:

- TestSimpleGraph::test_num_vertex passed 5 out of 5 times on its own.
- TestSimpleGraph::test_num_vertex failed 5 out of 5 times in the original run of 50 tests.
- TestSimpleGraph::test_num_vertex failed 1 out of 1 time right after test_true_cycle_graph.
- test_true_cycle_graph passed 1 out of 1 time right after TestSimpleGraph::test_num_vertex.
- test_vertex_degree failed 5 out of 5 times on its own.
- TestSimpleGraph::test_vertex_exists failed 5 out of 5 times on its own.

<details><summary>Technical details</summary>Raw verdict: <code>inconclusive:no-repro</code></details>

### beam: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/apache/beam, commit faae168fa34e97475df70b707f4df91c4946c6ca

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### mdutils-clean: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/didix21/mdutils, commit 5a701281b906f794b0317c24f828bc79e20f2796

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### proxy.py-fec682b: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/abhinavsingh/proxy.py, commit fec682bc7d702a934eafcf8ad6f1fba835ebef91

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### ecs-crd-cli-d90757d: Skipped: only one test

The project has only one test, so there's no order to change.

- Project: https://github.com/AdventielFr/ecs-crd-cli, commit d90757dc353b4147b81b8ab7688bee339c00ba63

<details><summary>Technical details</summary>Raw verdict: <code>skipped: fewer than two tests: no order to shuffle</code></details>

### bottle-neck-ebc670a: Not proven

The failure came and went, so no single test could be blamed.

- Project: https://github.com/agile4you/bottle-neck, commit ebc670a4b178255473d68e9b4122ba04e38f4810

What we ran:

- test_handler_register_class_pass passed 5 out of 5 times on its own.
- test_handler_register_class_pass failed 5 out of 5 times in the original run of 4 tests.
- test_handler_register_class_pass failed 1 out of 1 time right after test_router_register_handler_cbv_pass and test_router_mount_pass.
- test_router_mount_pass passed 1 out of 1 time right after test_handler_register_class_pass and test_router_register_handler_cbv_pass.
- test_router_mount_pass failed 5 out of 5 times on its own.

<details><summary>Technical details</summary>Raw verdict: <code>inconclusive:no-repro</code></details>

### supertunnel-4c64e2f: Fails on its own

The test failed every time it ran alone, so test order isn't the cause.

- Project: https://github.com/alexrudy/supertunnel, commit 4c64e2fedda3382b809a2c3d01c711ec4961f933

What we ran:

- test_backoff failed 5 out of 5 times on its own.
- test_run failed 5 out of 5 times on its own.
- test_run_continuous failed 5 out of 5 times on its own.
- test_ssh_log_line[debug1: Reading configuration-Action.CONTINUE] failed 5 out of 5 times on its own.

<details><summary>Technical details</summary>Raw verdict: <code>brittle</code></details>

### mmpy_bot-e6f2853: Skipped: only one test

The project has only one test, so there's no order to change.

- Project: https://github.com/attzonko/mmpy_bot, commit e6f28531d0b71bffbf6b3a57945933f79c581226

<details><summary>Technical details</summary>Raw verdict: <code>skipped: fewer than two tests: no order to shuffle</code></details>

### freesia-16834c1: Skipped: only one test

The project has only one test, so there's no order to change.

- Project: https://github.com/AuraiProject/freesia, commit 16834c17725edac74eb50fc5ce2ff1db6f3f4840

<details><summary>Technical details</summary>Raw verdict: <code>skipped: fewer than two tests: no order to shuffle</code></details>

### skillful-8646f54: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/bmweiner/skillful, commit 8646f54faf62cb63f165f7699b8ace5b4a08233c
- Discovery: 14 tests failed in every order; 14 failed alone too, so they are broken on their own, not because of the order.

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### stats_arrays-7359366: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/brightway-lca/stats_arrays, commit 7359366b170bf2884c10abe1c6ff6a21772a8b04

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### nesteddictionary-881f0ea: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/cahoy/NestedDictionary, commit 881f0ea8af36a60fcd1b9d7a84b1aec4cd7072b2
- Discovery: 1 test failed in every order; 1 failed alone too, so it is broken on its own, not because of the order.

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### panamah-sdk-python-6baec79: Skipped: only one test

The project has only one test, so there's no order to change.

- Project: https://github.com/casamagalhaes/panamah-sdk-python, commit 6baec7994a5c6b0c3d6b79ddc57ca95b44512388

<details><summary>Technical details</summary>Raw verdict: <code>skipped: fewer than two tests: no order to shuffle</code></details>

### elemental-155b248: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/cbsinteractive/elemental, commit 155b248a8a59720141cdae9257866030e8d4d87f

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### terrascan-dafb3e0: Skipped: only one test

The project has only one test, so there's no order to change.

- Project: https://github.com/cesar-rodriguez/terrascan, commit dafb3e0ad72812fbecfc36d33e8bd4347f12b114

<details><summary>Technical details</summary>Raw verdict: <code>skipped: fewer than two tests: no order to shuffle</code></details>

### python-fs-e6ed91b: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/chaosmail/python-fs, commit e6ed91b01bb9339f7f256d64131f0697665ac8c9

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### fishbase-7aa1dc6: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/chinapnr/fishbase, commit 7aa1dc6be753ad7049000957c4ba06ffd96e225b

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### codespell-b9b0cab: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/codespell-project/codespell, commit b9b0cabed25d0bdbccc20003933cb1ec0499e8c9
- Discovery: 25 tests failed in every order; 25 failed alone too, so they are broken on their own, not because of the order.

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### cornice.ext.swagger-308b3f7: Skipped: only one test

The project has only one test, so there's no order to change.

- Project: https://github.com/Cornices/cornice.ext.swagger, commit 308b3f7a798b863d12753d3e7a5f6d5a5b8e397c

<details><summary>Technical details</summary>Raw verdict: <code>skipped: fewer than two tests: no order to shuffle</code></details>

### aiotasks-0d37607: Install failed

The project's dependencies couldn't be installed, so no tests ran.

- Project: https://github.com/cr0hn/aiotasks, commit 0d37607b9a8709e3fdebb6ede2e76565de4e5969

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't install</code></details>

### osc-tiny-1e9db08: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/crazyscientist/osc-tiny, commit 1e9db0852d10056dc14735c07f155bb21dce1399

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### pycronofy-371adf2: Fails on its own

The test failed every time it ran alone, so test order isn't the cause.

- Project: https://github.com/cronofy/pycronofy, commit 371adf2ed50adc90620d399a770e4d2ac487a056

What we ran:

- test_refresh failed 5 out of 5 times on its own.

<details><summary>Technical details</summary>Raw verdict: <code>brittle</code></details>

### utter-more-840b637: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/crumpstrr33/Utter-More, commit 840b637ac4da0533be22ca43bdb81e6fc98c80bc
- Discovery: 4 tests failed in every order; 4 failed alone too, so they are broken on their own, not because of the order.

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### rxpy-backpressure-b1a7bdd: Not proven

The failure came and went, so no single test could be blamed.

- Project: https://github.com/daliclass/rxpy-backpressure, commit b1a7bddfb370884135d6f2e7d9a3dd332a90d7cc
- Discovery: 1 test failed in every order; 1 failed alone too, so it is broken on its own, not because of the order.

What we ran:

- test_on_next_drop_new_message_when_buffer_full passed 5 out of 5 times on its own.
- test_on_next_drop_new_message_when_buffer_full failed 5 out of 5 times in the original run of 16 tests.
- test_on_next_drop_new_message_when_buffer_full failed 1 out of 1 time right after test_when_on_next_buffer_following_messages.
- test_when_on_next_buffer_following_messages passed 1 out of 1 time right after test_on_next_drop_new_message_when_buffer_full.

<details><summary>Technical details</summary>Raw verdict: <code>inconclusive:no-repro</code></details>

### observed-c89fe95: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/DanielSank/observed, commit c89fe957137fbbd4bb5fa8e11feb3198b53bdd90

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### redisqueue-feac4df: Fails on its own

The test failed every time it ran alone, so test order isn't the cause.

- Project: https://github.com/DevKeh/redisqueue, commit feac4dfc30837e0ab1a55a8479443ea74b2793f2
- Discovery: 1 test failed in every order; 1 failed alone too, so it is broken on its own, not because of the order.

What we ran:

- test_mock_queue_get_put_same_task failed 5 out of 5 times on its own.
- test_mock_queue_unique failed 5 out of 5 times on its own.

<details><summary>Technical details</summary>Raw verdict: <code>brittle</code></details>

### laminar-2e96d9b: Install failed

The project's dependencies couldn't be installed, so no tests ran.

- Project: https://github.com/dgellerup/laminar, commit 2e96d9b83bdbaa1d033ffe8266d41568fd22a0ee

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't install</code></details>

### aiopylimit-473592f: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/dmarkey/aiopylimit, commit 473592fffd84d3c567820d15b5796700483e0958

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### mythx-cli-fd70079: Install failed

The project's dependencies couldn't be installed, so no tests ran.

- Project: https://github.com/dmuhs/mythx-cli, commit fd7007936c751e313c59f685600413c04be7f1aa

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't install</code></details>

### accessify-6b7cf86: Install failed

The project's dependencies couldn't be installed, so no tests ran.

- Project: https://github.com/dmytrostriletskyi/accessify, commit 6b7cf8657ffe18cd6a43c6cfb73b071084f0331e

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't install</code></details>

### yunomi-1aa3f16: Skipped: only one test

The project has only one test, so there's no order to change.

- Project: https://github.com/dreid/yunomi, commit 1aa3f166843613331b38e231264ffc3ac40e8094

<details><summary>Technical details</summary>Raw verdict: <code>skipped: fewer than two tests: no order to shuffle</code></details>

### libearth-71d2f32: Tests couldn't start

The test runner couldn't load the tests. Check the imports and the test settings.

- Project: https://github.com/earthreader/libearth, commit 71d2f3246eb0b6a3668a64e2242616d20b1d7dcd

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't collect</code></details>

### hark-fda1e8f: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/econ-ark/HARK, commit fda1e8f9b3184d2c932929145f0cf214c69a8c5c

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### kool-7bc7e65: Install failed

The project's dependencies couldn't be installed, so no tests ran.

- Project: https://github.com/edasi/kool, commit 7bc7e65a429a5d28db22437c37b096962eaa5865

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't install</code></details>

### epsagon-python-91e28fe: Skipped: only one test

The project has only one test, so there's no order to change.

- Project: https://github.com/epsagon/epsagon-python, commit 91e28fe43bc4f42152fb156145088cb8c9f69b85

<details><summary>Technical details</summary>Raw verdict: <code>skipped: fewer than two tests: no order to shuffle</code></details>

### reframe-37c47da: Run failed

The run stopped before Mafia CI reached a result.

- Why: Cannot create a string longer than 0x1fffffe8 characters.

<details><summary>Technical details</summary>Raw verdict: <code>failed</code></details>

### uberdict-852b9d8: Skipped: only one test

The project has only one test, so there's no order to change.

- Project: https://github.com/eukaryote/uberdict, commit 852b9d8b80ab032ce7eb5c439ea8084336b69d04

<details><summary>Technical details</summary>Raw verdict: <code>skipped: fewer than two tests: no order to shuffle</code></details>

### python-n26-b988aa0: Install failed

The project's dependencies couldn't be installed, so no tests ran.

- Project: https://github.com/femueller/python-n26, commit b988aa021f89fa2d37764e3f01bd7e9980d4834d

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't install</code></details>

### pymeterbus-e831d3c: Install failed

The project's dependencies couldn't be installed, so no tests ran.

- Project: https://github.com/ganehag/pyMeterBus, commit e831d3c23ff076d61ee31abd02c715dcf4a75b96

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't install</code></details>

### labifsc-cb56b75: Fails on its own

The test failed every time it ran alone, so test order isn't the cause.

- Project: https://github.com/gjvnq/LabIFSC, commit cb56b75f51eb54680d0b81f4c87aa0234538a2a8

What we ran:

- test_medida_si_3 failed 5 out of 5 times on its own.

<details><summary>Technical details</summary>Raw verdict: <code>brittle</code></details>

### omf-a02d49f: Skipped: only one test

The project has only one test, so there's no order to change.

- Project: https://github.com/gmggroup/omf, commit a02d49fbcd2f4bf8a341a7933668cd63e18eecb6

<details><summary>Technical details</summary>Raw verdict: <code>skipped: fewer than two tests: no order to shuffle</code></details>

### googkit-cacb37b: Fails on its own

The test failed every time it ran alone, so test order isn't the cause.

- Project: https://github.com/googkit/googkit, commit cacb37bf65e5ac19379b329beb02af907240aa60
- Discovery: 1 test failed in every order; 1 failed alone too, so it is broken on its own, not because of the order.

What we ran:

- TestCommand::test_run failed 5 out of 5 times on its own.
- test_setup failed 5 out of 5 times on its own.
- test_validate_options failed 5 out of 5 times on its own.
- TestSequenceCommand::test_run failed 5 out of 5 times on its own.
- test_parse_with_commands failed 5 out of 5 times on its own.
- test_parse_with_commands_and_options failed 5 out of 5 times on its own.
- test_parse_with_key_value_option failed 5 out of 5 times on its own.
- test_parse_with_no_args failed 5 out of 5 times on its own.
- test_parse_with_options failed 5 out of 5 times on its own.
- TestGoogkitError::test_init failed 5 out of 5 times on its own.
- TestInvalidOptionError::test_init failed 5 out of 5 times on its own.

<details><summary>Technical details</summary>Raw verdict: <code>brittle</code></details>

### dotdot-17afff7: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/Gsllchb/DotDot, commit 17afff71824b5bcc4a10b4960d395fa39ec85ef6

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### centreon-sdk-python-9f207d5: Fails on its own

The test failed every time it ran alone, so test order isn't the cause.

- Project: https://github.com/guillaumewatteeux/centreon-sdk-python, commit 9f207d5458afc3304e24f16988069467b19eab81

What we ran:

- test_command_add failed 5 out of 5 times on its own.
- test_command_delete failed 5 out of 5 times on its own.
- test_command_list failed 5 out of 5 times on its own.
- test_command_not_exist failed 5 out of 5 times on its own.
- test_command_setparam failed 5 out of 5 times on its own.
- test_host_addcontact failed 5 out of 5 times on its own.
- test_host_addtemplate failed 5 out of 5 times on its own.
- test_host_applytemplate failed 5 out of 5 times on its own.
- test_host_deletecontact failed 5 out of 5 times on its own.
- test_host_deletecontactgroup failed 5 out of 5 times on its own.
- test_host_deletehostgroup failed 5 out of 5 times on its own.
- test_host_delmacro failed 5 out of 5 times on its own.
- test_host_deteletemplate failed 5 out of 5 times on its own.
- test_host_disable failed 5 out of 5 times on its own.
- test_host_enable failed 5 out of 5 times on its own.
- test_host_getcontact failed 5 out of 5 times on its own.
- test_host_getcontactgroup failed 5 out of 5 times on its own.
- test_host_gethostgroup failed 5 out of 5 times on its own.
- test_host_getmacro failed 5 out of 5 times on its own.
- test_host_getparents failed 5 out of 5 times on its own.
- test_host_gettemplate failed 5 out of 5 times on its own.
- test_host_setcontact failed 5 out of 5 times on its own.
- test_host_setcontactgroup failed 5 out of 5 times on its own.
- test_host_setinstance failed 5 out of 5 times on its own.
- test_host_setmacro failed 5 out of 5 times on its own.
- test_host_setparam failed 5 out of 5 times on its own.
- test_host_setparent failed 5 out of 5 times on its own.
- test_host_settemplate failed 5 out of 5 times on its own.
- test_hosts_add failed 5 out of 5 times on its own.
- test_hosts_delete failed 5 out of 5 times on its own.
- test_hosts_delete_with_obj failed 5 out of 5 times on its own.
- test_hosts_list failed 5 out of 5 times on its own.
- test_hosts_not_exist failed 5 out of 5 times on its own.
- test_resourcecfg_add failed 5 out of 5 times on its own.
- test_resourcecfg_building_line failed 5 out of 5 times on its own.
- test_resourcecfg_get_one failed 5 out of 5 times on its own.
- test_resourcecfg_not_exist failed 5 out of 5 times on its own.
- test_resourcecfg_setparam failed 5 out of 5 times on its own.

<details><summary>Technical details</summary>Raw verdict: <code>brittle</code></details>

### pook-19664ad: Not proven

The failure came and went, so no single test could be blamed.

- Project: https://github.com/h2non/pook, commit 19664ad90b1b8f33a372ddb8f206fe8b8367f8b0
- Discovery: 105 tests failed in every order; 25 ran alone; 80 more were not checked (over the limit of 25 per project); 25 failed alone too, so they are broken on their own, not because of the order.

What we ran:

- tests/unit/interceptors/urllib3_test.py::test_binary_body passed 5 out of 5 times on its own.
- tests/unit/interceptors/urllib3_test.py::test_binary_body failed 5 out of 5 times in the original run of 255 tests.
- tests/unit/interceptors/urllib3_test.py::test_binary_body failed 1 out of 1 time right after TestUrllib::test_json_response.
- TestUrllib::test_json_response passed 1 out of 1 time right after tests/unit/interceptors/urllib3_test.py::test_binary_body.
- test_binary_body_chunked passed 5 out of 5 times on its own.
- test_binary_body_chunked failed 5 out of 5 times in the original run of 212 tests.
- test_binary_body_chunked failed 1 out of 1 time right after TestStandardUrllib3::test_mocked_response_headers.
- TestStandardUrllib3::test_mocked_response_headers passed 1 out of 1 time right after test_binary_body_chunked.
- test_chunked_response_byte passed 5 out of 5 times on its own.
- test_chunked_response_byte failed 5 out of 5 times in the original run of 236 tests.
- test_chunked_response_byte failed 1 out of 1 time right after TestStandardAiohttp::test_network_mode.
- TestStandardAiohttp::test_network_mode passed 1 out of 1 time right after test_chunked_response_byte.
- test_chunked_response_contains_newline passed 5 out of 5 times on its own.
- test_chunked_response_contains_newline failed 5 out of 5 times in the original run of 225 tests.
- test_chunked_response_contains_newline failed 1 out of 1 time right after TestStandardAiohttp::test_json_response.
- TestStandardAiohttp::test_json_response passed 1 out of 1 time right after test_chunked_response_contains_newline.
- test_chunked_response_empty passed 5 out of 5 times on its own.
- test_chunked_response_empty failed 5 out of 5 times in the original run of 86 tests.
- test_chunked_response_empty failed 1 out of 1 time right after TestUrllib::test_activate_deactivate.
- TestUrllib::test_activate_deactivate passed 1 out of 1 time right after test_chunked_response_empty.
- test_chunked_response_list passed 5 out of 5 times on its own.
- test_chunked_response_list failed 5 out of 5 times in the original run of 177 tests.
- test_chunked_response_list failed 1 out of 1 time right after TestStandardRequests::test_mocked_response_headers.
- TestStandardRequests::test_mocked_response_headers passed 1 out of 1 time right after test_chunked_response_list.
- test_chunked_response_str passed 5 out of 5 times on its own.
- test_chunked_response_str failed 5 out of 5 times in the original run of 219 tests.
- test_chunked_response_str failed 1 out of 1 time right after TestStandardRequests::test_mutli_value_response_headers.
- TestStandardRequests::test_mutli_value_response_headers passed 1 out of 1 time right after test_chunked_response_str.

<details><summary>Technical details</summary>Raw verdict: <code>inconclusive:no-repro</code></details>

### python-ansel-e18fd75: Fails on its own

The test failed every time it ran alone, so test order isn't the cause.

- Project: https://github.com/haney/python-ansel, commit e18fd75b3b21b9168866df1a06d5d4ab0457da6e
- Discovery: 22 tests failed in every order; 22 failed alone too, so they are broken on their own, not because of the order.

What we ran:

- test_decode_invalid_raising_error_handler[+] failed 5 out of 5 times on its own.

<details><summary>Technical details</summary>Raw verdict: <code>brittle</code></details>

### ext_pylib-15a9b5a: Fails on its own

The test failed every time it ran alone, so test order isn't the cause.

- Project: https://github.com/hbradleyiii/ext_pylib, commit 15a9b5a80db87b5f20e03ef6bfa015acf4bf8543
- Discovery: 4 tests failed in every order; 4 failed alone too, so they are broken on their own, not because of the order.

What we ran:

- test_file_create_already_existing_file_replacing failed 5 out of 5 times on its own.

<details><summary>Technical details</summary>Raw verdict: <code>brittle</code></details>

### py-autodoc-a31c36b: Not proven

The failure came and went, so no single test could be blamed.

- Project: https://github.com/heavenshell/py-autodoc, commit a31c36bb19da26931424ee7e118daae5543352b0
- Discovery: 2 tests failed in every order; 2 passed alone, so they were investigated.

What we ran:

- examples/test_gen_each_case.py::TestUnittest::test_foo_bar passed 5 out of 5 times on its own.
- examples/test_gen_each_case.py::TestUnittest::test_foo_bar failed 5 out of 5 times in the original run of 20 tests.
- examples/test_gen_each_case.py::TestUnittest::test_foo_bar failed 1 out of 1 time right after TestAutodoc::test_parse_response.
- TestAutodoc::test_parse_response failed 1 out of 1 time right after examples/test_gen_each_case.py::TestUnittest::test_foo_bar.
- examples/test_gen_each_case.py::TestUnittest::test_get passed 5 out of 5 times on its own.
- examples/test_gen_each_case.py::TestUnittest::test_get failed 5 out of 5 times in the original run of 16 tests.
- examples/test_gen_each_case.py::TestUnittest::test_get failed 1 out of 1 time right after TestRequestsResponse::test_clear_responses.
- TestRequestsResponse::test_clear_responses failed 1 out of 1 time right after examples/test_gen_each_case.py::TestUnittest::test_get.
- examples/test_gen_each_case.py::TestUnittest::test_post passed 5 out of 5 times on its own.
- examples/test_gen_each_case.py::TestUnittest::test_post failed 5 out of 5 times in the original run of 21 tests.
- examples/test_gen_each_case.py::TestUnittest::test_post failed 1 out of 1 time right after test_should_parse_get_request_result.
- test_should_parse_get_request_result failed 1 out of 1 time right after examples/test_gen_each_case.py::TestUnittest::test_post.
- test_index passed 5 out of 5 times on its own.
- test_index failed 5 out of 5 times in the original run of 14 tests.
- test_index failed 1 out of 1 time right after test_should_parse_get_request_result.
- test_should_parse_get_request_result failed 1 out of 1 time right after test_index.
- examples/test_pytest.py::test_post passed 5 out of 5 times on its own.
- examples/test_pytest.py::test_post failed 5 out of 5 times in the original run of 7 tests.
- examples/test_pytest.py::test_post failed 1 out of 1 time right after TestRequestsResponse::test_create_document.
- TestRequestsResponse::test_create_document failed 1 out of 1 time right after examples/test_pytest.py::test_post.
- examples/test_requests.py::TestUnittest::test_foo_bar passed 5 out of 5 times on its own.
- examples/test_requests.py::TestUnittest::test_foo_bar failed 5 out of 5 times in the original run of 17 tests.
- examples/test_requests.py::TestUnittest::test_foo_bar failed 1 out of 1 time right after test_should_parse_get_request_result.
- test_should_parse_get_request_result failed 1 out of 1 time right after examples/test_requests.py::TestUnittest::test_foo_bar.
- examples/test_requests.py::TestUnittest::test_get passed 5 out of 5 times on its own.
- examples/test_requests.py::TestUnittest::test_get failed 5 out of 5 times right after TestRequestsResponse::test_clear_responses.
- examples/test_requests.py::TestUnittest::test_get failed 1 out of 1 time right after TestRequestsResponse::test_clear_responses.
- TestRequestsResponse::test_clear_responses failed 1 out of 1 time right after examples/test_requests.py::TestUnittest::test_get.
- examples/test_requests.py::TestUnittest::test_post passed 5 out of 5 times on its own.
- examples/test_requests.py::TestUnittest::test_post failed 5 out of 5 times in the original run of 23 tests.
- examples/test_requests.py::TestUnittest::test_post failed 1 out of 1 time right after test_should_parse_get_request_result.
- test_should_parse_get_request_result failed 1 out of 1 time right after examples/test_requests.py::TestUnittest::test_post.
- examples/test_unittest.py::TestUnittest::test_foo_bar passed 5 out of 5 times on its own.
- examples/test_unittest.py::TestUnittest::test_foo_bar failed 5 out of 5 times in the original run of 16 tests.
- examples/test_unittest.py::TestUnittest::test_foo_bar failed 1 out of 1 time right after test_should_parse_get_request_result.
- test_should_parse_get_request_result failed 1 out of 1 time right after examples/test_unittest.py::TestUnittest::test_foo_bar.
- examples/test_unittest.py::TestUnittest::test_get passed 5 out of 5 times on its own.
- examples/test_unittest.py::TestUnittest::test_get failed 5 out of 5 times in the original run of 12 tests.
- examples/test_unittest.py::TestUnittest::test_get failed 1 out of 1 time right after test_should_parse_get_request_result.
- test_should_parse_get_request_result failed 1 out of 1 time right after examples/test_unittest.py::TestUnittest::test_get.
- examples/test_unittest.py::TestUnittest::test_post passed 5 out of 5 times on its own.
- examples/test_unittest.py::TestUnittest::test_post failed 5 out of 5 times in the original run of 22 tests.
- examples/test_unittest.py::TestUnittest::test_post failed 1 out of 1 time right after test_should_parse_get_request_result.
- test_should_parse_get_request_result failed 1 out of 1 time right after examples/test_unittest.py::TestUnittest::test_post.
- TestAutodoc::test_parse_response passed 5 out of 5 times on its own.
- TestAutodoc::test_parse_response failed 5 out of 5 times in the original run of 26 tests.
- TestAutodoc::test_parse_response failed 1 out of 1 time right after examples/test_unittest.py::TestUnittest::test_post.
- examples/test_unittest.py::TestUnittest::test_post passed 1 out of 1 time right after TestAutodoc::test_parse_response.
- TestAutodoc::test_parse_responses passed 5 out of 5 times on its own.
- TestAutodoc::test_parse_responses failed 5 out of 5 times in the original run of 26 tests.
- TestAutodoc::test_parse_responses failed 1 out of 1 time right after examples/test_unittest.py::TestUnittest::test_get.
- examples/test_unittest.py::TestUnittest::test_get passed 1 out of 1 time right after TestAutodoc::test_parse_responses.
- TestAutodoc::test_should_change_separators passed 5 out of 5 times on its own.
- TestAutodoc::test_should_change_separators failed 5 out of 5 times in the original run of 23 tests.
- TestAutodoc::test_should_change_separators failed 1 out of 1 time right after examples/test_gen_each_case.py::TestUnittest::test_post.
- examples/test_gen_each_case.py::TestUnittest::test_post passed 1 out of 1 time right after TestAutodoc::test_should_change_separators.

<details><summary>Technical details</summary>Raw verdict: <code>inconclusive:no-repro</code></details>

### scout-bc8047d: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/holzkohlengrill/SCout, commit bc8047daf1ccba1f4f1bb4b09c8de2edff47792a

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### aries-staticagent-python-03833d8: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/hyperledger/aries-staticagent-python, commit 03833d8895fc7b4925518f5e23557b20194bfdb3
- Discovery: 35 tests failed in every order; 25 ran alone; 10 more were not checked (over the limit of 25 per project); 25 failed alone too, so they are broken on their own, not because of the order.

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### python-aws-dataclasses-30bfe90: Skipped: only one test

The project has only one test, so there's no order to change.

- Project: https://github.com/hypoport/python-aws-dataclasses, commit 30bfe90457a83957d10ec18fe7d61439b5b74280

<details><summary>Technical details</summary>Raw verdict: <code>skipped: fewer than two tests: no order to shuffle</code></details>

### identixone-python-232e5df: Install failed

The project's dependencies couldn't be installed, so no tests ran.

- Project: https://github.com/identixone/identixone-python, commit 232e5dfcf98ebe91a3ed433a265be161ee965a5e

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't install</code></details>

### tale-d5554b4: Skipped: only one test

The project has only one test, so there's no order to change.

- Project: https://github.com/irmen/Tale, commit d5554b4dc668dfd9b7c5c5430809c0a7882eabac

<details><summary>Technical details</summary>Raw verdict: <code>skipped: fewer than two tests: no order to shuffle</code></details>

### linux_aio-007d033: Fails on its own

The test failed every time it ran alone, so test order isn't the cause.

- Project: https://github.com/isac322/linux_aio, commit 007d033b42703e9bb4d7cd99ca50e54108215d46
- Discovery: 9 tests failed in every order; 9 failed alone too, so they are broken on their own, not because of the order.

What we ran:

- test_02_read_replace_file failed 5 out of 5 times on its own.
- test_02_read_w_non_zero_offset failed 5 out of 5 times on its own.
- test_02_read_w_rw_flags failed 5 out of 5 times on its own.

<details><summary>Technical details</summary>Raw verdict: <code>brittle</code></details>

### reactobus-841d5c0: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/ivoire/ReactOBus, commit 841d5c0442ffe92fcaec278e07053afe5b93d925

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### pytm-9b2d492: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/izar/pytm, commit 9b2d49221b36f8faa36a6165b2fdcf7c5805d324

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### l293d-e29d739: Tests couldn't start

The test runner couldn't load the tests. Check the imports and the test settings.

- Project: https://github.com/jamesevickery/l293d, commit e29d7397b4cde4d2d466f018279c2df7d2e84cd9

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't collect</code></details>

### compilertools-155383d: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/JGoutin/compilertools, commit 155383db7ab8e5c239f9ebec3d0fd84f9abf7811
- Discovery: 4 tests failed in every order; 4 failed alone too, so they are broken on their own, not because of the order.

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### litedb-c750b90: Tests couldn't start

The test runner couldn't load the tests. Check the imports and the test settings.

- Project: https://github.com/JonathanVusich/litedb, commit c750b9045c353b7f57dddb028410ec67f8b23a46

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't collect</code></details>

### geom-0bb3486: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/josiest/geom, commit 0bb3486b3c4d2c410c21fc504492e1f4d14aca4e

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### django-hug-9c7a384: Tests couldn't start

The test runner couldn't load the tests. Check the imports and the test settings.

- Project: https://github.com/jounderwood/django-hug, commit 9c7a384830ba2bf8f6a98ee9facef4582dccdb1c

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't collect</code></details>

### atlasclient-02b3e7d: Tests couldn't start

The test runner couldn't load the tests. Check the imports and the test settings.

- Project: https://github.com/jpoullet2000/atlasclient, commit 02b3e7d9a6596d1123fc22b6bfed08d60105d19e

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't collect</code></details>

### regex4ocr-565a382: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/juntossomosmais/regex4ocr, commit 565a3825a4154b4d31c7504e4a4539fc09e0c8b0
- Discovery: 15 tests failed in every order; 15 failed alone too, so they are broken on their own, not because of the order.

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### configparse-a2bab1a: Install failed

The project's dependencies couldn't be installed, so no tests ran.

- Project: https://github.com/jyn514/configparse, commit a2bab1a53279e0bcba90f1ccbcf93edf19928161

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't install</code></details>

### python-openflow-89940be: Fails on its own

The test failed every time it ran alone, so test order isn't the cause.

- Project: https://github.com/kytos/python-openflow, commit 89940bed83f8e792f5ed5c9f12346016cd380d6f
- Discovery: 1 test failed in every order; 1 failed alone too, so it is broken on its own, not because of the order.

What we ran:

- test_minimum_size failed 5 out of 5 times on its own.

<details><summary>Technical details</summary>Raw verdict: <code>brittle</code></details>

### goapy-6cc3c35: Skipped: only one test

The project has only one test, so there's no order to change.

- Project: https://github.com/leopepe/GOApy, commit 6cc3c355e5b286a6aef01b83a0c2373a58d01278

<details><summary>Technical details</summary>Raw verdict: <code>skipped: fewer than two tests: no order to shuffle</code></details>

### instabrade-73d027c: No failing test found

Every test passed in every order we tried.

- Project: https://github.com/levi-rs/instabrade, commit 73d027ce2e3b0141c7f1c83567151b5638905355
- Discovery: 6 tests failed in every order; 6 failed alone too, so they are broken on their own, not because of the order.

<details><summary>Technical details</summary>Raw verdict: <code>no victims</code></details>

### dcard-spider-ac64cbc: Unfinished

The run hadn't finished when this report was written.

- Why: The run did not reach a verdict.

<details><summary>Technical details</summary>Raw verdict: <code>open</code></details>

### pyswarms-70c969d: Install failed

The project's dependencies couldn't be installed, so no tests ran.

- Project: https://github.com/ljvmiranda921/pyswarms, commit 70c969d929bb2dab6211765def0431680fc5cb01

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't install</code></details>

### icloud_photos_downloader-999c804: Tests couldn't start

The test runner couldn't load the tests. Check the imports and the test settings.

- Project: https://github.com/lonly7star/icloud_photos_downloader, commit 999c804a02c6db420aeb517700d09d9ba1c5a9df

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't collect</code></details>

### pytest_exact_fixtures-b72bf9d: Not proven

The failure came and went, so no single test could be blamed.

- Project: https://github.com/lrowe/pytest_exact_fixtures, commit b72bf9d7661c65e1535e5fbbddc343fd6120e15c

What we ran:

- test_alternative1 passed 5 out of 5 times on its own.
- test_alternative1 failed 5 out of 5 times right after test_alternative2.
- test_alternative1 failed 1 out of 1 time right after test_alternative2.
- test_alternative2 passed 1 out of 1 time right after test_alternative1.
- test_alternative2 passed 5 out of 5 times on its own.
- test_alternative2 failed 5 out of 5 times right after test_alternative1.
- test_alternative2 failed 1 out of 1 time right after test_alternative1.
- test_alternative1 passed 1 out of 1 time right after test_alternative2.

<details><summary>Technical details</summary>Raw verdict: <code>inconclusive:no-repro</code></details>

### lithoxyl-07f2fa5: Install failed

The project's dependencies couldn't be installed, so no tests ran.

- Project: https://github.com/mahmoud/lithoxyl, commit 07f2fa56244ba7f78b5d23a4af5d37ed991ecc73

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't install</code></details>

### exceltojson-d4c0078: Tests couldn't start

The test runner couldn't load the tests. Check the imports and the test settings.

- Project: https://github.com/malongge/exceltojson, commit d4c0078861ec7882b69585db27ee8f3d07c7bd6e

<details><summary>Technical details</summary>Raw verdict: <code>skipped: won't collect</code></details>
