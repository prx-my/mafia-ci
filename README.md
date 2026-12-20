# Mafia CI: Who Killed the Build?

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=prx-my_mafia-ci&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=prx-my_mafia-ci)

Quality gate: Sonar way (default, unchanged), checked on every push to main by [CI](.github/workflows/ci.yml).

Read every morning's Gazette on the web: [prx-my.github.io/mafia-ci](https://prx-my.github.io/mafia-ci/).

Omega agents run overnight. They find order-dependent pytest victims, prove the culprit by experiment, repair the leak, verify the repair (including the SonarQube gate), and post a morning Gazette to Discord and Slack.

> Work in progress.

## Development

Requires Node ≥ 22.18.

```sh
npm ci
npm test       # vitest with coverage (coverage/lcov.info)
npm run lint   # eslint
npm run build  # tsc
```

Copy `.env.example` to `.env` for secrets. `.env` is git-ignored. The CLI reads `.env` in the project root automatically; variables already set in the environment win.

## Commands (Docker, no keys)

```sh
npm run investigate -- --case mdutils   # prepare, discover (8 shuffled orders), investigate
npm run plug-test                       # SIGKILL the worker after 20 experiments, resume, print the recovery table
npm run resume                          # continue the latest open run from its last checkpoint
npm run evidence -- --case mdutils      # print the case's evidence rows
```

Runs are Omega workflows (`defineWorkflow` + `AgentWorkflowRunner`), checkpointed after every step to `state/runs.json` (`FileWorkflowRunStore`, encrypted with the key in `~/.omega`; set `OMEGA_HOME` to move it). A restart resumes from the latest checkpoint under a new run id and logs `resumed_from` in `runs/<date>.jsonl`. Every experiment is a keyed record in `state/experiments.jsonl`, so a re-run step serves what was recorded and `Repeated` stays 0.

Docker tests live in `tests/sandbox/` and `tests/**/*.docker.test.ts`; without Docker run `npx vitest run --exclude "tests/sandbox/**" --exclude "**/*.docker.test.ts"`.

## Repair (the Doctor)

The Doctor repairs through Tirion, which authenticates on its own (e.g. a Claude plan); it needs no `ANTHROPIC_API_KEY`. It runs when `tirion auth status` reports a provider with status `ok`, or when `MAFIA_REPAIR=on`; otherwise the case records `skipped: tirion not signed in`. Only the leak classification (`classifyLeak`, an Omega agent) needs `ANTHROPIC_API_KEY`: without it the leak class is `skipped: no key` and the Doctor's brief says the leak class is unknown. Cases without a gate repo end as `verified-locally:no-gate`.

## Tirion headless spike

`scripts/spike-tirion.sh` (run from a normal shell) builds a two-file pytest fixture in a temp dir, runs Tirion headless on it with the brief "make test_leak restore the environment" and prints the result JSON and `git diff --stat`.

- Flags used by `src/tirion/worker.ts` checked against `tirion --help` on 0.5.0.983: `-C`, `--prompt`, `--format result-json`, `--result-file`, `--timeout`, `--prompt-permission-mode fail-on-ask`, `--access workspace`, `--max-model-requests`, `--session-id` and `--resume-existing`. Exit 75 means "connection lost, safe to run again" and is treated as retryable.
- The per-session cost cap is `[limits] session_cost_cap_usd` in the worktree's `tirion-settings.toml` (`tirion config explain limits.session_cost_cap_usd`).
- Result (Tirion 0.5.0.983, run from a normal shell): exit 0, `outcome.status` `"completed"`, `session_id` `sess_97272788ed169abf`. The diff is 2 lines in `test_leak.py`: the direct `os.environ` write became `monkeypatch.setenv`, and `pytest test_leak.py test_victim.py` passes.
- Cost field: `usage.session.estimated_usd_micros` (integer micro-USD; `costUsd` = value / 1e6). It is a local estimate (`usd_origin: "local_estimate"`), not billed spend. This run: 142028 (about $0.14), covered by the subscription.
- The first run crashed after Tirion succeeded: `git add --intent-to-add --all` with an exclude pathspec exits 1 ("paths are ignored") when `tirion-settings.toml` is git-ignored. The worker and the script now mark only untracked, non-ignored files, so this works whether or not the settings file is ignored, and the file never ends up in the patch.

## How it was built

Tirion wrote the code and the tests; the [build journal](docs/build-journal.md) lists every session and its commits.

31 Tirion sessions worked in this repo.

Twice the SonarQube gate on main failed, and Tirion fixed every listed issue in sessions `sess_66fb50ca2dddaff8` and `sess_51780e559d897d41`, without suppressions or gate changes.

## Credits

Built with Tirion. Claude Code assisted with planning and review.

- Research and reviews: ChatGPT (Codex).
- Art and design: ChatGPT (Codex) image generation (the title card, office, evidence wall, case file and cat in `assets/report/`).
- Fonts, bundled from [Fontsource](https://fontsource.org) and copied with their licences into each night's `assets/fonts/`:
  - Luckiest Guy by Astigmatic, Apache License 2.0 (`@fontsource/luckiest-guy`), for the masthead and headlines.
  - IBM Plex Sans by IBM, SIL Open Font License 1.1 (`@fontsource/ibm-plex-sans`), for body text.
  - IBM Plex Mono by IBM, SIL Open Font License 1.1 (`@fontsource/ibm-plex-mono`), for test names.

## License

MIT
