# Mafia CI: Who Killed the Build?

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=prx-my_mafia-ci&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=prx-my_mafia-ci)

<p align="center"><img src="assets/report/title.webp" alt="Mafia CI title beside a green-eyed black cat casting the towering shadow of a fedora-wearing detective in a blue-lit corridor" width="720"></p>

A crew of Omega agents that works overnight on one chore: **order-dependent tests in Python projects**. One test leaks state (an environment variable, the working directory, a mock, a global) and a different, innocent test fails later, but only in some orders. Mafia CI finds the victim, proves the culprit by experiment, has Tirion repair the leak, checks the repair, opens a PR that SonarQube must pass, and leaves a morning Gazette in Discord and Slack where a human approves or rejects the fix.

Read each morning's Gazette on the web: [prx-my.github.io/mafia-ci](https://prx-my.github.io/mafia-ci/). `npm run pages` builds that site from the nights committed under `runs/` (never their `raw/` folders), and [pages.yml](.github/workflows/pages.yml) publishes it when a push to main changes `runs/`.

## Try it in 2 minutes

With nothing but Docker installed (Docker Desktop, colima or Docker on Linux):

```sh
git clone https://github.com/prx-my/mafia-ci && cd mafia-ci
docker compose run --rm mafia-ci investigate --case mdutils
```

