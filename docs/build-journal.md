# Build journal

Tirion built this project, one session at a time. For each task, Claude Code wrote a brief and then reviewed the result. Tirion (0.5.0.983, headless) wrote the code and the tests, and each session ended with a list of the commits it planned. The command was:

```sh
tirion -C <repo> --prompt @<brief> --format jsonl --result-file <file> --access workspace --shell-sandbox required
```

Claude Code made those commits after review, each with a `Built-with: Tirion` trailer. Seventeen commits carry `Built-with: Claude Code` instead: the empty repo, the hand-labelled benchmark ground truth, a benchmark pin, two design mockups, publishing the logs and papers of the nights, the record of the five repairs through SonarQube, and notes in the README, repo map, findings and site text (see [How to check](#how-to-check)). Two `Built-with: Tirion` commits, `4e1dd74` and `34dd1e9`, have no matching session in the export (see below the table).

## Totals

The data comes from `tirion sessions list --repo mafia-ci --json`, with one row for each Tirion session that worked in this repo. The evening's sessions on 2026-12-22 ran in two extra git worktrees of this repo, so they were listed from there. The totals cover every session up to 2026-12-22 21:06 IST. The sessions that wrote this update are not counted.

- Sessions: 84 (82 completed, 2 failed). 11 completed sessions ended their last turn as incomplete (their last check did not pass inside the session). In the four newest of them (2026-12-21, 13:00 to 13:36), the cause was Docker tests that the sandbox blocked.
- Tool calls: 2330.
- Cost estimate: $181.73 in total. This is Tirion's own local estimate (`usd_origin: local_estimate`). A Claude plan subscription covered the work, so this is not billed spend.

## Sessions

Each commit is listed under the latest session that started before the commit time. When two sessions overlapped, the attribution comes from the times and may not be exact. From 2026-12-21 05:02 on, commits are matched to sessions by the files each session edited, so one commit can appear under more than one session. Times are in IST. All sessions used `claude-opus-5-5`.

| Started (IST) | Session | Status | Turns | Tool calls | Cost estimate | Commits |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-20 03:01 | `sess_59c007d1aad2c16b` | completed | 2 | 19 | $0.82 | none (review, follow-up or failed) |
| 2026-12-20 03:04 | `sess_933eb8b4cad8d361` | completed | 1 | 20 | $0.59 | `ddf35ea` build: scaffold typescript, vitest and eslint<br>`099f267` docs: add readme stub and env example<br>`9723a0e` ci: run tests and sonarqube cloud scan on push and pr<br>`28559c2` test: add omega-core smoke test |
| 2026-12-20 03:08 | `sess_f99461338a12bfc4` | completed | 1 | 15 | $0.61 | `7778833` feat(store): add effect journal<br>`75c9230` feat(store): add experiment keys and run-or-serve store<br>`8a0d92c` feat(store): add append-only jsonl records |
| 2026-12-20 03:11 | `sess_5b2a7ec2fbd79380` | completed | 1 | 3 | $0.25 | none (review, follow-up or failed) |
| 2026-12-20 03:12 | `sess_ded0845f088046e9` | completed | 1 | 15 | $0.83 | `754064c` feat(detective): add alibi, repro, reverse control and accomplices<br>`7584d4b` feat(detective): add ddmin minimiser |
| 2026-12-20 03:15 | `sess_af83747ab49ca86f` | completed | 1 | 28 | $1.04 | none (review, follow-up or failed) |
| 2026-12-20 03:19 | `sess_e25ac51e64278a6a` | completed | 1 | 19 | $1.05 | `ecdc196` feat(doctor): brief tirion and run capped repair attempts<br>`b3b7ebf` feat(judge): add patch integrity rules<br>`f1f2374` chore(scripts): add headless tirion spike script<br>`f7d706f` feat(tirion): add tirion worker with reconcile-before-retry |
| 2026-12-20 03:23 | `sess_e8d40c5f77e69f7d` | completed | 1 | 18 | $0.55 | `2297f12` docs(readme): record headless tirion spike result<br>`d39dd53` fix(tirion): read real session cost and tolerate ignored settings |
| 2026-12-20 03:26 | `sess_c8b91f9f9dea0dea` | completed | 1 | 7 | $0.49 | none (review, follow-up or failed) |
| 2026-12-20 03:26 | `sess_c2c7a627547ab67e` | completed | 1 | 20 | $1.58 | `218a79a` feat(judge): verify repairs against a baseline and record verdicts<br>`28307e4` feat(judge): open or reuse the repair pr with reconcile-before-retry<br>`b228cd2` feat(judge): poll the sonarqube pr quality gate |
| 2026-12-20 03:33 | `sess_f72dc407cc9fb3ff` | completed | 1 | 7 | $0.28 | none (review, follow-up or failed) |
| 2026-12-20 03:33 | `sess_5240ac4fb1f15257` | failed | 1 | 5 | $0.34 | none (review, follow-up or failed) |
| 2026-12-20 03:34 | `sess_6dd0c72f7c0ba9ba` | failed | 1 | 5 | $0.31 | none (review, follow-up or failed) |
| 2026-12-20 03:36 | `sess_37ed8e9e2902f514` | completed | 1 | 11 | $0.94 | none (review, follow-up or failed) |
| 2026-12-20 03:40 | `sess_c5bd9265a6c37e0a` | completed | 1 | 48 | $2.86 | `f8aba17` feat(scout): decide discovery orders, skips and the detective handoff<br>`430d4e5` feat(detective): classify leaks and decide when a case is inconclusive |
| 2026-12-20 03:50 | `sess_34ec589601ffdaa8` | completed | 2 | 27 | $1.85 | `ef78c99` chore(agents): use claude-sonnet-5-5 for leak classification<br>`27579f4` feat(sandbox): run ordered pytest experiments in docker<br>`659cd5e` feat(sandbox): add pytest order plugin and runner image |
| 2026-12-20 04:00 | `sess_09ded54fd8ee5824` | completed | 2 | 80 | $7.78 | none (review, follow-up or failed) |
| 2026-12-20 04:10 | `sess_66fb50ca2dddaff8` | completed | 1 | 21 | $0.93 | `f90224f` fix(judge): make integrity regexes linear and explicit<br>`f73d225` fix(security): spawn docker, git and tirion by absolute path<br>`36ebb36` docs(readme): document the investigation commands<br>`14c003b` test(detective): investigate odrepo through docker<br>`a91ef41` feat(cli): add investigate, resume, plug-test and evidence<br>`62e07d0` feat(workflow): run cases as checkpointed omega workflows<br>`f09b2d0` feat(workflow): add case steps with stable ids and timeouts<br>`7c70b36` feat(workflow): add the $15 night spend budget |
| 2026-12-20 04:24 | `sess_90c7889c2f3b732d` | completed | 1 | 71 | $4.83 | `d12713b` feat(workflow): run the night loop two cases at a time with disk safety<br>`aac8f4c` feat(scripts): build the idoft backlog from py-data.csv<br>`8e49092` feat(queue): add the benchmark, backlog and extras work queue<br>`8b0818f` fix(workflow): hash verify seeds and brief retries with reasons<br>`4552c3d` feat(cli): add the night command and npm scripts |
| 2026-12-20 04:45 | `sess_30ebd7d5ccc1d1d0` | completed | 1 | 6 | $0.24 | none (review, follow-up or failed) |
| 2026-12-20 04:46 | `sess_50ba8a915c795b3a` | completed | 2 | 66 | $5.99 | `6ba7330` feat(benchmark): add hand-labelled ground truth for the idoft cases (Built-with: Claude Code)<br>`4fc4a80` fix(queue): normalise idoft project urls to bare github repo urls<br>`dcbd8b3` chore(benchmark): regenerate the idoft backlog with normalised urls<br>`687c63b` docs(notify): add discord and slack setup and the slack manifest<br>`2d0af86` feat(cli): add the gazette and bots commands<br>`598b847` build(deps): add discord.js and @slack/bolt at exact versions<br>`534c25b` feat(notify): post the gazette to discord and slack with buttons<br>`b07f31c` feat(notify): guard approve and reject behind the ended run and gate<br>`c31df2d` feat(report): write a static evidence page per case<br>`abd455b` feat(report): build the gazette facts from the night's records |
| 2026-12-20 05:15 | `sess_83dda3efa733272c` | completed | 1 | 34 | $1.75 | `5f6a752` feat(report): add the benchmark score line to the gazette<br>`e79a018` feat(report): score a night against the benchmark ground truth<br>`30974c2` feat(queue): queue the mdutils fix commit as a clean control<br>`84de0ca` chore(benchmark): pin the clean control to its full commit sha (Built-with: Claude Code) |
| 2026-12-20 05:39 | `sess_33bae01cb80a2232` | completed | 1 | 73 | $3.46 | `d4e44a7` fix(night): fix the four smoke-night findings |
| 2026-12-20 05:51 | `sess_61f6338229269291` | completed | 1 | 51 | $2.52 | `0599545` fix(doctor): gate repairs on tirion sign-in instead of the anthropic key<br>`3629dbb` fix(score): count false positives only on negative labels<br>`0f0e8ba` fix(detective): test proven suspects first and raise the case cap |
| 2026-12-20 06:28 | `sess_f6760998ac5a7157` | completed | 2 | 60 | $3.89 | `5a29143` fix(judge): end a case with a missing target repo as no-gate<br>`a429f0a` fix(sandbox): clear addopts in plugin fallback, add install fallbacks<br>`3402e89` fix(doctor): keep early-stopped tirion edits and forbid host test runs |
| 2026-12-20 07:13 | `sess_868cb338c25d6327` | completed | 1 | 36 | $2.13 | `e615867` feat(sandbox): skip suites that won't collect and install test deps<br>`3d6e8a3` feat(sandbox): add the reason for a test suite that won't collect |
| 2026-12-20 07:29 | `sess_51780e559d897d41` | completed | 3 | 36 | $1.61 | `75eaa82` chore: require a compare function for every array sort<br>`cf8432a` refactor: use a constant for the evidence page default targets<br>`ebccf4c` fix: trim trailing slashes without a backtracking regex<br>`ae8f9e1` fix: give every sort a compare function<br>`d0cd213` chore: lint for super-linear regex backtracking<br>`7818183` chore: lint for super-linear regex moves too |
| 2026-12-20 10:45 | `sess_cb5b10bcbf8b48e9` | completed | 9 | 226 | $47.83 | `4bc60c8` feat(report): render gazette and notifications with copy desk text<br>`e1c66c9` feat(report): add copy desk for verdicts, offline lead and short reasons<br>`2dad0bc` feat(report): add the gazette front page as static html<br>`be18f8f` feat(report): add the illustrated case page for every gazette case<br>`caa48f0` feat(report): port the prototype stage to the case page<br>`421321a` fix(report): explain missing pr targets and give reasons as sentences<br>`11a4134` feat(report): set pages in luckiest guy and ibm plex, no blue text<br>`fd634a5` fix(report): rewrite report and bot copy in plain words |
| 2026-12-20 11:54 | `sess_d529a5bce42e195d` | completed | 2 | 44 | $3.79 | `d99f559` feat(notify): post the gazette and cases in the morning style<br>`6da9a3d` test(report): guard report css against uppercase and tiny text<br>`88d48cd` fix(report): drop eyebrow and hairline text from report pages<br>`3798d42` fix(report): put the order size and result back on the wall<br>`2fce255` fix(notify): avoid an object literal parameter default |
| 2026-12-20 12:28 | `sess_5f2c64459edf9fd7` | completed | 2 | 22 | $2.04 | `001785b` fix(docker): add a compiler and git to the sandbox image<br>`b0096b2` fix(sandbox): pretend scm versions, rebuild changed images, add modules<br>`735f80f` feat(sandbox): install declared distributions of missing modules |
| 2026-12-20 18:19 | `sess_b56b2d17a91dc1c2` | completed | 2 | 24 | $1.31 | `96e04f7` fix(tirion): drop api keys and bot tokens from the tirion env<br>`474a96f` feat(cli): load .env from the project root at startup |
| 2026-12-20 18:36 | `sess_4d2503e553df7e30` | completed | 1 | 16 | $0.75 | `3130ffe` docs: add the tirion build journal and sonarqube gate badge |
| 2026-12-20 19:20 | `sess_629ac356a7982ff8` | completed | 1 | 40 | $3.20 | `ffb14b5` feat(judge): plain-words repair PRs with labels and a gate verdict |
| 2026-12-20 19:31 | `sess_b19259a54d865f77` | completed | 1 | 49 | $2.68 | `40043b6` feat(pages): publish each night's gazette on github pages |
| 2026-12-20 19:40 | `sess_cadea2b10b7040ca` | completed | 1 | 30 | $1.26 | `8454e45` docs(readme): rewrite the readme and check it against the code |
| 2026-12-21 00:50 | `sess_e8cd126edca525d0` | completed | 2 | 91 | $8.15 | `e7296fd` feat(notify): plain-word Gazette cards and evidence reply<br>`278ecde` feat(report): add the fix and the check list to each Gazette case |
| 2026-12-21 01:46 | `sess_77e67067a7a488dd` | completed | 1 | 96 | $9.60 | `12da41a` chore(deps): drop the unused Fontsource packages<br>`99aa041` feat(report): print the web Gazette as a Mafia CI newspaper<br>`667f16c` fix(notify): run git through bin() in isPublicNight<br>`c33f4f8` docs(design): add the approved newspaper mockup and its fonts (Built-with: Claude Code, the mockup this session's brief used) |
| 2026-12-21 02:08 | `sess_a5853f8ebd083018` | completed | 1 | 56 | $5.86 | `b08e2fe` docs(setup): document the commands, operators and Slack reinstall<br>`acd227c` feat(notify): add /goodnight, /wakeup and /nightshift with operators<br>`fc382f6` feat(workflow): add the daily 01:00 night and 09:00 paper schedule<br>`780f2cc` feat(workflow): start the night detached with a live heartbeat<br>`3302ad4` feat(workflow): stop the night cleanly on SIGTERM and resume it |
| 2026-12-21 02:27 | `sess_97532ba9d1806310` | completed | 1 | 87 | $8.27 | `4f20627` docs(readme): credit Chomsky, Newsreader, Source Serif 4, Courier Prime<br>`f6d0aac` feat(report): newspaper fixes, what needs you and what went wrong<br>`a42b9ee` docs(design): add the newspaper fixes mockup (Built-with: Claude Code, the mockup this session's brief used) |
| 2026-12-21 02:51 | `sess_1828834dc40dec58` | completed | 1 | 42 | $2.24 | `a481179` feat(workflow): trace steps and agent calls to trace.jsonl<br>`f3fe157` feat(score): run night scoring through omega-sdk evaluate() |
| 2026-12-21 03:03 | `sess_d4f00f1a8c3eb4f6` | completed (last turn incomplete) | 1 | 60 | $3.38 | `b93f350` chore(cli): keep Omega telemetry off unless opted in<br>`003dab5` feat(workflow): recall past cases for the Scout and Detective<br>`e5252cb` feat(detective): try recalled culprits first in ddmin<br>`ee14e5d` feat(store): remember solved cases with omega-memory<br>Stopped early on Docker tests the sandbox blocked; Claude Code ran the full suite: 760/760. |
| 2026-12-21 03:20 | `sess_b1e5b94736794bd9` | completed (last turn incomplete) | 1 | 28 | $1.99 | `35e6a3e` fix(judge): accept a SonarQube gate only for the PR's exact commit<br>Stopped early on Docker tests the sandbox blocked; Claude Code ran the full suite: 772/772. |
| 2026-12-21 03:36 | `sess_cd8582f7dd1749d1` | completed | 2 | 19 | $1.13 | `62bdde7` ci: build the conductor image and check compose.yaml<br>`edd480b` docs: add a Try it in 2 minutes section and docs/docker.md<br>`70b497a` feat(docker): run Mafia CI from a container with compose<br>The second turn fixed the Omega store key after Claude Code's real Docker run. |
| 2026-12-21 03:55 | `sess_586c29ae75b3dd33` | completed | 1 | 42 | $1.67 | `1929797` Merge origin/main into gazette-chat-cards (merge conflict resolution) |
| 2026-12-21 04:11 | `sess_e1de6aa682d9eca9` | completed | 1 | 16 | $0.56 | `ecc7c50` fix(notify): call ref explicitly and seed reduce for SonarQube |
| 2026-12-21 05:02 | `sess_e77275f982f3f113` | completed | 2 | 58 | $4.88 | `21cca71` docs: rewrite the README with proof, images and a repo map<br>`60cd34d` docs(cli): list run in the help and fix the Docker run command |
| 2026-12-21 05:12 | `sess_73d003bbceb5298b` | completed | 1 | 19 | $0.80 | `a718b7e` fix(notify): show test names in Discord links without backslashes |
| 2026-12-21 13:00 | `sess_905a29b350d54204` | completed (last turn incomplete) | 1 | 12 | $0.64 | `0dae97f` fix(slack): stop link unfurls under the Gazette cards |
| 2026-12-21 13:12 | `sess_8c64bdc3a904ab50` | completed (last turn incomplete) | 1 | 38 | $1.51 | `b23ca14` feat(slack): headed-bullet cards; retry refused images |
| 2026-12-21 13:25 | `sess_db8c1b4820d3451e` | completed (last turn incomplete) | 1 | 11 | $0.79 | `b23ca14` feat(slack): headed-bullet cards; retry refused images |
| 2026-12-21 13:36 | `sess_87f2d207443b458e` | completed (last turn incomplete) | 1 | 15 | $0.45 | `f424a54` feat(slack): mark diff lines with red and green squares |
| 2026-12-21 13:49 | `sess_f896d43f0065eae5` | completed | 1 | 47 | $1.90 | `06973ae` feat(pages): landing page as the site root, fed by the latest night |
| 2026-12-21 14:01 | `sess_32232bce0808ae8f` | completed | 1 | 14 | $0.38 | `b96bb68` fix(pages): scope reader tabs; count-built archive headlines |
| 2026-12-21 15:13 | `sess_307d5b326a1c098c` | completed | 1 | 7 | $0.32 | `dba8547` fix(discord): send REST through fetch so uploads work beside Slack |
| 2026-12-21 15:42 | `sess_941992a28e215682` | completed | 1 | 24 | $0.90 | `89e43d2` feat(report): evidence clipping beside the lead art |
| 2026-12-21 16:09 | `sess_93f8842e3ca8a195` | completed | 1 | 20 | $1.18 | `d52f63c` feat(pages): the morning paper as a page-turning book |
| 2026-12-21 18:16 | `sess_3ce01048bfb2d186` | completed | 1 | 6 | $0.26 | `90d4afd` fix(pages): one row per tool in Built with; credit the builder |
| 2026-12-21 18:20 | `sess_4fea1482d6811e8d` | completed | 1 | 5 | $0.11 | `90d4afd` fix(pages): one row per tool in Built with; credit the builder |
| 2026-12-21 18:27 | `sess_ac4f0d2a52842e1e` | completed | 1 | 3 | $0.10 | `2a4c528` fix(pages): name the GitHub handle in the credits |
| 2026-12-21 18:42 | `sess_3e0f57830618f2d1` | completed | 1 | 18 | $0.41 | `8658105` fix(agents): raise Claude's output cap from 1,024 to 8,192 tokens |
| 2026-12-21 18:44 | `sess_c51438ddf453d30f` | completed | 1 | 13 | $0.56 | `5b26e12` fix(slack): link the title art from Pages, no size line |
| 2026-12-21 18:46 | `sess_8db958bdac050c96` | completed | 1 | 5 | $0.21 | `1a3e43f` fix(discord): keep balanced brackets in link labels unescaped |
| 2026-12-21 18:47 | `sess_86c2016bd2c1d1a7` | completed | 1 | 8 | $0.26 | `a576859` feat(report): list the night's cases strongest first |
| 2026-12-21 18:50 | `sess_0e4e1c2ba0991cc9` | completed | 1 | 6 | $0.18 | `b2c2358` feat(discord): global slash commands; /wakeup posts in other servers |
| 2026-12-21 19:04 | `sess_8f81264ba48ec3a4` | completed | 1 | 12 | $0.64 | `e279fb4` docs: bring the README and repo map up to date |
| 2026-12-22 03:26 | `sess_32569b41eadaa240` | completed | 1 | 8 | $0.33 | `7125c38` fix(night): keep the night going and give each patch its own branch |
| 2026-12-22 03:30 | `sess_c809129008bdf088` | completed | 1 | 6 | $0.26 | `7125c38` fix(night): keep the night going and give each patch its own branch |
| 2026-12-22 03:33 | `sess_a41ecf02201b7b0d` | completed | 1 | 4 | $0.17 | `7125c38` fix(night): keep the night going and give each patch its own branch |
| 2026-12-22 03:45 | `sess_c4c396cf5a324543` | completed | 1 | 6 | $0.26 | `7125c38` fix(night): keep the night going and give each patch its own branch |
| 2026-12-22 11:12 | `sess_76b08e3b867b6bf1` | completed | 2 | 32 | $2.26 | `7415624` feat(report): keep the front page short on big nights |
| 2026-12-22 11:47 | `sess_3b4986a225db831d` | completed | 1 | 6 | $0.27 | `f5e3e00` fix(pages): cap the landing page's paper at seven pages |
| 2026-12-22 12:59 | `sess_afd5502f352d7274` | completed | 1 | 13 | $0.84 | `17ec87c` fix(workflow): store test-order seeds instead of full orders |
| 2026-12-22 14:33 | `sess_f4587432e56f1794` | completed | 1 | 6 | $0.35 | `b4d9eab` test: build dist once before the tests start |
| 2026-12-22 16:15 | `sess_fe60fa4fe31b0d9a` | completed | 1 | 31 | $1.55 | `25254b1` feat(pages): add an About page at /about/ |
| 2026-12-22 16:29 | `sess_edb9073a0af8b5a7` | completed | 1 | 3 | $0.09 | `25254b1` feat(pages): add an About page at /about/ |
| 2026-12-22 16:33 | `sess_359d5008c07d9062` | completed | 1 | 4 | $0.33 | `56f6214` docs: bring the build journal up to 2026-12-22 |
| 2026-12-22 16:34 | `sess_7c6467aecb8e30b3` | completed | 1 | 3 | $0.09 | `56f6214` docs: bring the build journal up to 2026-12-22 |
| 2026-12-22 18:00 | `sess_1cf369c1ef39e061` | completed | 1 | 9 | $0.55 | `cc6db61` feat(pages): add the demo video and the first merged fix |
| 2026-12-22 18:02 | `sess_5fb69b7a40b9eeea` | completed | 1 | 3 | $0.11 | `cc6db61` feat(pages): add the demo video and the first merged fix |
| 2026-12-22 19:05 | `sess_787dc0bd7009805f` | completed | 1 | 18 | $0.66 | `4de5072` feat(judge): gate five more projects through SonarQube |
| 2026-12-22 20:05 | `sess_bdb35ae2085d404f` | completed | 1 | 31 | $1.19 | `81d50b2` fix(tirion): start a new session for each new run |
| 2026-12-22 21:04 | `sess_cd218ba91c15f277` | completed | 1 | 9 | $0.52 | `540164f` docs: say six projects have a fix SonarQube passed |
| 2026-12-22 21:05 | `sess_a370895d424763fc` | completed | 1 | 5 | $0.12 | `540164f` docs: say six projects have a fix SonarQube passed |
| 2026-12-22 21:06 | `sess_660c3de48cceea03` | completed | 1 | 3 | $0.09 | `1916e99` fix(pages): keep the About page's two paragraphs in one column |

Two commits have no session in the export: `4e1dd74` fix(discovery): run always-failing tests alone before ruling them out, and `34dd1e9` feat(report): say which tests were run alone and why, both at 2026-12-20 19:53 IST and both `Built-with: Tirion`. The only session started before them, `sess_cadea2b10b7040ca`, was the README task and ended at 19:45, so they are not listed under it.

## Tirion acting on SonarQube

CI runs a SonarQube Cloud scan on every push (`.github/workflows/ci.yml`). The quality gate on main failed three times. Each time, Tirion fixed every listed issue. It added no suppressions and did not change the gate.

1. `sess_66fb50ca2dddaff8`: the gate failed on `new_reliability_rating` 4 and `new_security_rating` 2. The issues were a sort without a compare function, super-linear regexes, and programs looked up through `PATH`. The fixes are in two commits:
   - `f90224f` fix(judge): make integrity regexes linear and explicit
   - `f73d225` fix(security): spawn docker, git and tirion by absolute path

   Export: [sess_66fb50ca2dddaff8.html](build-sessions/sess_66fb50ca2dddaff8.html)
2. `sess_51780e559d897d41`: the second failure. Tirion gave every sort a compare function and added lint rules so the issues cannot come back:
   - `ae8f9e1` fix: give every sort a compare function
   - `75eaa82` chore: require a compare function for every array sort
   - `ebccf4c` fix: trim trailing slashes without a backtracking regex
   - `d0cd213` chore: lint for super-linear regex backtracking
   - `7818183` chore: lint for super-linear regex moves too
   - `cf8432a` refactor: use a constant for the evidence page default targets

   Export: [sess_51780e559d897d41.html](build-sessions/sess_51780e559d897d41.html)
3. `sess_e1de6aa682d9eca9` (2026-12-21): the gate failed on new code with reliability rating C. Two issues caused it: `typescript:S7727` in `src/notify/cards.ts` (a function passed straight to `.map`, which also hands it the index) and `typescript:S6959` in `src/notify/discord.ts` (a `reduce` with no initial value, which throws on a message with no text). Tirion fixed both without suppressions and added a test for each. The gate on `main` passes again, at `ecc7c50`:
   - `ecc7c50` fix(notify): call ref explicitly and seed reduce for SonarQube

The first two exports are Tirion's own `tirion sessions export --html` output, with secrets redacted. Each one is a single file that opens in any browser. Read any commit with `git show <hash>`.

## How to check

- Count the trailers and compare with the total:

  ```sh
  git log --format='%(trailers:key=Built-with,valueonly)' | sort | uniq -c   # 142 Tirion, 17 Claude Code
  git log --oneline | wc -l                                                  # 159
  ```

  These counts are for `main` at `1916e99`, before the commit that added this update; each later commit adds one. The 17 commits with `Built-with: Claude Code` are `1da8baf` (the empty repo), `6ba7330` (the hand-labelled benchmark ground truth), `84de0ca` (a benchmark pin), `c33f4f8` and `a42b9ee` (the newspaper mockups), `773be19` and `3d12f99` (notes in the repo map), `ec5c0a8` and `a2056e2` (publishing and re-rendering the 2026-12-21 test night), `d36c1ce` and `18b6a30` (the 2026-12-22 night's log and paper), `4e9d1a6`, `4a3b397`, `efd96b0` and `974e21b` (README, findings and site text about that night and the upstream reports), `9e3b882` (the demo video link in the README) and `217e72f` (the record of the five repairs through SonarQube). List them with `git log --format='%h %(trailers:key=Built-with,valueonly)' | grep -v Tirion`.
- Open the two session exports in [docs/build-sessions/](build-sessions/).
