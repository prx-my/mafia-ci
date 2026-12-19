# Mafia CI: Who Killed the Build?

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

Copy `.env.example` to `.env` for secrets. `.env` is git-ignored.

## Tirion headless spike

`scripts/spike-tirion.sh` (run from a normal shell) builds a two-file pytest fixture in a temp dir, runs Tirion headless on it with the brief "make test_leak restore the environment" and prints the result JSON and `git diff --stat`.

- Flags used by `src/tirion/worker.ts` checked against `tirion --help` on 0.5.0.983: `-C`, `--prompt`, `--format result-json`, `--result-file`, `--timeout`, `--prompt-permission-mode fail-on-ask`, `--access workspace`, `--max-model-requests`, `--session-id` and `--resume-existing`. Exit 75 means "connection lost, safe to run again" and is treated as retryable.
- The per-session cost cap is `[limits] session_cost_cap_usd` in the worktree's `tirion-settings.toml` (`tirion config explain limits.session_cost_cap_usd`).
- Result (Tirion 0.5.0.983, run from a normal shell): exit 0, `outcome.status` `"completed"`, `session_id` `sess_97272788ed169abf`. The diff is 2 lines in `test_leak.py`: the direct `os.environ` write became `monkeypatch.setenv`, and `pytest test_leak.py test_victim.py` passes.
- Cost field: `usage.session.estimated_usd_micros` (integer micro-USD; `costUsd` = value / 1e6). It is a local estimate (`usd_origin: "local_estimate"`), not billed spend. This run: 142028 (about $0.14), covered by the subscription.
- The first run crashed after Tirion succeeded: `git add --intent-to-add --all` with an exclude pathspec exits 1 ("paths are ignored") when `tirion-settings.toml` is git-ignored. The worker and the script now mark only untracked, non-ignored files, so this works whether or not the settings file is ignored, and the file never ends up in the patch.

## Credits

Built with Tirion. Claude Code assisted with planning and review.

## License

MIT
