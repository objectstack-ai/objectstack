# merge-queue-triage corpus

Input for `scripts/check-merge-queue-triage-outcome.mjs`, which drives the
inline `actions/github-script` of `.github/workflows/merge-queue-triage.yml`
under doubles. Nothing here is invented; each file states what it is evidence
of. The ESC byte is stored in its **escape spelling** (`\u001b`, six
characters) because a raw 0x1b in a repo file fails
`scripts/check-nul-bytes.mjs`; the harness materialises it before feeding the
extractor.

| file | provenance |
|---|---|
| `plugin-dev-timeout.job-log.txt` | Real vitest 4.1.10 output, captured 2026-08-20 in this repo. `packages/plugins/plugin-dev/src/dev-plugin-security-enforcement-warning.test.ts` at revision `7552e03375` (pre-#10120), unbuilt dependency closure, `vitest run --testTimeout=1`. |
| `plugin-dev-assertion.job-log.txt` | The same file, same revision, same unbuilt closure, no timeout override -- the exact condition #10112 measured, reproducing `AssertionError: start() published the service: expected false to be true` verbatim. |
| `incident-32333709633-published-excerpt.job-log.txt` | Verbatim from the triage comment the bot **posted** on PR #10008 for queue build `32333709633` (comment `5351634659`), read back through the API. This is what a human actually saw during the 2026-08-20 incident. |
| `run-37374282440.jobs.json` | The CI queue build that ejected PR #21872 on 2026-10-05 with nothing failing, read back through `GET /repos/{owner}/{repo}/actions/runs/37374282440/jobs?filter=all` on 2026-10-06 and trimmed to the fields the script reads (id, names, urls, status, conclusion, runner id/name, step name/status/conclusion/number). `Test Core (5/6)` is `cancelled` with `runner_name: ""` and no steps; `Test Core` fails only in `Verify test shard results`. |
| `run-37371558473.jobs.json` | The same PR's earlier CI queue build that day, read and trimmed the same way: eight jobs `cancelled` with no runner (`Build Core`, five `Test Core` shards, two `Dogfood Regression Gate` shards), and two aggregates failing only in their `Verify … results` steps. |
| `run-47523955190.jobs.json` | The CI queue build that ejected PR #39796 on 2026-12-05 (a `@objectstack/plugin-dev` timeout in `Test Core (7/12)`), read through `GET /repos/{owner}/{repo}/actions/runs/47523955190/jobs?filter=latest` on 2026-12-06 and trimmed like the two above; the GREEN jobs' steps are emptied (the script reads steps only on red jobs). Three sibling shards are `cancelled` WITH a runner; `Test Core` fails only in `Verify test shard results`. |
| `run-47523955190.annotations.json` | The annotations of that build's five red jobs, keyed by check-run id, read through `GET /repos/{owner}/{repo}/check-runs/{id}/annotations` and trimmed like the one below. `145687017663` carries turbo's own `command (…/packages/plugins/plugin-dev) … pnpm run test exited (1)`; the three cancelled siblings carry the platform's `The strategy configuration was canceled because "test._7" failed`. |
| `pr-39796.files.json` | PR #39796's head sha, `changed_files` and file list (`GET /repos/{owner}/{repo}/pulls/39796/files`, 2026-12-06), trimmed to filename, status and any `previous_filename`. None of its 39 files is under `packages/plugins/plugin-dev`. |
| `check-run-111979038621.annotations.json` | The annotations of `Test Core (5/6)` above, read through `GET /repos/{owner}/{repo}/check-runs/111979038621/annotations`, trimmed to path, lines, level, title and message. The `failure` entry is the platform's own "The job was not acquired by Runner of type hosted even after multiple attempts". |

The first two are a **pair**, and the pairing is the point: their `FAIL` lines
are byte-identical and their reason lines are opposite diagnoses. Scenario `E3`
asserts that identity rather than describing it, so the two captures cannot
drift into obviously-different logs and leave the claim unproven.

The third carries the measured *before*: no reason line anywhere in it, and
four of its seven lines are `stdout | ...` noise admitted only by the
multiplication sign inside a test **title**. Both defects are pinned by
scenario `E4`.

Regenerating the first two: check the test file out at `7552e03375` into a
worktree with no `packages/plugins/plugin-security/dist`, run
`packages/plugins/plugin-dev/node_modules/.bin/vitest run <file>` (add
`--testTimeout=1` for the timeout leg), then replace every ESC byte with
`\u001b` before writing the file back here.

The three limb (3) files are the records of a runner outage, not of a test
failure: scenarios `N1`/`N2` run the shipped script over them unchanged, and
`N7` uses the annotation with the job's `runner_name` filled in, so the
annotation leg is exercised on its own.

The three limb (4) files are one real ejection end to end: scenario `U1` runs
the shipped script over them unchanged and expects `unrelated`; `U2`-`U16`
vary one fact each and expect the existing class (`U14`, one annotation
below GitHub's per-step cap, is the control that still reads `unrelated`).
`U13`-`U16` replace the failing shard's annotations with synthetic ones built
from this record's own exit line and turbo's message shape: no captured shard
has reached GitHub's caps (10 error annotations per step, 50 per job).
