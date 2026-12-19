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
