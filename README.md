# Mafia CI: Who Killed the Build?

<p align="center"><img src="assets/report/title.webp" alt="Mafia CI title card: a green-eyed black cat casting the towering shadow of a fedora-wearing detective in a blue-lit corridor" width="720"></p>

**Mafia CI finds the test that breaks your other tests, proves it, fixes it with Tirion, and has SonarQube check the fix, overnight.**

**[Watch the demo on YouTube](https://youtu.be/xy6tGGhCGas)** (2:56): the real night, Tirion at work, the pull-the-plug test and the morning paper.

**A new bug, found and fixed:** Mafia CI proved that one Pyro5 test was breaking another. We found no earlier report of it, and Pyro5's owner has [merged the fix](https://github.com/irmen/Pyro5/pull/121).

[![CI](https://github.com/prx-my/mafia-ci/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/prx-my/mafia-ci/actions/workflows/ci.yml)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=prx-my_mafia-ci&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=prx-my_mafia-ci)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node 22](https://img.shields.io/badge/node-%E2%89%A522.18-339933?logo=nodedotjs&logoColor=white)](package.json)
[![Built with Tirion](https://img.shields.io/badge/built%20with-Tirion-5319e7)](docs/build-journal.md)

Mafia CI is a crew of [Omega](#omega) agents that works through the night on one chore: **order-dependent tests in Python projects**. One test leaks state (an environment variable, the working directory, a file, a mock, a global) and a different, innocent test fails later, but only in some orders. Mafia CI finds the failing test (the victim), proves which test caused it (the culprit) by experiment, has [Tirion](docs/build-journal.md) repair the leak, checks the repair, opens a PR that SonarQube must pass, and leaves a morning paper where a human approves or rejects the fix.

Order-dependent tests stay hidden while the order is fixed, then break CI the day someone adds `pytest-xdist`, `pytest-randomly`, test sharding or a new test file. The failing test is rarely the broken one, so people lose hours blaming the wrong code. Finding the culprit means re-running the suite in many orders: slow, dull work that suits a machine with a whole night.

**Contents:** [The morning paper](#the-morning-paper) · [Proof it works](#proof-it-works) · [Try it in 2 minutes](#try-it-in-2-minutes) · [Add to Discord or Slack](#add-mafia-ci-to-discord-or-slack) · [How a night works](#how-a-night-works) · [Why trust a fix](#why-trust-a-fix) · [Omega](#omega) · [Discord and Slack](#discord-and-slack) · [Commands](#commands) · [Configuration](#configuration) · [Repository map](#repository-map) · [How it was built](#how-it-was-built) · [Limits](#limits-honestly) · [Credits and license](#credits-and-license)

For AI agents: start with [docs/repo-map.md](docs/repo-map.md), which opens with build, test and convention notes for agents, then maps every file and answers "Where is…?" questions. [llms.txt](llms.txt) lists the key documents.

## The morning paper

<p align="center"><img src="docs/images/gazette-a1.webp" alt="Page A1 of the Night Shift Gazette: a newspaper front page with the Mafia CI nameplate, the night's headline, what needs a human and what went wrong" width="720"></p>

The **Night Shift Gazette** is the morning report of a night's work: a web newspaper with a front page (A1) and one page per case ([page A2](docs/images/gazette-a2.webp), [A1 on a phone](docs/images/gazette-a1-phone.webp)), and the same news posted as cards to Discord and Slack. It leads with what needs a human, then the proven culprits, the refused repairs and the runs that stopped, each with its reason and a link to its evidence.

The site is [prx-my.github.io/mafia-ci](https://prx-my.github.io/mafia-ci/), built by `npm run pages` from the nights committed under `runs/` and published by [pages.yml](.github/workflows/pages.yml). The [2026-12-22 night](https://prx-my.github.io/mafia-ci/2026-12-22/) and the 2026-12-21 test night are published there. The landing page shows the first pages of the newest night's paper as a book whose pages turn as you scroll, and a reader that switches between its Discord and Slack cards. On page A1, the evidence clipping sits beside the lead story.

## Proof it works

| Claim | Evidence |
|---|---|
| It ran a whole night unattended | 2026-12-22, 04:17 to 11:00 IST: 6 h 42 min in [the timestamped log](runs/2026-12-22.jsonl), with no restart. 120 cases, 17,688 test runs, 44 proven culprits, 19 fixes that passed all 8 checks, $18.22 of AI. See [the night of 2026-12-22](#the-night-of-2026-12-22) for what went wrong too. |
| A real repair PR passed the SonarQube gate on its exact commit | [prx-my/mdutils-mafia#2](https://github.com/prx-my/mdutils-mafia/pull/2), opened by the 2026-12-22 night: Tirion's fix is +3 lines, test code only, with the labels `mafia-ci`, `order-dependent-test`, `tests-only` and `gate: passed`, and the comment "Verdict: repaired". The gate passed on the PR's head commit `3a64468` ([SonarCloud](https://sonarcloud.io/summary/new_code?id=prx-my_mdutils-mafia&pullRequest=2)). From the start of the case to the verdict: 4 min 54 s, 1 Tirion attempt, 8 of 8 checks. [PR #1](https://github.com/prx-my/mdutils-mafia/pull/1) is the same repair from an earlier test run. Later that day, five more projects were connected, and SonarQube passed a fix in each: [the record](runs/2026-12-22-gate/README.md), including what went wrong. |
| It finds new bugs in real projects | 3 order-dependent tests no one had reported, now filed with a fix as a pull request: cookiecutter ([issue](https://github.com/cookiecutter/cookiecutter/issues/2323), [PR](https://github.com/cookiecutter/cookiecutter/pull/2324)), pydantic-settings ([issue](https://github.com/pydantic/pydantic-settings/issues/1245), [PR, merged](https://github.com/pydantic/pydantic-settings/pull/1246)) and Pyro5 ([issue](https://github.com/irmen/Pyro5/issues/120), [PR, merged](https://github.com/irmen/Pyro5/pull/121)). In all, 11 issues and 10 pull requests were sent upstream. As of 29 December 2026, four are merged, in Pyro5, pydantic-settings, [h5nav](https://github.com/clapeyre/h5nav/pull/9) and [typeguard](https://github.com/agronholm/typeguard/pull/675); the other 6 are open. The owner of sporco fixed that report with [their own commit](https://github.com/bwohlberg/sporco/commit/e9c31009b418750b0a0ad25540b51203973709cb). Every link, and a second Pyro5 leak: [docs/findings.md](docs/findings.md#reported-upstream). |
| It is measured against known answers, misses included | Scratch runs on 2026-12-20 against [hand-labelled ground truth](benchmark/ground-truth/README.md): see [the benchmark](#the-benchmark-honestly) below. **No false accusations; 3 of 6 runnable known bugs caught.** |
| A killed night loses no work | The plug test: mdutils killed with SIGKILL after 20 experiments, then resumed. 20 completed, 0 repeated, 1 interrupted, 0 Tirion calls redone, 0 duplicate patches or PRs, verdict proven. Run it with `npm run plug-test`; the same check is the Docker test [`tests/workflow/resume.docker.test.ts`](tests/workflow/resume.docker.test.ts). |
| This repo passes its own gate | SonarQube project `prx-my_mafia-ci`: the gate passes on `main`. When it failed, Tirion fixed it without suppressions ([build journal](docs/build-journal.md#tirion-acting-on-sonarqube)). CI is green on `main`: [ci.yml](.github/workflows/ci.yml) runs the tests and the scan, and builds the Docker image. |
| Tests | 55 test files, 883 tests, all passing with Docker. |

### The night of 2026-12-22

The night ran on one Mac from 22:47:56 UTC (04:17:56 IST) with a 6.5-hour window. Its [log](runs/2026-12-22.jsonl), [trace](runs/2026-12-22/trace.jsonl) and [paper](https://prx-my.github.io/mafia-ci/2026-12-22/) are committed as they are.

| Outcome | Cases |
|---|---|
| Fixed, and the PR passed the SonarQube gate (mdutils) | 1 |
| Fixed, passed all 8 local checks; no gate for that project | 18 |
| Fix refused by the Judge | 8 |
| Culprit proven, no fix made | 17 |
| No order-dependent test found | 27 |
| Fails on its own, so order isn't the cause | 10 |
| Inconclusive | 6 |
| Couldn't be tested | 31 |
| Stopped early | 2 |

The 18 include cookiecutter, pydantic-settings, Pyro5, typeguard and six. The 120 cases cover 117 projects. Most come from [IDoFT](https://github.com/TestingResearchIllinois/idoft), a public dataset of projects with order-dependent tests, so many of these bugs were already known; the agents are never told which tests are involved. The cookiecutter, pydantic-settings and Pyro5 leaks were first found in test runs on 2026-12-20 and were put at the front of the queue. The night itself sends nothing to these projects. Later that day, 11 of the leaks were [reported upstream](docs/findings.md#reported-upstream).

What went wrong:

- **It has no clean ending.** The window closed at 10:47 IST and the last open case was still running at about 11:02 when the external drive holding the project dropped off. The log has no `night-finished` line, and the paper was built afterwards from the saved records.
- **The run store outgrew its format.** From 09:15 IST, 55 cases logged a `case-error` because the store had become too big to save as one string. 54 of them had already recorded their verdict; `reframe` was lost. Fixed the same day by Tirion ([`17ec87c`](https://github.com/prx-my/mafia-ci/commit/17ec87c)): each suspect was saved with its own copy of the whole test order, and now only the order's seed is saved.
- **The $15 budget ran out at 09:15 IST.** The night went on proving culprits without AI, so the 17 cases proven after that have no fix.

### The benchmark, honestly

Scratch runs on 2026-12-20, scored against [`benchmark/ground-truth/`](benchmark/ground-truth/):

| Case | Result |
|---|---|
| mdutils | Proven. All 7 culprits match the ground truth; 4 of 8 victims found in that run. A later discovery fix (`4e1dd74`: tests that always fail are run alone before being ruled out) targets the missed victims; it has not been re-measured yet. |
| breathe | Proven: exactly the 3 ground-truth culprits. |
| pyro5 @ `55bec91` | Proved a new pair (`testProxyAnnotations` → `testCustomHandshake`) but missed the IDoFT victim `test_compat_config`. |
| pygraph | Inconclusive, no repro: a miss. |
| pingouin | Skipped: the suite won't collect (`ModuleNotFoundError py.builtin`). |
| clashogram, regex4ocr, the mdutils-clean control | No victims, which is correct. |

Other results:

- **Full pipeline on cookiecutter:** verdict `verified-locally:no-gate` (it had no gate repo then). One Tirion attempt; all 8 Judge checks pass. The fix makes the fixture `yield` and `shutil.rmtree` only the folders it created.
- **Case memory:** two mdutils runs, the second from a fresh state holding only the first run's memory. Same 4 verdicts and culprits. With memory, the Scout put the new victims first, and the remembered victim took 33 experiments instead of 114. The total stayed at 224, so the night was not faster overall. It remembers and goes after new failures first, and never changes a verdict.

## Try it in 2 minutes

With only Docker installed (Docker Desktop, colima or Docker on Linux):

```sh
git clone https://github.com/prx-my/mafia-ci && cd mafia-ci
docker compose run --rm mafia-ci investigate --case mdutils
```

No keys needed. The first run builds the image (about 3 minutes, 763 MB), clones `didix21/mdutils` at a pinned commit, runs its suite in shuffled orders and proves an order-dependent test by experiment. It ends with `Case mdutils: proven` and the evidence table: the victim alone, the pair in order, the pair reversed. Checked on 2026-12-21 from a clean copy: proven in 2 min 11 s from a fresh work folder.

Run it again and every experiment is served from the record (`0 repeated`). What lands where ([compose.yaml](compose.yaml)):

- the case state in `./state`;
- the night's runs and Gazette in `./runs`;
- the cloned project in `~/.mafia-ci/work`;
- Omega's store key in `~/.mafia-ci/omega`. Keep it, or the saved state can't be read.

With colima, clone under your home folder. The container drives the host's Docker through its socket, which amounts to root on the host; run it only on a machine you control. Details: [docs/docker.md](docs/docker.md).

To keep Mafia CI always on, fill in `.env` (from `.env.example`) and start the bots with `docker compose --profile bots up -d --build bots`. There is no Tirion in the container, so it proves culprits but makes no repairs.

### Without Docker for Mafia CI itself

Requires Node 22.18 or later, and Docker for the test containers.

```sh
npm ci
npm run investigate -- --case mdutils
```

`investigate` needs no keys: it prepares, discovers and investigates the `mdutils` case in Docker and prints the evidence. Copy `.env.example` to `.env` only when you need the optional keys ([Configuration](#configuration)).

## Add Mafia CI to Discord or Slack

Mafia CI is self-hosted: the bot is a process (`npm run bots`, or the `bots` service in Docker) on the machine that runs the night. A chat app only shows what that process posts and passes your button presses back to it.

### Discord: add the Mafia CI bot to a server

<p><a href="https://discord.com/oauth2/authorize?client_id=1584267401317584938&amp;scope=bot+applications.commands&amp;permissions=35840"><img src="https://img.shields.io/badge/Add%20Mafia%20CI%20to%20your%20Discord%20server-5865F2?style=for-the-badge&amp;logo=discord&amp;logoColor=white" alt="Add Mafia CI to your Discord server"></a></p>

The link asks for the scopes `bot` and `applications.commands` (for `/goodnight`, `/wakeup` and `/nightshift`), and the permissions View Channel, Send Messages and Attach Files (1024 + 2048 + 32768 = 35840). Attach Files carries the Gazette's art and the evidence page.

This invites the bot Prakhar runs for the hackathon demo. The demo bot runs around the clock on a server, and posts the Gazette to the demo channel. To run your own, create your own bot with [docs/setup-discord.md](docs/setup-discord.md) (about 5 minutes) and invite it with the same link, with your application id (Developer Portal → your app → **General Information**) in place of `1584267401317584938`:

```text
https://discord.com/oauth2/authorize?client_id=<your application id>&scope=bot+applications.commands&permissions=35840
```

### Slack: create Mafia CI in your workspace

There is no hosted Slack app to install. Mafia CI's Slack app uses Socket Mode without public distribution, and such an app can't be installed into other workspaces, so each workspace creates its own from [`slack/manifest.yml`](slack/manifest.yml). This link opens Slack's "Create app" with that manifest filled in (its comment lines left out):

<p><a href="https://api.slack.com/apps?new_app=1&amp;manifest_yaml=display_information%3A%0A%20%20name%3A%20Mafia%20CI%0A%20%20description%3A%20The%20Night%20Shift%20Gazette%2C%20order-dependent%20test%20cases%20proven%20and%20repaired%20overnight.%0A%20%20background_color%3A%20%22%231d1c1d%22%0Afeatures%3A%0A%20%20bot_user%3A%0A%20%20%20%20display_name%3A%20Mafia%20CI%0A%20%20%20%20always_online%3A%20false%0A%20%20slash_commands%3A%0A%20%20%20%20-%20command%3A%20%2Fgoodnight%0A%20%20%20%20%20%20description%3A%20%22Night%20falls%3A%20start%20the%20night%20shift%20%28operators%29%22%0A%20%20%20%20%20%20usage_hint%3A%20%22%5Bhours%2C%20default%206.5%2C%20at%20most%208%5D%22%0A%20%20%20%20%20%20should_escape%3A%20false%0A%20%20%20%20-%20command%3A%20%2Fwakeup%0A%20%20%20%20%20%20description%3A%20%22Town%2C%20wake%20up%3A%20deliver%20the%20morning%20paper%22%0A%20%20%20%20%20%20should_escape%3A%20false%0A%20%20%20%20-%20command%3A%20%2Fnightshift%0A%20%20%20%20%20%20description%3A%20How%20the%20night%20shift%20is%20doing%0A%20%20%20%20%20%20should_escape%3A%20false%0Aoauth_config%3A%0A%20%20scopes%3A%0A%20%20%20%20bot%3A%0A%20%20%20%20%20%20-%20chat%3Awrite%0A%20%20%20%20%20%20-%20commands%0A%20%20%20%20%20%20-%20files%3Awrite%0Asettings%3A%0A%20%20interactivity%3A%0A%20%20%20%20is_enabled%3A%20true%0A%20%20org_deploy_enabled%3A%20false%0A%20%20socket_mode_enabled%3A%20true%0A%20%20token_rotation_enabled%3A%20false%0A"><img src="https://img.shields.io/badge/Create%20Mafia%20CI%20in%20your%20Slack%20workspace-4A154B?style=for-the-badge&amp;logo=slack&amp;logoColor=white" alt="Create Mafia CI in your Slack workspace"></a></p>

Then:

1. Install the app to your workspace.
2. Copy the `xoxb-` bot token, and make an `xapp-` app-level token with the scope `connections:write`.
3. Put both in `.env` with `SLACK_CHANNEL_ID`, and run `/invite @Mafia CI` in that channel.

The full guide is [docs/setup-slack.md](docs/setup-slack.md).

## How a night works

<p align="center"><img src="docs/images/pipeline.svg" alt="From a broken order to the morning paper: the Scout finds failures in 8 shuffled orders, the Detective proves the cause, the Doctor (Tirion) writes a fix, the Judge checks it and requires a green SonarQube gate, and the Gazette delivers the paper to Discord and Slack; every step is checkpointed, so a crash resumes with 0 repeated experiments" width="820"></p>

<p align="center"><img src="docs/images/night-and-morning.svg" alt="Night falls, town wakes up: at 01:00 the schedule or /goodnight starts the night, the crew finds, proves, repairs and checks overnight, and at 09:00 the schedule or /wakeup delivers the paper to Discord, Slack and the web" width="820"></p>

Each case is one Omega workflow of six steps: prepare, discover, investigate, doctor, judge, record ([`src/workflow/steps.ts`](src/workflow/steps.ts), run by [`src/workflow/night.ts`](src/workflow/night.ts)). Omega checkpoints after every step, so a killed process resumes where it stopped. Every experiment is a keyed record (repo, commit, patch, test order, environment, replicate): a key that already ran is served from the record, never run again. The night loop ([`src/workflow/nightly.ts`](src/workflow/nightly.ts)) works the queue ([`src/queue/queue.ts`](src/queue/queue.ts)) two cases at a time, and stops at the deadline, when the queue is empty, or when free disk drops below 5 GB. Reaching the $15 night budget does not end the night: model calls and repairs stop, and the experiments go on.

### 1. Scout

The Scout clones the project at a pinned commit, builds a Docker image with its test dependencies, and runs the suite in up to 8 shuffled orders. It picks the tests that fail in some orders and pass in others, and runs tests that always fail alone before ruling them out. It also decides the order in which suspects are worth the night's budget (new victims first).

Code: [`src/agents/scout-agent.ts`](src/agents/scout-agent.ts), `prepareStep` and `discoverStep` in [`src/workflow/steps.ts`](src/workflow/steps.ts), the Docker runner [`src/sandbox/runner.ts`](src/sandbox/runner.ts), [`src/sandbox/test-deps.ts`](src/sandbox/test-deps.ts), the pytest plugin [`sandbox/mafia_runner.py`](sandbox/mafia_runner.py) and the test image [`docker/Dockerfile`](docker/Dockerfile).

### 2. Detective

The Detective proves each victim's culprit by experiment: the victim alone (its alibi), the pair in order, the pair reversed, and a delta-debugging (ddmin) search for accomplices. It classifies the leak (cwd, env, mock, global, time, file or other) and decides when a case is inconclusive.

Code: [`src/detective/investigate.ts`](src/detective/investigate.ts), [`src/detective/minimise.ts`](src/detective/minimise.ts), [`src/agents/detective-agent.ts`](src/agents/detective-agent.ts), `investigateStep` in [`src/workflow/steps.ts`](src/workflow/steps.ts).

### 3. Doctor (Tirion)

The Doctor hands the proven case to Tirion, headless, with a brief and a $1.50 cost cap per session. Tirion edits a separate git worktree and returns a patch. Before calling Tirion, the Doctor looks for a saved patch or session for the same case and attempt, so a restart never pays for a second edit. There are at most 2 attempts per case.

Code: [`src/agents/doctor.ts`](src/agents/doctor.ts), [`src/tirion/worker.ts`](src/tirion/worker.ts), [`src/tirion/auth.ts`](src/tirion/auth.ts), `doctorStep` in [`src/workflow/steps.ts`](src/workflow/steps.ts).

### 4. Judge

The Judge checks the patch against the integrity rules, re-runs the experiments with and without it (8 checks, below), pushes the fix as a PR on the target fork, and waits for the SonarQube quality gate on that exact commit. A rejected attempt, a failed gate included, goes back to Tirion once with the reasons.

Code: [`src/judge/integrity.ts`](src/judge/integrity.ts), [`src/judge/verify.ts`](src/judge/verify.ts), [`src/judge/github.ts`](src/judge/github.ts), [`src/judge/pr-body.ts`](src/judge/pr-body.ts), [`src/judge/sonar.ts`](src/judge/sonar.ts), `judgeStep` in [`src/workflow/steps.ts`](src/workflow/steps.ts).

### 5. The Gazette

After the night, `recordStep` writes each case record, and `npm run gazette` writes the paper and posts it. Every sentence is built from the night's recorded facts; model prose is used only when it passes the plain-word and number checks. `npm run score` compares the night with the benchmark ground truth and adds the misses and false positives.

Code: [`src/report/gazette.ts`](src/report/gazette.ts) (the facts), [`src/report/gazette-page.ts`](src/report/gazette-page.ts) and [`src/report/newspaper.ts`](src/report/newspaper.ts) (page A1), [`src/report/case-page.ts`](src/report/case-page.ts) (pages A2+), [`src/report/night-log.ts`](src/report/night-log.ts) (the night's log and "What went wrong"), [`src/report/copy.ts`](src/report/copy.ts) (the words), [`src/report/score.ts`](src/report/score.ts) (scoring), and [`src/notify/`](src/notify/) (posting).

## Why trust a fix

<p align="center"><img src="docs/images/evidence-chain.svg" alt="How a fix earns trust: the victim fails 5 of 5 times after the culprit, passes alone and in reverse; Tirion patches it; the Judge runs 8 checks; a PR opens; SonarQube must pass on that exact commit; a human approves, and Approve refuses a PR that changed since the gate passed" width="820"></p>

- **Integrity rules** ([`src/judge/integrity.ts`](src/judge/integrity.ts)). The patch may not delete tests, remove or change any assertion, add `skip`, `xfail`, `sleep(` or ordering plugins or markers, or touch CI or test configuration. It may only edit the paths the case allows, and `conftest.py` only when the case names that file.
- **The 8 checks** ([`src/judge/verify.ts`](src/judge/verify.ts)), each named in plain words:
  1. **integrity:** the patch follows the rules above;
  2. **repro-before:** without the patch, the victim fails 5 out of 5 times after the culprit;
  3. **baseline:** the suite in its default order, before the patch, so failures that have nothing to do with order are known;
  4. **repro-after:** with the patch, the victim passes 5 out of 5 times after the culprit;
  5. **alone:** with the patch, the victim and each culprit pass on their own;
  6. **reverse:** the pair passes in reverse order;
  7. **full-suite:** the whole suite in its normal order has no failures beyond the ones that were already there;
  8. **fresh-orders:** the suite passes in 10 fresh random orders.
- **A pull request** on the target fork, written for someone who has never heard of Mafia CI ([`src/judge/pr-body.ts`](src/judge/pr-body.ts)), with labels and a verdict comment.
- **The SonarQube gate on the exact commit** ([`src/judge/sonar.ts`](src/judge/sonar.ts)). The Judge polls SonarQube Cloud until the analysis of that PR is for the commit it pushed (full sha, never a prefix). A result for an older push counts as pending, never as a pass. A case without a gate repo ends as `verified-locally:no-gate` and is reported that way.
- **A human decides** ([`src/notify/review.ts`](src/notify/review.ts)). Approve, Reject and Evidence work only after the night ends. Approve merges only a `repaired` case whose recorded gate passed, whose PR head is still the commit that gate passed, and whose live gate for that commit is still OK. A PR that changed since gets "changed since SonarQube passed it; wait for the new analysis", and nothing merges. Nothing merges on its own.

## Omega

<p align="center"><img src="docs/images/omega.svg" alt="Three Omega packages, three jobs: omega-core checkpoints workflow steps to the run store, omega-memory recalls past cases as hints and never verdicts, omega-sdk scores with evaluate() and traces with traced() to trace.jsonl" width="820"></p>

Mafia CI uses three Omega packages, pinned to `1.5.0` in [package.json](package.json):

- **`@future-agi/omega-core`: checkpointed workflows and the run store.** Each case is a `defineWorkflow` run by `AgentWorkflowRunner`, checkpointed to `state/runs.json` (`FileWorkflowRunStore`, encrypted with Omega's store key). A restart resumes from the latest checkpoint under a new run id and logs `resumed_from` in `runs/<night>.jsonl`. The Scout and Detective are Omega agents ([`src/agents/crew.ts`](src/agents/crew.ts)) with a $1.50 spend budget per run, refused before dispatch. Code: [`src/workflow/night.ts`](src/workflow/night.ts).
- **`@future-agi/omega-memory`: case memory.** Solved cases are remembered per repository under `state/case-memory/`. The Scout and Detective recall them to try past culprits first. A memory is a hint for tonight's experiments, never a verdict. Code: [`src/store/case-memory.ts`](src/store/case-memory.ts).
- **`@future-agi/omega-sdk`: evaluation and tracing.** `evaluate()` scores the night against the ground truth and writes `runs/<night>/eval.json` ([`src/report/score.ts`](src/report/score.ts)). `traced()` records each step and agent call as one span per line in `runs/<night>/trace.jsonl`, holding ids and outcomes only, never test output or environment values ([`src/workflow/trace.ts`](src/workflow/trace.ts)).

**Telemetry is off by default.** The CLI sets `OMEGA_TELEMETRY=0` unless you set it yourself ([`src/cli.ts`](src/cli.ts)), `compose.yaml` sets it to `0`, and `OMEGA_TELEMETRY=1` opts in.

## Discord and Slack

| The front-page card | A case card |
|---|---|
| <img src="docs/images/discord-front.webp" alt="The Gazette's front-page card in Discord: the night's headline, its totals and the Needs your attention list" width="400"> | <img src="docs/images/discord-card.webp" alt="A Mafia CI case card in Discord: what broke, who did it, how we know, the fix and the checks, with the Evidence, Approve and Reject buttons" width="400"> |
| The front page in Slack: the night's headline, What happened and Where it stands as bullets | A case card in Slack: who did it, how we know, and the fix's diff with red and green squares |
| <img src="docs/images/slack-front.webp" alt="The Gazette's front page in Slack: the night's headline, then What happened and Where it stands as bullet lists" width="400"> | <img src="docs/images/slack-card.webp" alt="A Mafia CI case card in Slack: who did it, how we know, and the fix's diff with a red square before each removed line and a green square before each added line" width="400"> |

<sub>Screenshots taken before the fixes that remove stray backslashes from test-name links.</sub>

The Slack cards use headings and bullets built only from the night's facts. Slack can't colour text, so the fix's diff marks removed lines with 🟥 and added lines with 🟩.

**The cards.** The Gazette posts a front card with the night's totals and "Needs your attention", then one card per case: what broke, who did it, how we know, the fix and the checks. Discord gets Components V2 messages ([`src/notify/discord.ts`](src/notify/discord.ts)) and Slack gets Block Kit ([`src/notify/slack.ts`](src/notify/slack.ts)); both use the same words ([`src/notify/cards.ts`](src/notify/cards.ts), [`src/notify/format.ts`](src/notify/format.ts)). Each case has buttons:

- **🔁 Evidence** (everyone): a private reply with the case's evidence and its page ([`src/notify/review.ts`](src/notify/review.ts)).
- **✅ Approve** (operators): merges the PR only under the conditions in [Why trust a fix](#why-trust-a-fix).
- **❌ Reject** (operators): asks for a reason, then closes the PR with it as a comment.

**The commands** ([`src/notify/narrator.ts`](src/notify/narrator.ts)), told by the town's Mafia narrator:

| Command | Who | What it does |
|---|---|---|
| `/goodnight [hours]` | operators | Starts the night shift for `hours` (default 6.5, at most 8) in the background, logging to `runs/<night>/night.log` with timestamps. It answers "🌙 Night falls on the build. Everyone close your eyes. The night shift is out with N cases in the queue and will be back by HH:MM." |
| `/wakeup` | operators to post; anyone elsewhere | Posts the paper with "☀️ Town, wake up. Here is what happened while you slept." If the night is still out, it says how far it got and offers **Print the early edition**. In any other channel (another server), anyone gets a copy of today's paper once it is out, once per channel. |
| `/nightshift` | everyone | The status line, privately: running or done, cases done, when it is back. |

**Operators** ([`src/notify/operators.ts`](src/notify/operators.ts)) are listed in `MAFIA_OPERATORS_DISCORD` (user or role ids) and `MAFIA_OPERATORS_SLACK` (user ids). With the list empty, operator actions refuse and say which variable to set; they are never open to everyone.

**The schedule** ([`src/workflow/schedule.ts`](src/workflow/schedule.ts)). While `npm run bots` runs, the bot starts the night at `MAFIA_NIGHT_AT` (default 01:00) if none ran tonight, and posts the paper at `MAFIA_PAPER_AT` (default 09:00) if it is not out, in the machine's local time. `MAFIA_SCHEDULE=off` turns it off. No cron is involved.

**The early edition** ([`src/workflow/stop.ts`](src/workflow/stop.ts), [`src/workflow/start.ts`](src/workflow/start.ts)). Print the early edition sends the night a SIGTERM: the experiments in progress finish and are checkpointed, no new one starts, and the paper of what is done is posted as "Early edition: the night shift was called in at HH:MM." A later night resumes the work and repeats none of it.

Setup: [docs/setup-discord.md](docs/setup-discord.md) and [docs/setup-slack.md](docs/setup-slack.md) (with the app manifest [slack/manifest.yml](slack/manifest.yml)).

## Commands

The commands listed by `src/cli.ts` (`node dist/src/cli.js help`), plus two package scripts:

<details open>
<summary>All commands</summary>

| Command | What it does |
|---|---|
| `npm run investigate -- --case <id>` | Prepare, discover and investigate one case (Docker, no keys). |
| `npm run resume [-- --run <id>]` | Continue the latest (or the named) open run from its last checkpoint. |
| `npm run plug-test [-- --case <id> --after <n>]` | Kill the investigation with SIGKILL after n recorded experiments (default 20), resume, and print the recovery table. |
| `npm run evidence -- --case <id>` | Print a case's evidence rows. |
| `node dist/src/cli.js run --case <id>` | The full case: investigate, then repair with Tirion, judge and record. Run `npm run build` first; there is no npm script. In Docker: `docker compose run --rm mafia-ci run --case <id>`. |
| `npm run night -- --hours <h>` | Work the queue (benchmark, backlog, extras) for h hours (default 6.5), 2 cases at a time. A restart resumes the same window; SIGTERM stops it cleanly after the experiments in progress. |
| `npm run gazette [-- --night <date> --repost]` | Write the latest (or the named) ended night's Gazette and evidence pages, then post it to Discord and Slack where configured, once. `--repost` posts it again. |
| `npm run score [-- --night <date>]` | Score the latest (or the named) ended night against the benchmark ground truth; writes `runs/<date>/score.{json,md}` and `eval.json`. |
| `npm run bots` | Answer the Gazette's Approve, Reject and Evidence buttons and the `/goodnight`, `/wakeup` and `/nightshift` commands, and run the daily schedule. |
| `npm run build-backlog -- --csv <py-data.csv>` | Package script: rebuild `benchmark/backlog.json` (and, with `--write-cases`, `cases.json`) from IDoFT's `py-data.csv` ([`scripts/build-backlog.ts`](scripts/build-backlog.ts)). |
| `npm run pages [-- --runs <dir> --out <dir>]` | Package script: build the GitHub Pages site (default `runs` into `_site`) ([`scripts/pages-site.ts`](scripts/pages-site.ts)). |

Options for every CLI command: `--state <dir>` (default `state`), `--runs <dir>` (default `runs`), `--cases <dir>` (default `cases`), `--benchmark <dir>` (default `benchmark`). In Docker, `docker compose run --rm mafia-ci <command> [flags]` matches `npm run <command> -- [flags]`.

Development: `npm test` (vitest with coverage), `npm run lint` (eslint), `npm run build` (tsc). Docker tests live in `tests/sandbox/` and `tests/**/*.docker.test.ts`; without Docker, run `npx vitest run --exclude "tests/sandbox/**" --exclude "**/*.docker.test.ts"`.

</details>

## Configuration

Every key lives in `.env` (git-ignored; copy [`.env.example`](.env.example)). Variables already set in the environment win ([`src/envfile.ts`](src/envfile.ts)). Every key is optional for `investigate`.

<details open>
<summary>Variables in .env.example</summary>

| Variable | What it does | Needed? |
|---|---|---|
| `ANTHROPIC_API_KEY` | The Omega agents' model calls: Scout and Detective decisions, leak classification and the Gazette's prose. Without it, those decisions record `skipped: no key` and the experiments still run. The Doctor does not use it. | Optional. **Sensitive.** |
| `MAFIA_REPAIR` | `on` runs the Doctor without checking `tirion auth status`. By default the Doctor needs Tirion signed in (e.g. on a Claude plan), or the case records `skipped: tirion not signed in`. | Optional. |
| `DISCORD_BOT_TOKEN` | The Discord bot's token. | Required for Discord. **Sensitive.** |
| `DISCORD_CHANNEL_ID` | The channel the Gazette posts to; slash commands are registered on its server. | Required for Discord. |
| `SLACK_BOT_TOKEN` | The Slack app's bot token (`xoxb-…`). | Required for Slack. **Sensitive.** |
| `SLACK_APP_TOKEN` | The app-level token for Socket Mode (`xapp-…`). | Required for Slack. **Sensitive.** |
| `SLACK_CHANNEL_ID` | The channel the Gazette posts to. | Required for Slack. |
| `MAFIA_OPERATORS_DISCORD` | Comma-separated Discord user or role ids allowed to run `/goodnight`, the early edition, a `/wakeup` that posts, Approve and Reject. Nobody when empty. | Optional (operator actions refuse without it). |
| `MAFIA_OPERATORS_SLACK` | The same, as comma-separated Slack user ids. | Optional (operator actions refuse without it). |
| `MAFIA_SCHEDULE` | `on` or `off` (default `on`): the bot's daily night and paper. | Optional. |
| `MAFIA_NIGHT_AT` | When the bot starts the night, `HH:MM` local time (default `01:00`). Must be before `MAFIA_PAPER_AT`. | Optional. |
| `MAFIA_PAPER_AT` | When the bot posts the paper, `HH:MM` local time (default `09:00`). | Optional. |
| `SONAR_TOKEN` | Reads the SonarQube Cloud gate (CI also uses it for the scan). Public projects also answer without it. | Optional. **Sensitive.** |
| `GITHUB_TOKEN` | GitHub access for `gh`, which opens and merges the repair PRs. Without PR access, a case ends as `verified-locally:no-gate`. | Optional. **Sensitive.** |

</details>

Set outside `.env`: `MAFIA_WORK_ROOT` (where projects are cloned; default `~/.mafia-ci/work`, [`src/sandbox/runner.ts`](src/sandbox/runner.ts)), `OMEGA_TELEMETRY` (see [Omega](#omega)) and `MAFIA_LOG_TIMESTAMPS` (set to `1` by `/goodnight` so `night.log` lines carry times). `gh` must be logged in on the machine that runs the bots.

Spending is capped: $1.50 per agent run (Omega's spend budget, [`src/agents/crew.ts`](src/agents/crew.ts)), $1.50 per Tirion session ([`src/agents/doctor.ts`](src/agents/doctor.ts)) and $15 per night across all runs ([`src/workflow/budget.ts`](src/workflow/budget.ts)).

## Repository map

```text
src/          the product: CLI, agents, workflow, sandbox, judge, report, notify (TypeScript)
tests/        vitest tests, offline with fakes; *.docker.test.ts and tests/sandbox/ need Docker
sandbox/      the pytest plugin that runs tests in a given order inside the container
docker/       the per-project test image (mafia-py)
scripts/      build-backlog, pages-site and the headless Tirion spike
site/         the landing page: template, styles, the book and card-reader scripts, and a sample paper
benchmark/    the night's queue (IDoFT cases, controls, backlog) and hand-labelled ground truth
cases/        single cases for investigate (mdutils)
assets/       the Gazette's art and fonts
docs/         setup guides, Docker guide, findings, build journal, repo map, design, images
slack/        the Slack app manifest
.github/      CI (tests, SonarQube scan, image build) and the Pages publisher
```

The full map, file by file, with a "Where is…?" index and the data each run writes: [docs/repo-map.md](docs/repo-map.md).

## How it was built

For the WeMakeDevs "Night Shift" hackathon, by Prakhar ([prx-my](https://github.com/prx-my)).

- **Prakhar** came up with Mafia CI and steered it from the first idea: set the direction, asked for every piece, reviewed each change closely and kept every agent inside its sandbox.
- **The agents did the typing.** **Tirion** wrote the product code and tests, one headless session per task. **Claude Code** turned Prakhar's direction into briefs, checked the results and made the commits. **ChatGPT (Codex)** made the research, design mockups and diagrams Prakhar asked for.

Of the first 145 commits on `main`, 134 carry a `Built-with: Tirion` trailer and 11 carry `Built-with: Claude Code` (the empty first commit, the hand-labelled ground truth, a benchmark pin, two design mockups, a repo-map note, publishing and re-rendering the 2026-12-21 test night, and the 2026-12-22 night's log, paper and write-up). The [build journal](docs/build-journal.md) lists every Tirion session up to its last update, with its time, cost estimate and commits, and how Tirion fixed each SonarQube gate failure on this repo. Check the trailers yourself:

```sh
git log --format='%(trailers:key=Built-with)' | sort | uniq -c
```

## Limits, honestly

- **Repairs need Tirion on the host.** The Docker image has no Tirion, so in a container Mafia CI proves culprits but makes no repairs.
- **Six projects have a SonarQube gate:** mdutils, cookiecutter, pydantic-settings, Pyro5, six and h5nav, each through its own public copy. Every other case ends as `verified-locally:no-gate` and says so.
- **Python and pytest only,** and only order-dependent failures. Timing, network and randomness flakes are out of scope.
- **Memory doesn't make nights faster yet.** It reorders the work toward new failures; the total number of experiments stayed the same.
- **The fix for very long nights hasn't had a full night yet.** After about 5 hours the 2026-12-22 night could no longer save its run store ([details](#the-night-of-2026-12-22)). The fix is tested on a case with 2,000 tests and 500 suspects, not on another 6-hour run.
- A repair is proven for the orders that were tried, not for every possible order.

## Credits and license

- Directed by Prakhar. Code by Tirion. Briefs and reviews by Claude Code. Research, design mockups and diagrams by ChatGPT (Codex).
- Art: ChatGPT (Codex) image generation: the title card, office, evidence wall, case file and cat in [`assets/report/`](assets/report/).
- Fonts, all under the SIL Open Font License 1.1, shipped as Latin woff2 subsets with their licences in [`assets/report/fonts/`](assets/report/fonts/): Chomsky by Fredrick R. Brennan for the nameplate, Newsreader by Production Type for headlines, Source Serif 4 by Adobe (Frank Grießhammer) for body text, and Courier Prime by Quote-Unquote Apps for code and test names.
- The order-dependent test data comes from [IDoFT](https://github.com/TestingResearchIllinois/idoft).

Licensed under the MIT License: see [LICENSE](LICENSE).