No keys needed. The first run builds the image, clones `didix21/mdutils` at a pinned commit, runs its suite in shuffled orders and proves an order-dependent test by experiment. It ends with `Case mdutils: proven` and the evidence table: the victim alone, the pair in order, the pair reversed. Run it again and every experiment is served from the record (`0 repeated`). The case state lands in `./state`, the night's runs and Gazette in `./runs`, the cloned project in `~/.mafia-ci/work`, and Omega's store key in `~/.mafia-ci/omega` (keep it, or the saved state can't be read). With colima, clone under your home folder.

To keep Mafia CI always on, fill in `.env` (from `.env.example`) and start the bots with `docker compose --profile bots up -d bots`. There is no Tirion in the container, so it proves culprits but makes no repairs. See [docs/docker.md](docs/docker.md).

## Why this chore

Order-dependent tests stay hidden while the order is fixed, then break CI the day someone adds `pytest-xdist`, `pytest-randomly`, test sharding or a new test file. The failing test is rarely the broken one, so people lose hours blaming the wrong code. Finding the culprit means re-running the suite in many orders, which is slow, boring and well suited to a machine with a whole night.

## How a case works

<img src="assets/report/wall.webp" alt="An evidence wall of test photographs joined by red string" width="400" align="right">

Each case is one Omega workflow with six steps. Omega checkpoints after every step, so a killed process resumes where it stopped.

| Step | Who | What happens |
|---|---|---|
| prepare | sandbox | Clone the repo at a pinned commit and build a Docker image with its test dependencies. |
| discover | Scout (Omega agent) | Run the suite in up to 8 shuffled orders and pick the tests that fail in some orders and pass in others. |
| investigate | Detective (Omega agent) | Prove each victim's culprit by experiment: the victim alone (its alibi), the pair in order, the pair reversed, and a ddmin search for accomplices. |
| doctor | Doctor (Tirion) | Hand the proven case to Tirion, headless, with a brief and a cost cap. Tirion edits a separate worktree and returns a patch. |
| judge | Judge | Check the patch and the result, open a PR and wait for the SonarQube gate (below). |
| record | | Write the case record and evidence rows for the Gazette. |

Every experiment is a keyed record (repo, commit, patch, test order, environment, replicate). A key that already ran is served from the record, never run again, so a restart repeats no work.

## What the Judge checks before a human sees a fix

- **Integrity.** The patch may not delete tests, remove or change any assertion, add `skip`, `xfail`, `sleep(` or ordering plugins or markers, or touch CI or test configuration. It may only edit the paths the case allows, and `conftest.py` only when the case names that file.
- **The failure is gone.** The victim fails 5 out of 5 times after the culprit before the patch, and passes 5 out of 5 after it. It also passes alone, in the reverse order, and in 10 fresh random orders.
- **SonarQube passes.** The Judge pushes the fix as a PR on the target fork and waits for the SonarQube Cloud quality gate. A rejected attempt, including a failed gate, goes back to Tirion once with the reasons; there are two attempts at most. A case without a gate repo ends as `verified-locally:no-gate` and is reported that way.
- **A human decides.** The Gazette's Approve, Reject and Evidence buttons work only after the night ends. Approve merges only a repaired case whose recorded gate and live gate are both green. Nothing merges on its own.

## The morning Gazette

After the night, `npm run gazette` writes the front page and one page per case, and posts a summary to Discord and Slack. It leads with what needs a human, then the proven culprits, the refused repairs and the runs that stopped, with the reason for each. Every claim links to its evidence rows. `npm run score` compares the night with the benchmark ground truth (below) and adds the misses and false positives to the Gazette.

## The benchmark

The night's queue comes from [IDoFT](https://github.com/TestingResearchIllinois/idoft), a public dataset of order-dependent tests in real Python projects. It works through `benchmark/cases.json` first (projects whose fix was accepted upstream, pinned at the commit where the test was still broken), then `benchmark/controls.json`, then `benchmark/backlog.json` (other IDoFT projects at their latest commit), then `benchmark/extra-repos.json` if it exists. No queue file names a test: the agents find victims and culprits by experiment. `benchmark/ground-truth/` holds hand-labelled culprit and victim pairs for the 8 cases whose fix was later accepted upstream, some of them negative cases where any proven pair is a false positive, plus a clean control (mdutils after its fix). The agents never see the labels; the scorer reads them only after the night. See [benchmark/ground-truth/README.md](benchmark/ground-truth/README.md).

## Quick start

Requires Node 22.18 or later and Docker.

```sh
npm ci
cp .env.example .env    # optional; every key is optional, see below
npm run investigate -- --case mdutils
```

`investigate` needs no keys: it prepares, discovers and investigates the `mdutils` case in Docker and prints the evidence.

## Commands

| Command | What it does |
|---|---|
| `npm run investigate -- --case <id>` | Prepare, discover and investigate one case (Docker, no keys). |
| `npm run night -- --hours <h>` | Work the queue for h hours (default 6.5), 2 cases at a time. A restart resumes the same window. |
| `npm run resume [-- --run <id>]` | Continue the latest (or the named) open run from its last checkpoint. |
| `npm run plug-test [-- --case <id> --after <n>]` | Kill the worker with SIGKILL after n experiments (default 20), resume, and print the recovery table. |
| `npm run evidence -- --case <id>` | Print a case's evidence rows. |
| `npm run gazette [-- --night <date> --repost]` | Write the night's Gazette and post it to Discord and Slack, once. |
| `npm run score [-- --night <date>]` | Score the night against the ground truth; writes `runs/<date>/score.{json,md}`. |
| `npm run bots` | Answer the Gazette's Approve, Reject and Evidence buttons. |
| `npm run build-backlog -- --csv <py-data.csv>` | Rebuild `benchmark/backlog.json` (and, with `--write-cases`, `cases.json`) from IDoFT's `py-data.csv`. |
| `npm run pages [-- --runs <dir> --out <dir>]` | Build the GitHub Pages site (default `runs` into `_site`): every committed night's Gazette and an index of nights. |

## The pull-the-plug test

```sh
npm run plug-test
```

This starts an investigation, kills the worker with SIGKILL after 20 recorded experiments, then resumes it. The recovery table shows the new run id, the checkpoint it resumed from, and `Repeated: 0`: no experiment that finished before the kill ran again. The same check runs as a Docker test in `tests/workflow/resume.docker.test.ts`.

Runs are Omega workflows (`defineWorkflow` and `AgentWorkflowRunner`), checkpointed to `state/runs.json` (`FileWorkflowRunStore`, encrypted with the key in `~/.omega`; set `OMEGA_HOME` to move it). A restart logs `resumed_from` in `runs/<date>.jsonl`. The Doctor's Tirion call is keyed too: before calling Tirion it looks for a saved patch or session for the same case and attempt, and reconciles instead of paying for a second edit.

## Keys and limits

Every key lives in `.env` (git-ignored); variables already set in the environment win.

| Key | Needed for | Without it |
|---|---|---|
| `ANTHROPIC_API_KEY` | The Scout and Detective's model decisions and the leak classification (`claude-sonnet-5-5`) | Those decisions record `skipped: no key`; the experiments still run. |
| Tirion sign-in | The Doctor. Tirion signs in on its own (e.g. a Claude plan) and needs no API key. | The case records `skipped: tirion not signed in`. `MAFIA_REPAIR=on` skips the sign-in check. |
| `SONAR_TOKEN`, `GITHUB_TOKEN` | Opening the PR and reading the gate | The case ends as `verified-locally:no-gate`. |
| `DISCORD_*`, `SLACK_*` | Posting the Gazette and answering its buttons ([Discord setup](docs/setup-discord.md), [Slack setup](docs/setup-slack.md)) | The Gazette is written to `runs/<date>/` only. |

Spending is capped: $1.50 per agent run (Omega's spend budget, refused before dispatch) and $15 per night across all runs. The night also stops when the queue is empty or free disk drops below 5 GB.

Omega's anonymous usage telemetry is off: the CLI sets `OMEGA_TELEMETRY=0` unless you set it yourself, and `OMEGA_TELEMETRY=1` opts in.

## Development

```sh
npm test       # vitest with coverage (coverage/lcov.info)
npm run lint   # eslint
npm run build  # tsc
```

Docker tests live in `tests/sandbox/` and `tests/**/*.docker.test.ts`. Without Docker, run `npx vitest run --exclude "tests/sandbox/**" --exclude "**/*.docker.test.ts"`.

CI runs the tests and a SonarQube Cloud scan on every push and PR ([ci.yml](.github/workflows/ci.yml)). The quality gate is the default Sonar way, unchanged.

## How it was built

Tirion wrote the code and the tests, one headless session per task. Claude Code wrote each brief and reviewed the result before committing it with a `Built-with: Tirion` trailer. The [build journal](docs/build-journal.md) lists every session, its cost estimate and its commits. Twice the SonarQube gate on main failed, and Tirion fixed every listed issue without suppressions or gate changes (sessions `sess_66fb50ca2dddaff8` and `sess_51780e559d897d41`, exported in [docs/build-sessions](docs/build-sessions)).

`scripts/spike-tirion.sh` is the first headless check: it builds a two-file pytest fixture, asks Tirion to "make test_leak restore the environment", and prints the result and the diff. On Tirion 0.5.0.983 it turned a direct `os.environ` write into `monkeypatch.setenv` (about $0.14, Tirion's local estimate). The flags `src/tirion/worker.ts` uses were checked against `tirion --help` on that version; exit code 75 ("connection lost, safe to run again") is retried.

## Limits

- Python and pytest only, and only order-dependent failures. Timing, network and randomness flakes are out of scope.
- One target fork (`mdutils-mafia`) has a SonarQube project, so only its repairs reach the gate. Other cases stop at local verification and say so.
- A repair is only as good as the experiments: it is proven for the orders that were tried, not for every possible order.

## Credits

- Built with Tirion. Claude Code planned and reviewed.
- Research and reviews: ChatGPT (Codex).
- Art and design: ChatGPT (Codex) image generation: the title card, office, evidence wall, case file and cat in `assets/report/`.
- Fonts, all under the SIL Open Font License 1.1, shipped as Latin woff2 subsets with their licences in `assets/report/fonts/` and copied into each night's `assets/fonts/`: Chomsky by Fredrick R. Brennan for the nameplate, Newsreader by Production Type for headlines, Source Serif 4 by Adobe (Frank Grießhammer) for body text, and Courier Prime by Quote-Unquote Apps for code and test names.

## License

MIT
