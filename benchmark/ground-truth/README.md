# Benchmark ground truth

Hand-labelled culprit→victim pairs for the 8 IDoFT cases whose order-dependence fix was accepted upstream.
Labelled by Claude Code (research, not product code) from each upstream fix diff; 7 of 8 were confirmed by
running the culprit before the victim, and the reverse, at the case commit. The agents' sandbox never mounts
this folder; the scorer reads it only after a run.

`kind` per victim decides how it is scored:

| kind | expected from Mafia CI | scored as |
|---|---|---|
| `victim` | the listed culprit→victim pair | found / wrong culprit / missed |
| `self-polluting` | nothing (only fails when the same test runs twice) | out of scope |
| `brittle` | `brittle` or nothing (fails alone) | out of scope |
| `not-order-dependent`, `async/thread-timing` | no proven pair | any proven pair is a false positive |

Negative checks: `regex4ocr` (IDoFT's OD tag does not reproduce), `beam` (thread timing), and `clashogram`
at its IDoFT commit `6ea9eef`, which already contains the fix; its pre-fix parent `a72123e` has culprit
`test_everything.py::MessageFactoryTestCase::test_format_time_fa` (sets `LANG=fa`).

Clean control: `mdutils-clean` (`"control": true`, no victims) is mdutils at `5a70128`, the upstream fix of
PR #76. It is queued from `benchmark/controls.json`, not `cases.json`, so `build-backlog` never drops it;
any proven pair on it is a false positive.

How `npm run score -- --night <date>` applies this (`src/report/score.ts`), once the night has ended:

- A `victim` label is **found** when a proven pair names that victim and its culprits or accomplices include
  a labelled culprit, a **wrong culprit** when proven pairs name it but none does, else **missed** (also when
  the case ran without reaching a verdict).
- Each `self-polluting` or `brittle` label counts once as **out of scope**.
- A **false positive** is a proven pair on a case without `victim` labels (a negative, out-of-scope-only
  or control case, or `clashogram` at its fixed commit), or on a victim labelled with any other kind.
- A proven pair on an unlabelled test of a case that has `victim` labels is listed as unlabelled, not scored.
- `prefix_commit` names the commit the labels apply to; at `commit` the expected answer is no proven pair.
  A case run at any other commit is not scored. Cases not run that night are listed as `not run`.
