# Five repairs through SonarQube, 22 December 2026, 19:23 to 21:03 IST

A separate run, later the same day as the [6 h 42 min night](../2026-12-22.jsonl). None of its numbers are part of that night's. Five projects the night had repaired without a SonarQube gate got a public copy and a SonarQube Cloud project, and Mafia CI ran their cases again.

| Case | Checks | SonarQube, on the exact commit | Log |
|---|---|---|---|
| six | 8 of 8 | passed, [PR #1](https://github.com/prx-my/six-mafia/pull/1) at `b1b12ea` | [part 1](part-1.jsonl) |
| h5nav | first fix refused (`fresh-orders`), second 8 of 8 | passed, [PR #1](https://github.com/prx-my/h5nav-mafia/pull/1) at `2004c63` | [part 1](part-1.jsonl) |
| Pyro5 | 8 of 8 | passed, [PR #1](https://github.com/prx-my/pyro5-mafia/pull/1) at `b54e34b` | [part 1](part-1.jsonl) |
| cookiecutter | 8 of 8 | passed, [PR #1](https://github.com/prx-my/cookiecutter-mafia/pull/1) at `237efc2` | [part 2](part-2-cookiecutter.jsonl) |
| pydantic-settings | 8 of 8 | passed, [PR #1](https://github.com/prx-my/pydantic-settings-mafia/pull/1) at `f7313d8` | [part 3](part-3-pydantic-settings.jsonl) |

4,643 test runs in all, and $5.82 of AI by the run's own count.

## What went wrong

- **It was not unattended.** SonarQube's GitHub app had no access to the new copies at first. A person granted it, and the pull requests for six and h5nav were closed and reopened so that SonarQube would scan them. Their code was not touched.
- **Two cases failed the first time.** A second run of a case reopened the earlier run's Tirion session. For cookiecutter and pydantic-settings, Tirion answered that nothing was left to change, and the empty patch stopped the case. Tirion fixed that in `81d50b2`, and both cases ran again on the fixed version, each in a new session.
- **Three fixes were not made from scratch.** six, h5nav and Pyro5 continued their Tirion sessions from earlier runs. Their edits, checks and SonarQube results are new.

The logs are as the run wrote them, except that home and work folder paths are shortened in part 1.
