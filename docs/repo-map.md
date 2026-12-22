# Repository map

## For AI agents

Mafia CI is a TypeScript (Node 22) tool that finds order-dependent tests in Python projects overnight, proves the culprit by experiment, has Tirion repair the leak, checks the repair with 8 checks and a SonarQube gate on the PR's exact commit, and reports in a morning Gazette (web, Discord, Slack). Its agents run on Omega (`@future-agi/omega-*`, pinned to 1.5.0).

### Read first

1. [README.md](../README.md): what it does, the evidence, the commands and the configuration.
2. [docs/repo-map.md](repo-map.md): every file, a "Where is…?" index, and the data each run writes.

### Build, test, lint

```sh
npm ci
npm run build   # tsc into dist/
npm test        # vitest with coverage (coverage/lcov.info)
npm run lint    # eslint
```

Tests under `tests/sandbox/` and `tests/**/*.docker.test.ts` need a Docker socket. Without Docker:

```sh
npx vitest run --exclude "tests/sandbox/**" --exclude "**/*.docker.test.ts"
```

### Conventions

- **Plain English in anything a user reads** (the Gazette, cards, PR bodies, docs): short sentences, no insider words such as internal step names or jargon. `tests/report/plain-words.test.ts` and `tests/report/typography.test.ts` check the rendered pages.
- **Tests run offline with fakes.** No network, no model and no Tirion in unit tests; use the fakes in `tests/workflow/fake-*.ts`, `tests/agents/mock-model.ts` and `tests/report/fixtures.ts`. Only Docker tests touch Docker.
- **Keep every committed file under 1 MB.**
- **Commits carry a `Built-with:` trailer** (`Built-with: Tirion` or `Built-with: Claude Code`); see [docs/build-journal.md](build-journal.md#how-to-check).
- No SonarQube suppressions (`// NOSONAR`) and no changes to the quality gate; fix the issue instead.
- Spawn external programs through `bin()` in `src/bin.ts`, never through `PATH`.
- Give every array sort a compare function and avoid backtracking regexes; the lint rules enforce both.

### Never

- **Never read `.env`.** It holds real tokens. Use `.env.example` for the variable names.
- Never commit `state/`, `runs/**/raw/`, `patches/`, `worktrees/` or secrets.

A file-by-file map of Mafia CI, for people and AI agents. Start with the [README](../README.md) for what the project does. This page answers where things live: [the files](#the-files), a [Where is…? index](#where-is) and the [data on disk](#data-on-disk).

All paths are relative to the repository root. "Exports" names the main exported functions, classes, types and constants, not every one.

## The files

### Root

| File | What it is |
|---|---|
| `README.md` | The project overview, evidence, commands and configuration. |
| `llms.txt` | An index of the key documents in the llms.txt format. |
| `LICENSE` | MIT License. |
| `package.json` | npm scripts (`build`, `test`, `lint`, `investigate`, `resume`, `plug-test`, `evidence`, `night`, `gazette`, `score`, `bots`, `build-backlog`, `pages`), Node `>=22.18`, and the exact-pinned dependencies (Omega 1.5.0, `discord.js`, `@slack/bolt`). |
| `package-lock.json` | The npm lockfile. |
| `tsconfig.json` | TypeScript settings; `tsc` builds into `dist/`. |
| `vitest.config.ts` | Vitest: builds `dist/` once (`tests/build-once.ts`), then runs `tests/**/*.test.ts` in Node, v8 coverage of `src/` into `coverage/` (text and lcov). |
| `eslint.config.js` | ESLint with typescript-eslint and `eslint-plugin-regexp` (rules against super-linear regexes) and a required compare function for every sort. |
| `sonar-project.properties` | SonarQube Cloud: organization `prx-my`, project `prx-my_mafia-ci`, sources `src`, tests `tests`, coverage from `coverage/lcov.info`. |
| `Dockerfile` | The conductor image: Mafia CI itself (Node 22, git, the Docker client), driving the host's Docker through a mounted socket. |
| `compose.yaml` | Docker Compose: the `mafia-ci` service (any CLI command) and the `bots` service (profile `bots`, needs `.env`), with the socket, work root, `./state`, `./runs` and Omega-key mounts. |
| `.dockerignore` | What the image build leaves out. |
| `.env.example` | Every `.env` variable, blank, with a comment each. Copy it to `.env`. |
| `.gitignore` | Ignores `node_modules/`, `dist/`, `coverage/`, `.env`, `state/`, `worktrees/`, `patches/`, `.cache/`, `runs/**/raw/`, `_site/` and Python caches. |

### `.github/`

| File | What it is |
|---|---|
| `.github/workflows/ci.yml` | CI on every push and PR: the `test` job (`npm ci && npm test`, then the SonarQube Cloud scan) and the `image` job (`docker build` of the conductor image, `docker compose config --quiet`). |
| `.github/workflows/pages.yml` | Publishes the Gazette site to GitHub Pages when a push to `main` changes `runs/`: `npm run pages -- --runs runs --out _site`, then deploy. |

### `src/`: the product

**Entry point and helpers**

| File | What it does | Exports |
|---|---|---|
| `src/cli.ts` | The CLI behind every npm script: parses arguments, loads `.env`, keeps Omega telemetry off, and runs `investigate`, `run`, `resume`, `plug-test`, `night`, `gazette`, `score`, `bots` and `evidence`. Holds the HELP text and the plug test. | `main`, `parseArgs`, `loadCaseFile`, `formatEvidence`, `recoveryTable`, `runPlugTest`, `PLUG_TEST_KILL_AFTER`, `defaultTelemetryOff`, `logLine` |
| `src/envfile.ts` | Reads `.env` with Node's `util.parseEnv`; blank values and variables already set are skipped. | `loadEnvFile`, `envFileUpdates` |
| `src/bin.ts` | Finds `docker`, `git`, `gh` and `tirion` in fixed directories rather than through `PATH`. | `resolveBin`, `bin`, `searchDirs` |
| `src/strings.ts` | Small string helpers without backtracking regexes. | `trimTrailingSlashes`, `byCodeUnits` |

**`src/agents/`: the Omega crew**

| File | What it does | Exports |
|---|---|---|
| `src/agents/crew.ts` | The Omega app for the Scout and Detective: model (`claude-sonnet-5-5`), provider, the $1.50 per-run spend budget, cost metering, and `skipped: no key` without an Anthropic key. | `createCrewApp`, `resolveProvider`, `CLAUDE_MODEL`, `RUN_SPEND_BUDGET`, `SKIPPED_NO_KEY`, `costMeter`, `AgentDecision` |
| `src/agents/scout-agent.ts` | The Scout: discovery orders (at most 8), which suspects to skip, the order to spend the budget on them (new victims first), and the handoff to the Detective. | `scout`, `rankSuspects`, `settled`, `MAX_DISCOVERY_ORDERS`, `RepoFacts`, `ScoutDecision` |
| `src/agents/detective-agent.ts` | The Detective's decisions: leak classification into `cwd`, `env`, `mock`, `global`, `time`, `file`, `other`, and when a case is inconclusive. | `classifyLeak`, `decideCase`, `ruleDecision`, `LEAK_CLASSES`, `MAX_CASE_EXPERIMENTS` |
| `src/agents/doctor.ts` | The Doctor: writes Tirion's brief for a proven case and runs capped repair attempts (at most 2, $1.50 each). | `doctor`, `buildBrief`, `TIRION_COST_CAP_USD`, `MAX_REPAIR_ATTEMPTS`, `LeakClass` |

**`src/detective/`: the experiments**

| File | What it does | Exports |
|---|---|---|
| `src/detective/investigate.ts` | Proves a victim's culprit: the alibi (victim alone), the repro (pair in order), the reverse control, and accomplices; builds the evidence rows. Tries recalled culprits first. | `investigate`, `evenSample`, `Verdict`, `EvidenceRow`, `Investigation` |
| `src/detective/minimise.ts` | Delta debugging (Zeller's ddmin) over the tests before a victim. | `ddmin` |

**`src/sandbox/`: running pytest in Docker**

| File | What it does | Exports |
|---|---|---|
| `src/sandbox/runner.ts` | Clones a repo at a commit, builds its `mafia-py` image, installs it (with fallbacks), lists tests and runs one order in a container; parses results. | `prepareRepo`, `runOrder`, `listTests`, `workRoot`, `workdirName`, `imageTag`, `pytestRunArgs`, `checkSubdir` |
| `src/sandbox/test-deps.ts` | Installs a project's declared test dependencies and modules found missing, best effort. | `installMissingModules`, `declaredTestExtras`, `testRequirementFiles`, `distributionFor` |
| `src/sandbox/collection.ts` | Explains a suite that won't collect. | `collectionFailureReason`, `isPytestExit` |

**`src/store/`: durable records**

| File | What it does | Exports |
|---|---|---|
| `src/store/records.ts` | Append-only JSONL: a torn last line (crash mid-write) is ignored; real corruption throws. | `readRecords`, `appendRecord` |
| `src/store/experiments.ts` | Keyed experiments: a key (repo, commit, patch, order, environment, replicate) that already ran is served from the record. | `ExperimentStore`, `experimentKey`, `runOrServe` |
| `src/store/effects.ts` | Journal of external effects (Tirion calls, PRs): `begin` before, `complete` after, so a restart can reconcile. | `EffectJournal` |
| `src/store/case-memory.ts` | Case memory on `@future-agi/omega-memory`: one record per solved case, scoped to its repo; recalled as hints, never verdicts. | `CaseMemory`, `caseSentence`, `provesSomething`, `KnownCase` |

**`src/workflow/`: cases and nights**

| File | What it does | Exports |
|---|---|---|
| `src/workflow/steps.ts` | The six case steps (prepare, discover, investigate, doctor, judge, record), their ids and timeouts, the case state and record, verdicts, discovery (including running always-failing tests alone), and the runs log. | `prepareStep`, `discoverStep`, `investigateStep`, `doctorStep`, `judgeStep`, `recordStep`, `STEP_IDS`, `caseVerdict`, `findSuspects`, `alwaysFailing`, `checkAlone`, `caseRecordPath`, `writeCaseRecord`, `appendRunsLog`, `CaseRecord`, `CaseState` |
| `src/workflow/night.ts` | Runs a case as an Omega workflow (`defineWorkflow`, `AgentWorkflowRunner`, `FileWorkflowRunStore`), checkpoints every step, resumes after a crash, finds stale runs, counts repeats and duplicate effects. | `Night` (`start`, `resume`, `openRuns`), `buildWorkflow`, `isStale`, `readRunsLog`, `WORKFLOW_IDS`, `NightPaths` |
| `src/workflow/nightly.ts` | The night loop: two cases at a time until the deadline, an empty queue, low disk (5 GB) or a stop; the night's window survives a restart. | `runNightly`, `openWindow`, `cleanupCase`, `CASE_CONCURRENCY`, `MIN_FREE_DISK_BYTES` |
| `src/workflow/budget.ts` | The $15 night spend cap, summed from `spend.jsonl`. | `NightBudget`, `NIGHT_CAP_USD` |
| `src/workflow/start.ts` | Starts a night detached (as `/goodnight` does), with a heartbeat, `caffeinate` on macOS and `night.log`; reports the night's status. | `startNight`, `claimNight`, `nightStatus`, `parseHours`, `DEFAULT_NIGHT_HOURS`, `MAX_NIGHT_HOURS`, `nightLogFile` |
| `src/workflow/stop.ts` | The clean stop on SIGTERM (the early edition): no new experiment or step starts; running ones finish and are recorded. | `NightStop`, `NightStopped`, `stopOnSigterm` |
| `src/workflow/schedule.ts` | The bot's daily schedule: the night at `MAFIA_NIGHT_AT`, the paper at `MAFIA_PAPER_AT`, with catch-up. | `scheduleConfig`, `scheduleTick`, `startSchedule` |
| `src/workflow/trace.ts` | Omega SDK `traced()` spans for steps and agent calls, written to `runs/<night>/trace.jsonl`. | `span`, `agentOutcome`, `fileTraceSink`, `tracePath` |

**`src/tirion/`: the repair worker**

| File | What it does | Exports |
|---|---|---|
| `src/tirion/worker.ts` | Runs Tirion headless in a worktree with a cost cap and a scrubbed environment; reconciles a saved patch or session before retrying; retries exit code 75. | `runTirion`, `execTirion`, `tirionEnv`, `tirionPaths`, `tirionResultFile`, `effectId`, `isEmptyPatch`, `NO_CHANGE_NOTE`, `TIRION_SCRUBBED_ENV` |
| `src/tirion/auth.ts` | Checks `tirion auth status --json`; `MAFIA_REPAIR=on` skips the check. | `repairReady`, `tirionSignedIn`, `SKIPPED_TIRION_NOT_SIGNED_IN` |

**`src/judge/`: checking a repair**

| File | What it does | Exports |
|---|---|---|
| `src/judge/integrity.ts` | The patch rules: no deleted tests or changed assertions, no skip, xfail, sleep or ordering tricks, no CI or test-config edits, only allowed paths. | `checkIntegrity`, `diffStats`, `isTestPath` |
| `src/judge/verify.ts` | The 8 checks (integrity, repro-before, baseline, repro-after, alone, reverse, full-suite, fresh-orders) and the case judgement over up to 2 attempts, including the gate. | `verifyRepair`, `judgeCase`, `judgeAttempt`, `N_REPRO`, `K_FRESH_ORDERS`, `CheckName` |
| `src/judge/github.ts` | The PR on the target fork via `gh`/`git`: branch, labels, open or reuse, head sha, verdict comment; the gate targets by case id and the Pages URL. | `openPr`, `postVerdict`, `prHeadSha`, `ensureLabels`, `checkTarget`, `PR_LABELS`, `GATE_TARGETS`, `targetFor`, `GAZETTE_PAGES_URL` |
| `src/judge/pr-body.ts` | The PR description in plain words. | `prBody`, `isTestsOnly`, `MAX_BODY_CHARS` |
| `src/judge/sonar.ts` | Polls SonarQube Cloud for the PR's gate and accepts it only for the exact commit sha. | `waitForGate`, `sameSha`, `GateStatus`, `GATE_POLL_MS` |

**`src/queue/`**

| File | What it does | Exports |
|---|---|---|
| `src/queue/queue.ts` | The night's work queue in tier order (`cases.json`, `controls.json`, `backlog.json`, `extra-repos.json`) and building it from IDoFT's CSV. | `WorkQueue`, `buildQueueFiles`, `parseCsv`, `normalizeProjectUrl`, `QUEUE_FILES` |

**`src/report/`: the Gazette and scoring**

| File | What it does | Exports |
|---|---|---|
| `src/report/gazette.ts` | Builds the night's facts from the records, checks model prose (plain words, no unknown numbers), renders the Markdown Gazette, saves and loads it. | `buildGazette`, `loadNight`, `renderGazette`, `writeProse`, `saveGazette`, `readSavedGazette`, `latestNight`, `GazetteFacts` |
| `src/report/gazette-page.ts` | Page A1, the front page, as one static HTML file (no script, no network); copies the art and fonts. | `renderGazettePage`, `copyNightAssets`, `copyNightFonts`, `escapeHtml`, `safeExternalUrl`, `caseFileNames` |
| `src/report/newspaper.ts` | The shared newspaper style and sentences for A1 and the case pages; the font list and licences. | `paperStyle`, `fontFaces`, `REPORT_FONTS`, `FONT_LICENCES`, `caseWords`, `statusSentence`, `scoreSentence` |
| `src/report/case-page.ts` | Pages A2, A3, …: one newspaper page per case. | `renderCasePage` |
| `src/report/evidence-page.ts` | Writes `runs/<night>/cases/<file>.html` for every case and re-renders them with new prose. | `writeEvidencePages`, `renderEvidencePage`, `evidencePagePath`, `refreshCasePages` |
| `src/report/night-log.ts` | The night's log of a case (on A2) and "What went wrong" (on A1), timed from the run store and runs log. | `nightLog`, `readRunTimes`, `repeatsByCase` |
| `src/report/copy.ts` | The copy desk: pure functions that turn facts into short plain sentences. | `verdictCopy`, `offlineLead`, `shortReason`, `leakCopy`, `orderSummary`, `aloneChecksSentence` |
| `src/report/score.ts` | Scores a night against the ground truth, as an Omega SDK `evaluate()`; writes `score.json`, `score.md` and `eval.json`. | `scoreNight`, `evaluateNight`, `scoreRecords`, `readGroundTruth`, `scoreTable` |

**`src/notify/`: Discord, Slack and the morning review**

| File | What it does | Exports |
|---|---|---|
| `src/notify/cards.ts` | The card words shared by Discord and Slack: status, who did it, proof, fix, checks, footer, the Evidence reply and the front page's lead. | `cardStatus`, `whoDidIt`, `proofRows`, `checksSummary`, `evidenceTests`, `frontLead`, `tallyLine` |
| `src/notify/format.ts` | The notification's title, attention list and per-platform escaping and clipping. | `gazetteTitle`, `attentionList`, `proofLine`, `checksLine`, `DISCORD`, `SLACK` |
| `src/notify/discord.ts` | Discord: Components V2 messages, posting, buttons, slash-command registration and the bot. | `caseMessage`, `totalsMessage`, `postGazetteToDiscord`, `handleInteraction`, `registerDiscordCommands`, `DISCORD_COMMANDS`, `startDiscordBot`, `clipTexts` |
| `src/notify/slack.ts` | Slack: Block Kit messages, image uploads, buttons, the Reject dialog, commands over Socket Mode. | `caseBlocks`, `totalsBlocks`, `postGazetteToSlack`, `registerSlackHandlers`, `registerSlackCommands`, `SLACK_COMMANDS`, `startSlackBot` |
| `src/notify/narrator.ts` | The Mafia narrator behind `/goodnight`, `/wakeup`, `/nightshift` and the early edition. | `Narrator`, `WAKEUP_INTRO`, `earlyIntro` |
| `src/notify/operators.ts` | Who is an operator (`MAFIA_OPERATORS_DISCORD`, `MAFIA_OPERATORS_SLACK`) and the refusal message. | `operatorIds`, `operatorRefusal`, `OPERATOR_VARS` |
| `src/notify/review.ts` | Approve, Reject and Evidence: refuses while the night is open; Approve merges only with the gate OK on the PR's current head. | `createReviewer`, `nightIsOpen`, `isPublicNight`, `REVIEW_ACTIONS` |
| `src/notify/publish.ts` | Writes the Gazette files and posts them once per night (`posted.json`); starts the bots. | `writeGazetteFiles`, `publishGazette`, `startBots`, `readPosted` |

### `scripts/`

| File | What it does | Exports |
|---|---|---|
| `scripts/build-backlog.ts` | `npm run build-backlog -- --csv <py-data.csv> [--out benchmark] [--write-cases]`: builds `backlog.json` (and `cases.json`) from IDoFT's CSV. | (script) |
| `scripts/pages-site.ts` | `npm run pages`: copies every published `runs/<night>/` (one with an `index.html`) to `_site/<night>/`, never `raw/` or `posted.json`. Writes the landing page from `site/index.html`, with the newest night's pages for the book and the archive of nights. Copies `site/`'s static files, puts Lenis in `vendor/` and the Slack title art in `assets/title.png`, writes `robots.txt` and `sitemap.xml`, and copies `llms.txt`. | `buildSite`, `publishedNights`, `paperPages`, `paperFor`, `renderArchive`, `renderLanding` |
| `scripts/spike-tirion.sh` | The first headless Tirion check: a two-file pytest fixture, one Tirion run, the result and diff. | (shell) |

### `site/`: the landing page

`npm run pages` copies these files into the site and fills in the template.

| File | What it is |
|---|---|
| `site/index.html` | The landing page template, with `{{name}}` slots that `scripts/pages-site.ts` fills in (the site's address, the book's pages, the archive). |
| `site/base.css`, `site/print.css` | The page styles: fonts, layout, newsprint and type. |
| `site/about/index.html` | The About page, at `/about/`: what Mafia CI is, the night of 22 December 2026, what went wrong and where to check each claim. Static, with no script. |
| `site/about/about.css` | The About page's own layout, on top of `site/base.css` and `site/print.css`. |
| `site/flip.css`, `site/flip.js` | The page-turning book: the newest night's pages, turned as you scroll. |
| `site/night.js` | The hero, the demo replay and the card reader that switches between the Discord and Slack cards. |
| `site/paper.js` | Draws the hero's front page as a sheet of crumpled newsprint with WebGL 2, moving with the mouse and the scroll. Without WebGL 2, the page shows a still picture instead. |
| `site/assets/` | Images (the art, card screenshots, logos) and fonts. |
| `site/sample/2026-12-20/` | The sample paper shown before any night is published. |

### `sandbox/`, `docker/`, `slack/`, `cases/`

| File | What it is |
|---|---|
| `sandbox/mafia_runner.py` | The pytest plugin (`-p mafia_runner`) that runs tests in the given order inside the container and reports each result. |
| `docker/Dockerfile` | The per-project test image, `mafia-py:<python>-<hash>`, built on the host's Docker (not the conductor `Dockerfile`). |
| `slack/manifest.yml` | The Slack app manifest: scopes, Socket Mode and the `/goodnight`, `/wakeup`, `/nightshift` commands. |
| `cases/mdutils.json` | The single case `investigate --case mdutils` reads: repo, pinned commit, Python version. |

### `benchmark/`

| File | What it is |
|---|---|
| `benchmark/cases.json` | Queue tier 1: IDoFT projects whose fix was accepted upstream, pinned where the test was still broken (beam, mdutils, …). |
| `benchmark/controls.json` | Queue tier 2: the clean control, mdutils after its fix (`mdutils-clean`). |
| `benchmark/backlog.json` | Queue tier 3: other IDoFT projects at their latest commit (built by `build-backlog`). |
| `benchmark/ground-truth/README.md` | How the hand labels are made and scored (`victim`, `self-polluting`, `brittle`, negative kinds). |
| `benchmark/ground-truth/*.json` | Hand-labelled culprit and victim pairs: `beam`, `breathe`, `clashogram`, `mdutils`, `mdutils-clean`, `pingouin`, `pygraph`, `pyro5`, `regex4ocr`. The agents never see them; only the scorer reads them, after the night. |

No queue file names a test: the agents find victims and culprits by experiment.

### `assets/`

| File | What it is |
|---|---|
| `assets/report/title.webp`, `title.png` | The title card (README hero). |
| `assets/report/cat-avatar.png` | The bot's avatar for Discord and Slack. |
| `assets/report/cat.webp`, `wall.webp`, `night-office.webp`, `file.webp` | The Gazette's art: the cat, the evidence wall, the night office, the case file. |
| `assets/report/fonts/` | Chomsky, Newsreader, Source Serif 4 and Courier Prime as woff2 subsets, each with its OFL licence text. Copied into every night's `assets/fonts/`. |

### `docs/`

| File | What it is |
|---|---|
| `docs/repo-map.md` | This map. |
| `docs/findings.md` | The leaks Mafia CI found in real projects, and the mdutils case with its live PR. |
| `docs/build-journal.md` | Every Tirion session with its commits, the totals, and Tirion fixing SonarQube gate failures. |
| `docs/build-sessions/sess_*.html` | Two exported Tirion sessions (the first two SonarQube fixes), secrets redacted. |
| `docs/docker.md` | Running Mafia CI in Docker: mounts, repairs, nights, cleanup. |
| `docs/setup-discord.md` | Creating and configuring the Discord bot; the commands, schedule and buttons. |
| `docs/setup-slack.md` | Creating and configuring the Slack app; reinstalling after manifest changes. |
| `docs/design/gazette-newspaper/mockup.html`, `mockup-fixes.html`, `fonts/` | The approved newspaper design mockups the Gazette pages follow. |
| `docs/images/gazette-a1.webp`, `gazette-a2.webp`, `gazette-a1-phone.webp` | Screenshots of the web Gazette. |
| `docs/images/discord-front.webp`, `discord-card.webp` | Screenshots of the Discord front-page card and a case card. |
| `docs/images/slack-front.webp`, `slack-card.webp` | Screenshots of the Slack front page and a case card. |
| `docs/images/pipeline.svg`, `night-and-morning.svg`, `evidence-chain.svg`, `omega.svg` | Diagrams used in the README. |

### `tests/`

Vitest, one folder per `src/` folder. Tests run offline with fakes (`tests/workflow/fake-*.ts`, `tests/agents/mock-model.ts`, `tests/report/fixtures.ts`). Only `tests/sandbox/` and `*.docker.test.ts` need Docker. Fixtures: `tests/fixtures/odrepo/` (a tiny order-dependent pytest project) and `tests/fixtures/leaks/`.

## Where is…?

| Question | Answer |
|---|---|
| Where is the SonarQube gate checked? | `waitForGate` in `src/judge/sonar.ts` (polls until the analysis is for the PR's exact sha), called from `judgeCase` in `src/judge/verify.ts`. |
| Where is the gate re-checked before a merge? | `approve` in `createReviewer`, `src/notify/review.ts`: the PR head must equal the recorded gate sha and the live gate must be OK. |
| Where is a crash resumed? | `Night.resume` in `src/workflow/night.ts` (from the latest checkpoint in `state/runs.json`); `npm run resume` in `src/cli.ts`. |
| Where are experiments kept from running twice? | `ExperimentStore` and `runOrServe` in `src/store/experiments.ts`. |
| Where is a second Tirion call avoided after a crash? | `EffectJournal` in `src/store/effects.ts` and the reconcile step in `runTirion`, `src/tirion/worker.ts`. |
| Which test proves the plug test? | `tests/workflow/resume.docker.test.ts` (real Docker: SIGKILL mid-investigation, no repeated experiment) and `tests/workflow/resume.test.ts` (the same with fakes). The recovery table is tested in `tests/workflow/cli.test.ts`. |
| Where is the plug test itself? | `runPlugTest` in `src/cli.ts`, run by `npm run plug-test`. |
| Where are Discord commands registered? | `registerDiscordCommands` and `DISCORD_COMMANDS` in `src/notify/discord.ts` (globally, when `npm run bots` starts; copies of the paper in other channels: `postPaperElsewhere` in `src/notify/publish.ts`). |
| Where are Slack commands handled? | `registerSlackCommands` in `src/notify/slack.ts`; declared in `slack/manifest.yml`. |
| Where is the Gazette's HTML made? | Page A1: `renderGazettePage` in `src/report/gazette-page.ts` with `src/report/newspaper.ts`. Pages A2+: `renderCasePage` in `src/report/case-page.ts`, written by `writeEvidencePages` in `src/report/evidence-page.ts`. |
| Where is the Gazette's Markdown and data made? | `buildGazette`, `renderGazette` and `saveGazette` in `src/report/gazette.ts`. |
| Where are leak classes defined? | `LEAK_CLASSES` in `src/agents/detective-agent.ts`; the type `LeakClass` in `src/agents/doctor.ts`. |
| Where are the integrity rules? | `checkIntegrity` in `src/judge/integrity.ts`. |
| Where are the 8 checks? | `verifyRepair` and `CheckName` in `src/judge/verify.ts`. |
| Where is the PR opened and labelled? | `openPr`, `ensureLabels` and `PR_LABELS` in `src/judge/github.ts`; its body is `prBody` in `src/judge/pr-body.ts`. |
| Where is the verdict comment posted? | `postVerdict` in `src/judge/github.ts`. |
| Where is ddmin? | `ddmin` in `src/detective/minimise.ts`. |
| Where is a culprit proven? | `investigate` in `src/detective/investigate.ts`. |
| Where are tests run in a given order? | `runOrder` in `src/sandbox/runner.ts`, with the plugin `sandbox/mafia_runner.py`. |
| Where are always-failing tests run alone? | `alwaysFailing` and `checkAlone` in `src/workflow/steps.ts`. |
| Where are the six case steps? | `STEP_FUNCTIONS` and the `*Step` functions in `src/workflow/steps.ts`. |
| Where is Tirion called? | `runTirion` and `execTirion` in `src/tirion/worker.ts`, from `doctor` in `src/agents/doctor.ts`. |
| Where is Tirion's brief written? | `buildBrief` in `src/agents/doctor.ts`. |
| Where are API keys kept away from Tirion? | `TIRION_SCRUBBED_ENV` and `tirionEnv` in `src/tirion/worker.ts`. |
| Where is the $15 night budget? | `NightBudget` in `src/workflow/budget.ts`. |
| Where is the $1.50 agent budget? | `RUN_SPEND_BUDGET` in `src/agents/crew.ts`. |
| Where does the night stop on low disk? | `MIN_FREE_DISK_BYTES` and `runNightly` in `src/workflow/nightly.ts`. |
| Where is the early edition (clean stop)? | `NightStop` and `stopOnSigterm` in `src/workflow/stop.ts`; the button in `Narrator.earlyEdition`, `src/notify/narrator.ts`. |
| Where is the 01:00/09:00 schedule? | `scheduleConfig`, `scheduleTick` and `startSchedule` in `src/workflow/schedule.ts`. |
| Where does `/goodnight` start a night? | `Narrator.goodnight` in `src/notify/narrator.ts`, calling `startNight` in `src/workflow/start.ts`. |
| Where are operators checked? | `operatorRefusal` in `src/notify/operators.ts`. |
| Where is the Evidence reply built? | `evidence` in `src/notify/review.ts`, with `evidenceTests` and `fitReply` in `src/notify/cards.ts`. |
| Where is case memory? | `CaseMemory` in `src/store/case-memory.ts`. |
| Where is the night scored? | `scoreNight` and `evaluateNight` (Omega `evaluate()`) in `src/report/score.ts`. |
| Where is `trace.jsonl` written? | `span` (Omega `traced()`) and `fileTraceSink` in `src/workflow/trace.ts`. |
| Where is telemetry turned off? | `defaultTelemetryOff` in `src/cli.ts`; `OMEGA_TELEMETRY: "0"` in `compose.yaml`. |
| Where is `.env` loaded? | `loadEnvFile` in `src/envfile.ts`, called from `main` in `src/cli.ts`. |
| Where is the queue order? | `WorkQueue` and `QUEUE_FILES` in `src/queue/queue.ts`. |
| Where is the work root? | `workRoot` in `src/sandbox/runner.ts` (`MAFIA_WORK_ROOT`, default `~/.mafia-ci/work`). |
| Where are plain words enforced? | `src/report/copy.ts`, the prose checks in `src/report/gazette.ts`, and the tests `tests/report/plain-words.test.ts` and `tests/report/typography.test.ts`. |
| Where is the Pages site built? | `buildSite` in `scripts/pages-site.ts`; deployed by `.github/workflows/pages.yml`. |

## Data on disk

Three places hold a run's data. The CLI's `--state` and `--runs` flags move the first two.

### The state dir (`state/`, git-ignored)

| Path | What it holds |
|---|---|
| `state/experiments.jsonl` | Every experiment, keyed (repo, commit, patch, order, environment, replicate), with its outcome. A key that is here is served, not run again. |
| `state/inflight.jsonl` | Experiments started, so an interrupted one is known after a crash. |
| `state/runs.json` | Omega's workflow run store (`FileWorkflowRunStore`), encrypted with Omega's store key (`~/.omega/store.key`, or `~/.mafia-ci/omega` in Docker). |
| `state/runs.json.checkpoints.jsonl` | The checkpoint after each step, which `resume` starts from. |
| `state/live/<runId>.json`, `state/live/night.json` | Heartbeats: a case run's pid and last checkpoint, and the detached night's process. A run silent for 60 s or with a dead pid is stale. |
| `state/effects.jsonl` | External effects (Tirion calls, PRs) with `begin` and `complete`, so a restart reconciles instead of repeating them. |
| `state/spend.jsonl` | Recorded model and Tirion costs, summed for the $15 night cap. |
| `state/window.json` | The night's window (start and deadline), so a restarted night keeps its end time. |
| `state/queue/<night>.jsonl` | Queue items taken tonight. |
| `state/cases/<caseId>/case.json` | The case record: verdict, victim, culprits, accomplices, leak, evidence rows, repair and judgement. |
| `state/cases/<caseId>/tirion-<attempt>.json` | Tirion's result file for each repair attempt. |
| `state/case-memory/memory.json` | Case memory (Omega memory store): one record per solved case, scoped to its repo. |
| `state/plug-test/` | A fresh state dir that `npm run plug-test` uses, so the kill lands among real experiments. |

### The runs dir (`runs/`)

| Path | What it holds |
|---|---|
| `runs/<night>.jsonl` | The timestamped runs log: case starts, `resumed_from`, steps, scheduled nights and papers, Approve and Reject `review` lines. |
| `runs/<night>/index.html` | Page A1 of the web Gazette. |
| `runs/<night>/cases/<caseId>.html` | Pages A2+, one per case (the Evidence button's page). |
| `runs/<night>/assets/` | The art and fonts the pages use. |
| `runs/<night>/gazette.json`, `gazette.md` | The Gazette's facts and prose, and the Markdown version. |
| `runs/<night>/score.json`, `score.md` | The night's score against the ground truth. |
| `runs/<night>/eval.json` | The same scoring as an Omega SDK `evaluate()` result. |
| `runs/<night>/trace.jsonl` | Omega SDK spans: one line per step or agent call, with ids and outcomes only. |
| `runs/<night>/night.log` | The night's output with timestamps, when `/goodnight` or the schedule started it. |
| `runs/<night>/posted.json` | The message ids where the paper was posted, so it is posted once per night. |
| `runs/<night>/raw/` | Raw logs; git-ignored and never published. |
| `runs/2026-12-22-gate/` | A separate run later on 2026-12-22, not a night: five cases run again through new SonarQube gates. Its `README.md` is the record, with the run's logs. Not published, since it has no `index.html` and its name is not a date. |

Nights committed under `runs/` are published to GitHub Pages. The 2026-12-21 test night is the first one; 2026-12-22 is the 6-hour unattended night.

### The work root (`~/.mafia-ci/work`, or `MAFIA_WORK_ROOT`)

| Path | What it holds |
|---|---|
| `<work root>/<workdir>` | The cloned project at its pinned commit: one folder per repo, commit and Python version (named by `workdirName` in `src/sandbox/runner.ts`). |
| `<work root>/worktrees/` | Git worktrees for Tirion's repair attempts and patched copies for the Judge. |

Repair patches are saved under `patches/<effectId>.diff` (git-ignored). The test images are `mafia-py:<python>-<hash>` on the host's Docker.
