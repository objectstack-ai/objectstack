#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Shard positive-attestation gate (#6082) — an aggregate gate COUNTS
 * credentials; it does not scan the aggregate reading for bad words.
 *
 *   node scripts/check-shard-attestation.mjs               # static drift guard (lint)
 *   node scripts/check-shard-attestation.mjs --self-test   # verify the checker itself
 *   node scripts/check-shard-attestation.mjs --emit  …     # a shard publishes its credential
 *   node scripts/check-shard-attestation.mjs --verify …    # a gate counts the credentials
 *
 * ## The defect this replaces
 *
 * `test-gate` / `dogfood-gate` in ci.yml used to decide from ONE datum: the
 * matrix job's aggregate `needs.<job>.result`, passed when it read
 * `success|skipped|cancelled` and failed on everything else. That is an
 * ABSENCE-OF-NEGATIVE test, and it has two measured defects (#6082):
 *
 *   1. `abandoned` — an undocumented runner value for "this job was discarded
 *      and never dispatched to a runner" (runner_id 0, `steps` absent, zero
 *      tests executed). It is not one of the four documented `needs.*.result`
 *      values, so it landed in the `*)` fallthrough. Run 31120902911 painted a
 *      false red on a run with zero test failures, and the queue evicted #6010
 *      31 seconds later. The tempting fix — whitelist `abandoned` — was
 *      REJECTED by the maintainer (2026-08-07), because the discarded job is
 *      NOT moot: the queue was still consuming that run's verdicts, so passing
 *      it would publish `Test Core: success` over zero test runs — precisely
 *      the shape #4928 exists to block.
 *
 *   2. The wider one, which is why counting had to replace whitelisting: the
 *      aggregate reading can SWALLOW A REAL FAILURE. Run 31114735713 has shard
 *      `Test Core (3/3)` at job-level `conclusion: failure`, while the very
 *      same run's aggregate gate read `abandoned`. One datum cannot carry three
 *      shards' verdicts, so any lifecycle value in it hides whatever the
 *      siblings actually concluded. Under whitelisting-by-word that hole is one
 *      word away from live ammunition; under counting it cannot exist, because
 *      a failed shard publishes no credential and the count comes up short.
 *
 * ## What replaces it: declared = enforced, counted positively
 *
 * Every real shard job ends with two steps that carry no `if:` — so they run
 * only when EVERY preceding step of that job succeeded, and nothing runs after
 * them that could later turn the job red without also invalidating them:
 *
 *   `--emit` writes `<job>-<shard>-of-<total>.json` ("I ran and I passed"),
 *   `actions/upload-artifact` publishes it as `shard-attest-<job>-<n>-of-<N>`.
 *
 * (One guard is admitted on that pair since #31519, SEED_ONLY_CREDENTIAL_IF
 * below: it names no status function, so the implicit success() still holds,
 * and it withholds the pair only on a seed-only leg of a push run that
 * borrowed the merge queue's verdict.)
 *
 * The gate downloads every matching artifact of ITS OWN RUN and requires the
 * attested set to equal the DECLARED roster. A shard that was never scheduled
 * publishes nothing, so it cannot be counted — which is exactly the property
 * asked for: no attestation, no pass.
 *
 * Artifacts, not job `outputs`, deliberately. GitHub documents matrix job
 * outputs as OVERWRITING each other (the map a consumer sees is the last leg to
 * finish), so `needs.<job>.outputs.*` structurally cannot carry three legs'
 * credentials — and building this gate on the undocumented "an empty value does
 * not clobber" merge behaviour would repeat the exact mistake #6082 is about:
 * resting a merge decision on an unspecified runner detail. Same-run artifact
 * download needs no permission beyond the job's existing `contents: read`
 * (`actions: read` is required only for cross-run/cross-repo downloads); the
 * `actions: read` + `checks: read` both gates carry pay for the cancel-cause
 * read below (#22606, #22653), not for the download. `actions/cache` was the
 * other per-leg channel and is rejected on this repo's own grounds: the 10 GB pool is
 * carefully rationed (see "Restore Turbo cache" in ci.yml — PR-side saves
 * evicting main's turbo seeds is a measured incident).
 *
 * ## What is deliberately NOT changed
 *
 *   - `cancelled` with ZERO attestations still passes without counting
 *     (#3668). Cancellation is a run-lifecycle state: with cancel-in-progress
 *     on, every superseded push cancels the in-flight matrix, and #3668
 *     measured (run 30271824408) that a real shard failure DOMINATES the
 *     aggregate over a cancelled sibling — it reads `failure`, never
 *     `cancelled`. So a superseded matrix masks no regression, and demanding
 *     credentials there would paint the false red on the superseded SHA that
 *     #3668 removed.
 *     Since #31517 (ruling record 6730013883) the merge queue's `test` and
 *     `dogfood` matrices are fail-fast, which is run 30271824408's own shape:
 *     the red shard's `failure` dominates the leg, the leg's declared negative
 *     vetoes the gate, and the shards the strategy cancelled are missing from
 *     the count. Such a shard records `The strategy configuration was
 *     canceled because "…" failed` on its check run, which
 *     `classifyCancelAnnotations` reads as `other`, never a supersession.
 *     ⛔ That argument covers a shard that RAN AND FAILED. It does not cover a
 *     shard killed while still executing, which produces no verdict at all —
 *     there is no `failure` to dominate (#16157, run 34007386254: `Test Core
 *     (2/6)` cancelled at 35m by its job timeout with the test step still
 *     `in_progress`, five siblings attested, and the required check went
 *     green two seconds later over the shard's untested packages). So the
 *     count splits `cancelled`: with AT LEAST ONE attestation of the leg
 *     present, the matrix ran and the declared roster is knowable. Only the
 *     zero-attestation shape keeps the pass without a question; `judge()`
 *     carries both.
 *     ⛔ "A sibling shard attested ⇒ the matrix was not superseded" is a
 *     PROXY, and it was measured true 1 time in 157 (#22653): a newer push
 *     cancels whatever is still running, and the fast shards have usually
 *     attested by then (run 38036705318: `Test Core (5/6)` attested, the
 *     other five cancelled by `Canceling since a higher priority waiting
 *     request for ci-CI-pull_request-22644 exists`, required check red on a
 *     dead SHA). So the ruling on #22653 amends #16157's: on the partially
 *     attested path every UNATTESTED shard is asked for the cause the
 *     platform recorded on its own check run. The leg passes only when every
 *     one of them records a supersession; a shard killed by its own job
 *     timeout is red naming that shard; any other cause (a manual cancel
 *     included) or an unreadable one is red. #16157's purpose stands — a
 *     shard killed mid-suite never turns the required check green — and a
 *     GitHub wording change degrades to its reading (red), never to green.
 *     The zero-attestation matrix keeps #3668's count-based pass with NO
 *     cause read: ruled not extended on #22653.
 *     ⛔ For a SINGLE-leg roster, zero attestations alone do not show the leg
 *     was superseded (#22606). Run 38021470264 shows it: `dogfood-verify` (1/1)
 *     was killed by its 20-minute job timeout while the dogfood matrix attested
 *     3/3. A single leg has no sibling shard that could show it ran. A sibling
 *     LEG cannot settle it either, because a newer push can supersede the run
 *     after that sibling finished. Run 37984828810 had the same results and the
 *     same credentials, and it was superseded. "Another leg attested ⇒ not
 *     superseded" was measured false, so it is not the discriminator. When a
 *     single leg reads `cancelled` with zero attestations beside an attested
 *     sibling leg, `--verify` reads the cause the platform recorded on that
 *     leg's own check run. A recorded supersession keeps this pass. A
 *     recorded timeout makes the roster REQUIRED, and the gate goes red
 *     naming the leg. Any other cause, a manual cancel included, or an
 *     unreadable one is red: the gate fails closed.
 *     Both questions are ONE question asked per shard
 *     (`shardsNeedingCancelCause`, `readCancelCauses`): a single leg is a
 *     1-shard roster, and its answer is keyed by its attestation id exactly
 *     as a matrix shard's is.
 *   - `skipped` still passes ONLY when the `filter` job itself succeeded
 *     (#4928). `skipped` alone cannot separate "the path filter said no core
 *     paths changed" from "the path filter exploded and took every downstream
 *     job with it", and the second published a green Test Core over zero test
 *     runs. Expected-N is 0 in exactly that case — the roster adjusts, the
 *     guard does not move.
 *   - The gates keep `if: always()` and their `name:`. Both are contracts:
 *     branch protection requires the bare `Test Core` / `Dogfood Regression
 *     Gate` contexts, and a gate that skips publishes no context at all, which
 *     is the #3622 repo-wide merge deadlock. Two variants are admitted:
 *     BORROWED_PUSH_GATE_IF (#31519), which skips only on a push run that
 *     borrowed the queue's verdict (a push gates no merge), and
 *     DRAFT_HELD_GATE_IF (#43281), which skips on a draft pull request, where
 *     a waiting merge is the point. The second is admitted, and required, only
 *     on the gates of DRAFT_HELD_GATES and only beside the name that leaves
 *     the required context unpublished there: a job that skips UNDER the
 *     required name counts as passed.
 *
 * ## A pull request that owes its tests: a cancelled run is never a pass (#43281)
 *
 * The two passes above, `cancelled` with no killed shard and `skipped` with a
 * healthy filter, rest on #3668's premise that a superseded run's SHA is dead.
 * On a pull request that stopped being true with ci.yml's `ready_for_review`:
 * two runs can carry the SAME head (ready, draft, ready; a re-run of an old
 * run), the newer one cancels the older, and the older one's gate then
 * published `Test Core: success` over zero tests on the live head. Measured on
 * the 40 newest cancelled pull-request runs of 2026-12-23: 39 read `success`,
 * two of them with the plan and one with the filter itself cancelled.
 * So `--tests-owed true` (ci.yml's `OS_TESTS_OWED`: a pull request whose diff
 * the `test` job's own filter term runs) withdraws both: a cancelled leg passes
 * only when every planned shard attested, a skipped one only on an empty plan.
 *
 * A merge queue build is held to the same since #43502: it runs the tests of one
 * package, and this verdict is what lands the group. A shard that was cancelled,
 * or never started although the plan did not say `[]`, tested nothing there. A
 * group whose affected set does not hold the package plans `[]` and is green.
 * `false`, or no flag, is every other event, and nothing changes there.
 *
 * ## Why a declared negative is still a veto
 *
 * Counting is necessary but not sufficient. A leg can publish its credential
 * and only afterwards be marked `failure` by a post-step (a cache save's post
 * action, say). So a leg whose aggregate result is `failure` fails the gate
 * even with a full roster. Every OTHER value — `success`, `abandoned`, and
 * whatever the runner leaks next — is decided purely by the count, which is
 * what makes this robust to the next undocumented lifecycle value instead of
 * needing another word added to a list.
 *
 * ## Attempt scoping: an earlier attempt's credential is not this one's (#11998)
 *
 * Artifacts live on the RUN, not on the attempt, so every attempt after the
 * first downloads whatever the earlier ones published. Measured on run
 * 32806633489 (2026-08-25, PR #11987): attempt 1's `filter` job died
 * environmentally BEFORE any path judgement, THE FILTER CONTRACT (#4928,
 * fail-open by design) let all 9 shards run, they passed and attested, and the
 * rollups failed on the dead filter. `rerun_failed_jobs` — the PRESCRIBED
 * remedy for a pre-judgement death — re-ran filter + the two rollups; filter
 * then judged the diff honestly (docs-only, zero test legs) and the shards
 * stayed `skipped`, correctly. The rollups read expected-0 and refused attempt
 * 1's credentials one at a time:
 *
 *     Test Core: unexpected attestation 'test-1-of-6' that no declared leg accounts for.  (×6)
 *     Dogfood Regression Gate: unexpected attestation 'dogfood-1-of-3' …                  (×4)
 *
 * Red again, now for the OPPOSITE reason — and no attempt of that run could
 * ever converge, because a full `rerun_workflow_run` hits the identical wall.
 * The only exits were minting a new run or deleting artifacts by hand.
 *
 * The credential already CARRIED the attempt (`--emit` has stamped
 * `run_attempt` from `GITHUB_RUN_ATTEMPT` all along) and `judge()` already
 * PRINTED it. It simply never COMPARED it, so the run_id equality below was the
 * entire scope check — one level coarser than the artifact namespace it judges.
 * The repair is therefore a verdict change: no payload change, and nothing in
 * ci.yml moves.
 *
 * ⭐ The rule is "latest per shard WITHIN ONE RUN", not "only this attempt's",
 * and that difference is the whole design:
 *
 *   - a credential from an earlier attempt of THIS run that no declared leg
 *     accounts for is DISCARDED, with a log line. It is explained by the
 *     attempt mechanism rather than by foul play, and discarding it grants no
 *     pass: the green in the sequence above comes from #4928's expected-0,
 *     which that credential never entered.
 *   - a credential from an earlier attempt that a declared leg DOES account for
 *     still COUNTS. `overwrite: true` on every upload means a leg that re-runs
 *     REPLACES its own artifact, so the store already holds exactly the latest
 *     per shard; what survives into a later attempt is the credential of a leg
 *     that did NOT re-run — and such a leg also keeps its earlier conclusion in
 *     `needs.<job>.result`. Refusing it would turn the ORDINARY
 *     `rerun_failed_jobs` case (one flaky shard re-runs alone, the other five
 *     are attempt-1) permanently red: this same never-converges defect, moved
 *     one button over onto the commoner case. Pinned in --self-test.
 *   - everything else keeps its pre-#11998 judgement. The tolerance requires
 *     the credential to say POSITIVELY that it is from this run and an earlier
 *     attempt: a foreign credential from the CURRENT attempt is still refused,
 *     so is one from another run whatever attempt it claims, and an absent or
 *     unreadable `run_attempt` buys no exemption at all.
 *
 * The "…but its inputs may have changed" worry that makes latest-per-shard look
 * risky in general cannot arise within ONE run: a run is pinned to one commit
 * and one workflow file, and a re-run replays the same event payload. The only
 * way the inputs differ is a different RUN — which the run_id veto already
 * refuses, and which is exactly what a base merge mints (that is how PR #11987
 * got unblocked, leaving the class behind for this card).
 *
 * ## How the static guard decides what a job IS (#6589)
 *
 * `scanWorkflow` has to tell an aggregate GATE (`… --verify …`) from an
 * attesting SHARD (`… --emit …`), and both answers are read out of the same
 * place: the jobs' `run:` text. That classification is by INVOCATION —
 * `invokesScript()` requires the flag to be an argument of a command that runs
 * this script — and never by two substrings co-occurring somewhere in a job.
 *
 * The co-occurrence spelling was live and measured wrong (#6589). Every
 * attesting shard job already contains the string `check-shard-attestation.mjs`
 * (its own `--emit` step at the bottom), so under `text.includes(BASENAME) &&
 * text.includes('--verify')` the sole discriminator was the bare flag substring
 * appearing ANYWHERE in ANY step of that job. Adding a `git rev-parse --verify`
 * to the shard's package-set step reclassified job `test` as a gate and the
 * guard failed with two complaints about properties of a gate that job is not
 * required to have — pointing the reader at #3622/#4928 contracts to break.
 * Whole `--verify`-shaped family: `git show-ref --verify`, `gpg --verify`, …
 *
 * The classifier therefore also drops shell comments, because DOCUMENTING this
 * trap inside a `run:` re-armed it — a comment is part of `run:` (the #4890
 * shape). Making that safe by construction is the point: the self-test's
 * `--verify`-in-a-comment fixture is the pin.
 */

import { requireDependency } from './import-prerequisite.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntrypoint } from './invoked-as.mjs';
import { readShardMatrix, shardTotal } from './ci-shard-matrix.mjs';

/** Artifact-name prefix shared by every shard credential. */
const ARTIFACT_PREFIX = 'shard-attest-';

/** The gate jobs that carry a branch-protection-required context. */
const REQUIRED_GATE_JOBS = ['test-gate', 'dogfood-gate', 'test-ui-gate'];

/**
 * A push run that BORROWED the merge queue's verdict (#31519, ci.yml's
 * `queue-verdict` job, scripts/ci/scheduled-full-run.mjs HALF 4) runs its
 * shards as seed-only legs: no test, so no credential. Two spellings, and only
 * these, are admitted for it:
 *
 *   - a gate's job-level `if:` may be BORROWED_PUSH_GATE_IF instead of
 *     `always()`. The probe runs on `push` alone, so on every other event the
 *     output is empty, the conjunct is true, and the gate is `always()` as
 *     before. On a covered push it skips, and a push run gates no merge, so no
 *     required context goes missing (#3622 is about pull requests and the
 *     queue).
 *   - the attestation pair may carry SEED_ONLY_CREDENTIAL_IF, the same on both
 *     steps. It names no status function, so GitHub still wraps it in the
 *     implicit `success()` that makes the credential mean "every earlier step
 *     succeeded"; it only withholds the pair on a seed-only leg.
 *
 * Either spelling needs `queue-verdict` in the job's `needs:`, or the output
 * reads empty and the guard is decoration. `!= 'true'` on purpose: an empty
 * output (a skipped or dead probe) reads as "run everything".
 */
export const QUEUE_VERDICT_JOB = 'queue-verdict';
export const SEED_ONLY_CREDENTIAL_IF = `needs.${QUEUE_VERDICT_JOB}.outputs.covered != 'true'`;
export const BORROWED_PUSH_GATE_IF = `always() && ${SEED_ONLY_CREDENTIAL_IF}`;

/**
 * The aggregates that stay out of a DRAFT pull request (#43281, ci.yml's "A
 * DRAFT DOES NOT RUN TEST CORE OR TEST UI"), by the required context each one
 * publishes on every other run. The `if:` skips the job; the `name:` keeps the
 * skipped check run off the required name: GitHub publishes the bare expression
 * for a skipped job (measured on PR #43796, run 51269464603).
 * Neither half is admitted without the other: `scanWorkflow` holds the pair,
 * and check:required-contexts holds the name to the same spelling.
 */
export const DRAFT_HELD_GATES = Object.freeze({ 'test-gate': 'Test Core', 'test-ui-gate': 'Test UI' });
export const DRAFT_HELD_GATE_IF = 'always() && !github.event.pull_request.draft';
export const draftHeldName = (context) => `\${{ github.event.pull_request.draft && '${context} (not run on a draft)' || '${context}' }}`;

/** The gate that must be told whether its tests are owed (#43281), and the one expression that says so. */
export const TESTS_OWED_GATE = 'test-gate';
export const TESTS_OWED_FILTER_TERM = "(needs.filter.outputs.core != 'false' || needs.filter.outputs.crosspkg != 'false')";
export const TESTS_OWED_EVENTS = "(github.event_name == 'pull_request' || github.event_name == 'merge_group')";
export const TESTS_OWED_EXPRESSION = `\${{ ${TESTS_OWED_EVENTS} && ${TESTS_OWED_FILTER_TERM} }}`;

const SCRIPT_BASENAME = 'check-shard-attestation.mjs';

/** Repository root, resolved from this file rather than from the cwd. */
function scriptRepoRoot() {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..');
}

// ── The credential ──────────────────────────────────────────────────────────

/** The attestation id (and file stem) for one leg of one job. */
export function attestationId(job, shard, total) {
  return `${job}-${shard}-of-${total}`;
}

/** The artifact name a shard publishes its credential under. */
export function artifactName(job, shard, total) {
  return `${ARTIFACT_PREFIX}${attestationId(job, shard, total)}`;
}

/**
 * Every attestation id a leg is required to produce when it actually runs:
 * the shards it was PLANNED to start (#26084), or 1..total when no plan
 * names it.
 *
 * @param {string} job
 * @param {number} total
 * @param {number[]} [shards] the planned shard indices, as `parsePlannedRoster()` returns them
 */
function rosterFor(job, total, shards) {
  const planned = Array.isArray(shards) ? shards : Array.from({ length: total }, (_, i) => i + 1);
  return planned.map((shard) => attestationId(job, shard, total));
}

/**
 * A planned roster (#26084), read from the value the gate is handed: the SAME
 * expression the leg's `strategy.matrix.shard` reads through `fromJSON`, so
 * it is the list of shards the matrix created. Pure.
 *
 * Only a JSON array of distinct, ascending integers in 1..total is a roster.
 * Anything else is refused with a reason rather than read as "no plan": a
 * matrix GitHub built from a value this cannot read is a matrix nobody can
 * count, and the fallback to 1..total is the workflow expression's job (its
 * `|| '[1, …, N]'`), never this function's.
 *
 * @param {string} text
 * @param {number} total
 * @returns {{ shards: number[] } | { error: string }}
 */
export function parsePlannedRoster(text, total) {
  let value;
  try {
    value = JSON.parse(String(text ?? ''));
  } catch {
    return { error: `the planned roster ${JSON.stringify(text)} is not JSON` };
  }
  if (!Array.isArray(value)) return { error: `the planned roster ${JSON.stringify(text)} is not a JSON array` };
  for (let i = 0; i < value.length; i += 1) {
    const shard = value[i];
    if (!Number.isInteger(shard) || shard < 1 || shard > total) {
      return { error: `the planned roster ${JSON.stringify(text)} names ${JSON.stringify(shard)}, which is not a shard of 1..${total}` };
    }
    if (i > 0 && shard <= value[i - 1]) {
      return { error: `the planned roster ${JSON.stringify(text)} is not strictly ascending — a repeated or reordered shard is not a plan` };
    }
  }
  return { shards: value };
}

/**
 * The attempt a credential (or this process) belongs to, as a positive integer
 * — or `undefined` when it does not say (#11998).
 *
 * `undefined` is the FAIL-CLOSED answer, and every tolerance below demands a
 * readable attempt on BOTH sides before it applies. A credential predating the
 * field, a blank `GITHUB_RUN_ATTEMPT`, `'latest'`, `0`, `1.5` — none of them
 * buys an exemption with a value nobody could read. That direction matters:
 * an unreadable attempt keeps the strict pre-#11998 verdict, so the worst case
 * of a garbled field is the red this card is about, never a silent green.
 */
function parseAttempt(value) {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  if (text === '') return undefined;
  const attempt = Number(text);
  return Number.isInteger(attempt) && attempt > 0 ? attempt : undefined;
}

// ── A cancelled shard: the cause the platform recorded (#22606, #22653) ─────

/**
 * The annotation GitHub writes on a job's check run when the job outlived its
 * own `timeout-minutes` (measured: job 114123251343, `Dogfood Verify CLI` of run
 * 38021470264 — `The job has exceeded the maximum execution time of 20m0s`).
 */
export const CANCEL_CAUSE_TIMEOUT = 'The job has exceeded the maximum execution time';

/**
 * The annotation GitHub writes when `cancel-in-progress` cancels a job because
 * a newer run of the same concurrency group exists (measured: job 114005072147
 * of run 37984828810 — `Canceling since a higher priority waiting request for
 * ci-CI-push-refs/heads/main exists`; job 114173074639 of run 38038213421, the
 * same text for `ci-CI-pull_request-22645`).
 */
export const CANCEL_CAUSE_SUPERSEDED = 'Canceling since a higher priority waiting request for';

/**
 * The shards whose cancel CAUSE decides the verdict (#22606, #22653) — pure,
 * and shared by `judge()` and `--verify`, so the question `--verify` asks the
 * API is exactly the one `judge()` decides on.
 *
 * Only a leg whose aggregate result is `cancelled` asks anything, and only
 * about its UNATTESTED shards — a shard that attested and was cancelled
 * afterwards is counted as attested, as it always was. Two shapes ask:
 *
 *   - a MATRIX leg (`total` > 1) with at least one credential of its own
 *     present: every shard of it with no credential (#22653, amending
 *     #16157). The sibling that attested shows the matrix ran; it does not
 *     show the rest were killed rather than superseded — measured true 1 time
 *     in 157 — so each unattested shard's own record decides;
 *   - a SINGLE-leg roster (`total` 1) with no credential while ANOTHER leg of
 *     the same gate has one (#22606). A single leg has no sibling shard to
 *     show it ran, and a sibling LEG cannot settle it either.
 *
 * A matrix leg with ZERO credentials asks nothing, whatever its siblings did:
 * that is #3668's whole-matrix supersession, which keeps its count-based pass
 * — ruled not extended on #22653. So does a single leg with no attested
 * sibling leg (every leg cancelled with nothing attested).
 *
 * Why the cause is the question and not the answer: `cancelled` is the same
 * word for a shard killed by its own `timeout-minutes` (no verdict at all —
 * runs 34007386254 and 38021470264) and for one cancelled because a newer push
 * superseded the run (#3668 — runs 38036705318 and 37984828810). The count
 * cannot tell them apart; the platform's record on the shard's check run can.
 *
 * @param {{ job: string, total: number, result: string }[]} legs
 * @param {Map<string, unknown>} present
 * @returns {{ id: string, job: string, shard: number, total: number }[]} the
 *   qualifying shards, keyed by attestation id — the key `cancelCauses` uses
 */
export function shardsNeedingCancelCause(legs, present) {
  const attestedAny = (leg) => rosterFor(leg.job, leg.total, leg.shards).some((id) => present.has(id));
  const asked = [];
  for (const leg of legs) {
    if (leg.result !== 'cancelled' || !Number.isInteger(leg.total) || leg.total < 1) continue;
    const askable =
      leg.total > 1 ? attestedAny(leg) : !attestedAny(leg) && legs.some((other) => other.job !== leg.job && attestedAny(other));
    if (!askable) continue;
    // Only a shard the matrix created can have been cancelled (#26084): an
    // unplanned shard never existed, so it has no check run to ask.
    const shards = Array.isArray(leg.shards) ? leg.shards : Array.from({ length: leg.total }, (_, i) => i + 1);
    for (const shard of shards) {
      const id = attestationId(leg.job, shard, leg.total);
      if (!present.has(id)) asked.push({ id, job: leg.job, shard, total: leg.total });
    }
  }
  return asked;
}

/**
 * A cancelled job's check-run annotations, read as a cause (#22606, #22653). Pure.
 *
 * `timeout` wins over `superseded` if both ever appear: it is the red answer,
 * and with two contradictory records the gate fails closed. Anything else — a
 * manual cancel (`The run was canceled by …`), no annotation at all, a message
 * GitHub has not written before — is `other`, which the verdict also treats as
 * red: only a recorded supersession buys #3668's pass on this path.
 *
 * @param {unknown} annotations the `GET …/check-runs/{id}/annotations` array
 * @returns {{ kind: 'timeout' | 'superseded' | 'other', detail: string }}
 */
export function classifyCancelAnnotations(annotations) {
  const list = Array.isArray(annotations) ? annotations : [];
  const messages = list.map((a) => String(a?.message ?? '').trim()).filter(Boolean);
  const timeout = messages.find((m) => m.startsWith(CANCEL_CAUSE_TIMEOUT));
  if (timeout) return { kind: 'timeout', detail: timeout };
  const superseded = messages.find((m) => m.startsWith(CANCEL_CAUSE_SUPERSEDED));
  if (superseded) return { kind: 'superseded', detail: superseded };
  const failures = list.filter((a) => a?.annotation_level === 'failure').map((a) => String(a?.message ?? '').trim()).filter(Boolean);
  const shown = failures.length > 0 ? failures : messages;
  return { kind: 'other', detail: shown.length > 0 ? shown.join(' | ') : 'the check run carries no annotation at all' };
}

// ── The verdict, as a pure function ─────────────────────────────────────────

/**
 * Judge one gate from its legs' declared rosters and the credentials on disk.
 *
 * Pure: every input is an argument, so --self-test exercises the real decision
 * and not a parallel imitation of it.
 *
 * @param {{
 *   gate: string,
 *   legs: { job: string, total: number, result: string, shards?: number[], planResult?: string }[],
 *   filterResult: string,
 *   present: Map<string, Record<string, unknown>>,
 *   runId: string,
 *   runAttempt?: string,
 *   downloadOutcome?: string,
 *   testsOwed?: boolean,
 *   cancelCauses?: Map<string, { kind: 'timeout' | 'superseded' | 'other' | 'unreadable', detail: string }>,
 * }} input `cancelCauses` answers `shardsNeedingCancelCause()` per attestation
 *   id (#22606, #22653); a qualifying shard with no entry is judged as an
 *   unreadable cause. A leg's `shards` is its PLANNED roster (#26084) and
 *   `planResult` the planning job's result; without `shards` the roster is
 *   1..total, exactly as before. `testsOwed` (#43281) withdraws the two passes
 *   that rest on a dead SHA; absent, every verdict is as before.
 * @returns {{ ok: boolean, log: string[], errors: string[] }}
 */
export function judge({ gate, legs, filterResult, present, runId, runAttempt, downloadOutcome, testsOwed = false, cancelCauses }) {
  const log = [];
  const errors = [];
  const allowed = new Set();
  let counted = 0;
  const thisAttempt = parseAttempt(runAttempt);
  const needsCause = new Set(shardsNeedingCancelCause(legs, present).map((asked) => asked.id));
  const causeOf = (id) => cancelCauses?.get(id) ?? { kind: 'unreadable', detail: 'no cancel cause was read for this shard' };
  /** Asked shards whose cancel cause is NOT a recorded supersession, with that cause (#22606, #22653). */
  const killedShards = new Map();
  /** Asked shards whose own check run records a supersession, with that cause (#22606, #22653). */
  const supersededShards = new Map();
  let attestedBeforeSupersession = 0;
  /** How a missing shard's recorded cause reads in a sentence. */
  const causeWords = (cause) =>
    cause.kind === 'timeout'
      ? `killed by its own job timeout ("${cause.detail}")`
      : cause.kind === 'superseded'
        ? `superseded ("${cause.detail}")`
        : `cancel cause ${cause.kind === 'other' ? 'not a recorded supersession' : 'unreadable'} (${cause.detail})`;

  /**
   * Was this credential published by an EARLIER attempt of THIS run (#11998)?
   *
   * Both halves are positive assertions, deliberately: the credential must name
   * this run's id AND a readable attempt lower than the one now judging. A
   * missing run_id, a missing attempt, or an unreadable `GITHUB_RUN_ATTEMPT`
   * here all answer `false`, which is the pre-#11998 judgement.
   */
  const carriedOver = (record) => {
    if (!runId || record?.run_id === undefined || String(record.run_id) !== String(runId)) return false;
    const attempt = parseAttempt(record?.run_attempt);
    return attempt !== undefined && thisAttempt !== undefined && attempt < thisAttempt;
  };

  log.push(`${gate}: counting per-shard positive attestations (#6082), not absence of negatives.`);
  log.push(`  filter job result: ${filterResult || '(unreadable)'}`);
  // Printed so that an unreadable attempt — which silently restores the strict
  // pre-#11998 scope — is diagnosable instead of invisible.
  log.push(`  run ${runId || '(unreadable)'}, attempt ${thisAttempt ?? '(unreadable)'}`);
  if (testsOwed) log.push('  this run owes these tests (a pull request, or a merge queue build): a cancelled run, or a skip no plan explains, is not a pass (#43281, #43502).');
  if (downloadOutcome && downloadOutcome !== 'success') {
    log.push(`  NOTE: the attestation download step itself did not succeed (outcome: ${downloadOutcome}).`);
  }

  // A gate with no legs has verified nothing; reporting OK for it is #4690's
  // defect. Same for a leg whose result did not interpolate.
  if (legs.length === 0) {
    errors.push(`${gate}: no legs were declared — the gate cannot verify anything (see #4690).`);
  }

  for (const leg of legs) {
    const roster = rosterFor(leg.job, leg.total, leg.shards);
    const label = Array.isArray(leg.shards)
      ? `${leg.job} (planned roster ${JSON.stringify(leg.shards)} of ${leg.total}, plan result: ${leg.planResult || '(unreadable)'})`
      : leg.total > 1
        ? `${leg.job} (declared roster 1..${leg.total}/${leg.total})`
        : `${leg.job} (single leg)`;

    if (!leg.result) {
      errors.push(`${gate}: leg ${leg.job} has an empty aggregate result — refusing to guess (see #4690).`);
      for (const id of roster) allowed.add(id);
      continue;
    }

    log.push(`  leg ${label} — aggregate result: ${leg.result}`);

    if (testsOwed && leg.result === 'cancelled') {
      // #43281: a newer run of this pull request may carry this very head, so
      // no supersession is a pass here. A full roster still is: it was tested.
      for (const id of roster) allowed.add(id);
      const missing = roster.filter((id) => !present.has(id));
      if (missing.length > 0) {
        const recorded = missing.filter((id) => needsCause.has(id)).map((id) => `${id}: ${causeWords(causeOf(id))}`);
        errors.push(
          `${gate}: leg ${leg.job} was cancelled with ${missing.length} of ${roster.length} shard(s) unattested (${missing.join(', ')}), and this run owes ` +
            `these tests. The run that cancelled this one can carry the same head, so nothing here says the head was tested (#43281). ` +
            `Read the newest run of this pull request or queue entry; if this is it, re-run it.${recorded.length > 0 ? ` Recorded causes: ${recorded.join('; ')}.` : ''}`,
        );
        continue;
      }
    } else if (leg.result === 'cancelled') {
      // A run-lifecycle state, not a shard verdict — and it arrives in shapes
      // the count alone cannot all tell apart:
      //
      //   - ZERO shards of a matrix leg attested: the whole matrix was
      //     superseded (cancel-in-progress on a newer push, #3668). No shard
      //     produced a verdict, the SHA is dead, and demanding credentials
      //     would paint the false red #3668 removed. Passes without counting
      //     and without a cause read (ruled not extended on #22653).
      //   - AT LEAST ONE shard attested (#16157): the matrix RAN. A sibling
      //     that still reads `cancelled` produced no verdict, so no `failure`
      //     exists to dominate the aggregate — but whether it was KILLED by
      //     its own timeout (run 34007386254: shard 2/6, five siblings
      //     attested) or SUPERSEDED by a newer push after the fast shards had
      //     attested (run 38036705318: shard 5/6 attested, five superseded) is
      //     not in the count. Each unattested shard's recorded cause decides
      //     (#22653): every one a supersession ⇒ #3668's pass; anything else
      //     ⇒ the roster is REQUIRED, the leg falls through to the count, and
      //     every missing shard is named with its cause.
      //   - a SINGLE-leg roster with zero attestations beside an attested
      //     sibling leg (#22606): the same question for its one shard — "a
      //     sibling leg attested" is no discriminator either (run
      //     37984828810 was superseded after the sibling finished).
      for (const id of roster) allowed.add(id);
      const attested = roster.filter((id) => present.has(id));
      const asked = roster.filter((id) => needsCause.has(id));
      if (asked.length > 0) {
        const notSuperseded = asked.filter((id) => causeOf(id).kind !== 'superseded');
        if (notSuperseded.length === 0) {
          for (const id of asked) supersededShards.set(id, causeOf(id));
          attestedBeforeSupersession += attested.length;
          if (leg.total === 1) {
            log.push(`    satisfied (cancelled — superseded, per the leg's own check run: "${causeOf(asked[0]).detail}" — #3668; expected attestations: 0)`);
          } else {
            log.push(
              `    satisfied (cancelled AFTER ${attested.length} of ${roster.length} declared shard(s) attested, and every unattested shard's own ` +
                `check run records a supersession — #3668's pass, by the recorded cause (#22653))`,
            );
            for (const id of roster) {
              const record = present.get(id);
              log.push(record ? `    + ${id}  (run ${record.run_id}, attempt ${record.run_attempt})` : `    ~ ${id}  ${causeWords(causeOf(id))}`);
            }
          }
          continue;
        }
        for (const id of notSuperseded) killedShards.set(id, causeOf(id));
        if (leg.total === 1) {
          const cause = causeOf(asked[0]);
          log.push(
            cause.kind === 'timeout'
              ? `    cancelled by its OWN job timeout ("${cause.detail}") while a sibling leg attested — not a superseded run; the roster is REQUIRED (#22606)`
              : `    cancelled while a sibling leg attested, and the cause is not a recorded supersession (${cause.kind}: ${cause.detail}) — failing closed; the roster is REQUIRED (#22606)`,
          );
        } else {
          log.push(
            `    cancelled AFTER ${attested.length} of ${roster.length} declared shard(s) attested, and ${notSuperseded.length} unattested shard(s) ` +
              `carry no recorded supersession — the roster is REQUIRED and every missing shard is named (#16157, #22653)`,
          );
        }
      } else if (attested.length === 0) {
        log.push(`    satisfied (cancelled — run-lifecycle state, #3668; expected attestations: 0)`);
        continue;
      } else {
        log.push(
          `    cancelled AFTER ${attested.length} of ${roster.length} declared shard(s) attested — not a superseded matrix; ` +
            `the roster is REQUIRED and every missing shard is named (#16157)`,
        );
      }
    }

    if (leg.result === 'skipped') {
      // #26084: a plan job that SUCCEEDED and planned no shard skipped the
      // matrix on purpose — its positive statement that the package set is
      // empty, independent of the filter's result. Only `success` with `[]`
      // reads so; every other plan state falls through to the #4928 guard.
      if (Array.isArray(leg.shards) && leg.shards.length === 0 && leg.planResult === 'success') {
        log.push(`    satisfied (skipped on an empty plan — the planning job found no package to test, #26084; expected attestations: 0)`);
        continue;
      }
      if (testsOwed) {
        errors.push(
          `${gate}: leg ${leg.job} was skipped in a run that owes these tests (filter result: ${filterResult || '(unreadable)'}, plan result: ` +
            `${leg.planResult || '(unreadable)'}). The run was cancelled before the shards started, or its plan went unread: refusing to report a pass over zero runs (#43281).`,
        );
        continue;
      }
      if (filterResult === 'cancelled') {
        for (const id of roster) allowed.add(id);
        log.push(`    satisfied (skipped while the run was cancelled — #3668; expected attestations: 0)`);
        continue;
      }
      if (filterResult !== 'success') {
        errors.push(
          `${gate}: leg ${leg.job} was skipped while the filter job did not succeed (filter result: ${filterResult}). ` +
            `Refusing to report a pass over zero runs — see #4928.`,
        );
        continue;
      }
      // Expected-N adjusts to 0: the filter legitimately said this family has
      // nothing to run. Nothing is allowed either — a credential here would
      // contradict the skip.
      log.push(`    satisfied (skipped by the filter — #4928; expected attestations: 0)`);
      continue;
    }

    for (const id of roster) allowed.add(id);
    const missing = roster.filter((id) => !present.has(id));
    for (const id of roster) {
      const record = present.get(id);
      const carried = record && carriedOver(record) ? '  ← carried over from an earlier attempt of this run (#11998)' : '';
      const recorded = needsCause.has(id) ? ` — ${causeWords(causeOf(id))}` : '';
      log.push(record ? `    + ${id}  (run ${record.run_id}, attempt ${record.run_attempt})${carried}` : `    - ${id}  MISSING${recorded}`);
    }
    log.push(`    attested ${roster.length - missing.length} / ${roster.length} declared shard(s)`);

    counted += roster.length;
    const killed = leg.total === 1 ? killedShards.get(roster[0]) : undefined;
    const killedHere = roster.filter((id) => killedShards.has(id));
    if (missing.length > 0 && killed) {
      errors.push(
        killed.kind === 'timeout'
          ? `${gate}: leg ${leg.job} (single leg) published no positive attestation (${missing.join(', ')}) — it was killed by its ` +
              `own job timeout ("${killed.detail}") while a sibling leg of this gate attested, so it produced no verdict at all. ` +
              `A killed leg is not a passing leg, see #22606.`
          : `${gate}: leg ${leg.job} (single leg) published no positive attestation (${missing.join(', ')}) and was cancelled while a ` +
              `sibling leg of this gate attested; its cancel cause is ${killed.kind === 'other' ? 'not a recorded supersession' : 'unreadable'} ` +
              `(${killed.detail}). Only a recorded supersession passes this shape — failing closed, see #22606.`,
      );
    } else if (missing.length > 0) {
      // #22653: on a partially attested matrix every missing shard was asked
      // for its recorded cause, and the leg only reaches this count when at
      // least one of them is not a supersession. Each of those is named with
      // what its own check run recorded; the superseded rest are said to be.
      const supersededHere = missing.filter((id) => needsCause.has(id) && !killedShards.has(id));
      const causes =
        killedHere.length > 0
          ? ` Only a recorded supersession excuses a missing shard here (#22653): ` +
            `${killedHere.map((id) => `${id}: ${causeWords(killedShards.get(id))}`).join('; ')}` +
            `${supersededHere.length > 0 ? `; ${supersededHere.length} other missing shard(s) (${supersededHere.join(', ')}) record a supersession` : ''}.`
          : '';
      errors.push(
        leg.result === 'cancelled'
          ? `${gate}: ${missing.length} of ${roster.length} declared shard(s) of ${leg.job} published no positive attestation ` +
              `(${missing.join(', ')}) while ${roster.length - missing.length} sibling(s) did ` +
              `(${roster.filter((id) => present.has(id)).join(', ')}). The leg was cancelled mid-run, so the missing ` +
              `shard(s) produced no verdict at all — an untested shard is not a passing shard, see #16157.${causes}`
          : `${gate}: ${missing.length} of ${roster.length} declared shard(s) of ${leg.job} published no positive attestation ` +
              `(${missing.join(', ')}). A shard that never ran cannot be counted as passing — see #6082.`,
      );
    }
    if (leg.result === 'failure') {
      // Declared negative: a leg can attest and only then be failed by a post
      // step. Counting is necessary, not sufficient.
      errors.push(`${gate}: leg ${leg.job} reported result 'failure' — a declared negative is never overridden by a full roster.`);
    }
  }

  // Foreign or stale credentials: the run must not be judged on someone else's.
  for (const [id, record] of present) {
    if (!allowed.has(id)) {
      // #11998: an earlier attempt of THIS run is not "someone else" — it is
      // this same commit, one button press ago. Its credential says nothing
      // about the attempt now being judged, so it is discarded rather than
      // treated as foul play. Discarding grants no pass: this branch only ever
      // ADDED an error, so removing that error cannot manufacture a green that
      // the roster logic above did not already reach.
      if (carriedOver(record)) {
        log.push(
          `  discarded '${id}': published by attempt ${record.run_attempt} of this run, and this is attempt ${thisAttempt} — ` +
            `an earlier attempt's credential is not evidence about this one (#11998).`,
        );
        continue;
      }
      errors.push(`${gate}: unexpected attestation '${id}' that no declared leg accounts for.`);
      continue;
    }
    if (runId && record.run_id !== undefined && String(record.run_id) !== String(runId)) {
      errors.push(`${gate}: attestation '${id}' belongs to run ${record.run_id}, not this run (${runId}).`);
    }
    if (record.attestation !== attestationId(String(record.job), record.shard, record.total)) {
      errors.push(`${gate}: attestation '${id}' does not describe itself consistently (payload: ${JSON.stringify(record)}).`);
    }
  }

  if (errors.length === 0) {
    // A pass by recorded supersession says so, and never claims "none claimed
    // to" over shards that DID attest before the newer push arrived (#22653).
    const superseded =
      supersededShards.size > 0
        ? ` ${supersededShards.size} unattested shard(s) were cancelled by a recorded supersession (#3668, #22653)` +
          `${attestedBeforeSupersession > 0 ? `, after ${attestedBeforeSupersession} sibling shard(s) of their leg(s) attested` : ''}.`
        : '';
    log.push(
      counted > 0
        ? `${gate}: satisfied — all ${counted} declared shard(s) published a positive attestation.${superseded}`
        : supersededShards.size > 0
          ? `${gate}: satisfied — superseded:${superseded}`
          : `${gate}: satisfied — no shard was expected to run, and none claimed to.`,
    );
  }
  return { ok: errors.length === 0, log, errors };
}

// ── Reading the credentials off disk ────────────────────────────────────────

/**
 * Every attestation in `dir`, keyed by id. A missing directory is zero
 * attestations, not an error: the legitimate filter-skipped run downloads
 * nothing at all.
 *
 * @param {string} dir
 * @returns {{ present: Map<string, Record<string, unknown>>, problems: string[] }}
 */
export function readAttestations(dir) {
  const present = new Map();
  const problems = [];
  if (!existsSync(dir)) return { present, problems };
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith('.json')) continue;
    const id = entry.slice(0, -'.json'.length);
    try {
      const record = JSON.parse(readFileSync(join(dir, entry), 'utf8'));
      present.set(id, record);
    } catch (error) {
      problems.push(`attestation '${entry}' is not readable JSON: ${error.message}`);
    }
  }
  return { present, problems };
}

// ── The static drift guard: the gate's roster IS the declared matrix ────────

/** `--leg <job>/<total>:<result>` as the gate spells it. */
const LEG_TOKEN = /--leg\s+['"]?([A-Za-z0-9_-]+)\/(\d+):/g;

/**
 * A PLANNED matrix (#26084): `shard: ${{ fromJSON(needs.PLAN.outputs.KEY ||
 * '[1, …, N]') }}`. The planning job publishes the shards to start; the
 * literal after `||` is the full roster the matrix falls back to when that job
 * published nothing. Pure: the parsed `strategy.matrix.shard` value in, the
 * pieces out — or `null` when the value is not this shape at all, or
 * `{ problem }` when it is this shape with a fallback that is not 1..N.
 *
 * @param {unknown} value
 * @returns {null | { problem: string } | { expression: string, plan: string, key: string, total: number }}
 */
export function plannedMatrix(value) {
  if (typeof value !== 'string') return null;
  const outer = /^\$\{\{\s*fromJSON\((.+)\)\s*\}\}$/.exec(value.trim());
  if (!outer) return null;
  const expression = outer[1].trim();
  const inner = /^needs\.([A-Za-z0-9_-]+)\.outputs\.([A-Za-z0-9_-]+) \|\| '(\[[^']*\])'$/.exec(expression);
  if (!inner) {
    return {
      problem:
        `its matrix reads ${JSON.stringify(value)}, which is not \`\${{ fromJSON(needs.PLAN.outputs.KEY || '[1, …, N]') }}\` — ` +
        'a planned matrix must carry its full roster as the fallback literal, or a dead plan job leaves a matrix nobody can count (#26084)',
    };
  }
  let fallback;
  try {
    fallback = JSON.parse(inner[3]);
  } catch {
    fallback = undefined;
  }
  const total = Array.isArray(fallback) ? fallback.length : 0;
  if (total < 1 || !fallback.every((shard, i) => shard === i + 1)) {
    return { problem: `its planned matrix falls back to ${inner[3]}, which is not the full roster 1..N (#26084)` };
  }
  return { expression, plan: inner[1], key: inner[2], total };
}

/**
 * One `run:` block, split into the individual commands a shell would execute.
 *
 * Three properties, each of which the classification below rests on:
 *
 *   - a backslash-newline continuation JOINS its lines into one command, so a
 *     flag written on a continuation line is still an argument of the command
 *     that started two lines up (which is how both invocations in ci.yml are
 *     actually spelled);
 *   - a `#` comment is DROPPED, so writing about this classifier inside a
 *     `run:` cannot re-trigger it (#6589's second-order trap);
 *   - quoting is honoured, so a `#` or a `|` inside an argument stays an
 *     argument rather than silently truncating the command — a false negative
 *     here would disable the gate quietly, which is the one outcome worse than
 *     the false positive #6589 is about.
 *
 * Deliberately a small lexer and not a shell: it recognises comments, quotes,
 * continuations and the separators `; & && | ||` plus newline. Anything more
 * exotic in a `run:` block (heredocs, process substitution) can only make a
 * command look like fewer commands, never like more, so it cannot manufacture
 * a classification.
 *
 * @param {unknown} runText a step's `run:` string
 * @returns {string[]} the commands, in order, comments and separators removed
 */
export function shellCommands(runText) {
  if (typeof runText !== 'string') return [];
  const commands = [];
  let current = '';
  let quote = '';
  let atWordStart = true;
  const flush = () => {
    const command = current.trim();
    if (command) commands.push(command);
    current = '';
    atWordStart = true;
  };
  for (let i = 0; i < runText.length; i += 1) {
    const ch = runText[i];
    if (quote) {
      // Inside single quotes a backslash is literal; inside double quotes it
      // escapes the next character. Either way the pair stays in the argument.
      if (ch === '\\' && quote === '"' && i + 1 < runText.length) {
        current += ch + runText[i + 1];
        i += 1;
        continue;
      }
      current += ch;
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '\\') {
      if (runText[i + 1] === '\n') {
        current += ' ';
        i += 1;
        atWordStart = true;
        continue;
      }
      if (i + 1 < runText.length) {
        current += ch + runText[i + 1];
        i += 1;
        atWordStart = false;
        continue;
      }
      current += ch;
      continue;
    }
    if (ch === '#' && atWordStart) {
      while (i < runText.length && runText[i] !== '\n') i += 1;
      flush();
      continue;
    }
    if (ch === '\n' || ch === ';' || ch === '&' || ch === '|') {
      flush();
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      atWordStart = false;
      continue;
    }
    current += ch;
    atWordStart = ch === ' ' || ch === '\t';
  }
  flush();
  return commands;
}

/**
 * One shell command, split into words, each marked as QUOTED or not.
 *
 * ⚠️ Not a second comment stripper — it handles no `#` at all. It runs on
 * `shellCommands()` OUTPUT, where comments are already gone, and recovers the
 * one thing that function does not expose: where the words are, and which of
 * them came out of a quoted region.
 *
 * Shell does not word-split inside quotes, so
 * `echo "node scripts/check-shard-attestation.mjs --verify is how you check"`
 * is TWO words — the program `echo`, and one quoted blob — and no amount of
 * splitting on whitespace will make the blob look like a program being run.
 * The tokenizer this replaced did exactly that (`command.split(/\s+/)` then
 * `token.replace(/^['"]|['"]$/g, '')`), which tore the blob into pieces and
 * read the script name plus its flag inside a STRING as an invocation (#10889).
 *
 * ## Why this lives HERE and not beside its first caller
 *
 * It arrived in `check-required-contexts.mjs` (#10877/#10884), which needed the
 * same narrow reading first. It is defined here because the two files already
 * have exactly ONE import edge and it points `check-required-contexts` →
 * `check-shard-attestation` (that file imports `shellCommands` from this one).
 * A helper kept in the importer cannot be reached from the importee without a
 * cycle, so "adopt the sibling's helper" mechanically means moving it DOWN to
 * the lexer it already consumes — commands out of a `run:` block, then words
 * out of a command, one layer above the other in one home. The alternative,
 * re-typing it here, is the hand-mirror #10628 had to undo; the obstacle that
 * justified the mirror there (a module that ran its gate on import) does not
 * exist here, because this file has been behind `isEntrypoint()` all along.
 *
 * @param {string} command one command from `shellCommands()`
 * @returns {{ word: string, quoted: boolean }[]}
 */
export function commandWords(command) {
  const words = [];
  let word = '';
  let quoted = false;
  let started = false;
  let quote = '';
  const flush = () => {
    if (started) words.push({ word, quoted });
    word = '';
    quoted = false;
    started = false;
  };
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      // Inside double quotes a backslash escapes the next character; inside
      // single quotes it is literal. Either way the result stays in this word.
      if (ch === '\\' && quote === '"' && i + 1 < command.length) {
        word += command[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = '';
        continue;
      }
      word += ch;
      continue;
    }
    if (ch === '\\' && i + 1 < command.length) {
      word += command[i + 1];
      i += 1;
      started = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      quoted = true;
      started = true;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      flush();
      continue;
    }
    word += ch;
    started = true;
  }
  flush();
  return words;
}

/**
 * Does this command RUN `program`, with `arg` among the arguments it passes?
 *
 * Two conditions, and the ASYMMETRY between them is the whole recognizer:
 *
 *   - the PROGRAM word must be UNQUOTED. A quoted word is a string being
 *     handed to something else, and the something else is usually `echo`;
 *   - ARGUMENTS may be quoted freely. `--verify` and `"--verify"` are the same
 *     argument to the same invocation, and refusing the quoted spelling would
 *     narrow a PRESENCE assertion into a false red — the failure mode that
 *     gets a pin loosened rather than fixed.
 *
 * Plus adjacency (#6589), which the co-occurrence spelling lacked: the argument
 * must belong to a command that runs the program, not merely appear near it.
 *
 * @param {string} command one command from `shellCommands()`
 * @param {string} program an executable or script basename, e.g. `pnpm`
 * @param {string} arg the argument that makes it THE invocation
 */
export function invokes(command, program, arg) {
  const words = commandWords(command);
  const at = words.findIndex(({ word, quoted }) => !quoted && (word === program || word.endsWith(`/${program}`)));
  if (at === -1) return false;
  return words.slice(at + 1).some(({ word }) => word === arg || word.startsWith(`${arg}=`));
}

/**
 * Does this `run:` text INVOKE this script with `flag`?
 *
 * Adjacency, not co-occurrence (#6589): the flag must be an argument of a
 * command that runs `SCRIPT_BASENAME`. The script named in one step and the
 * flag spelled in another — or in a comment, or as an argument of some other
 * program entirely — no longer add up to an invocation.
 *
 * ## …and the command that "runs" it must not be an `echo` (#10889)
 *
 * Adjacency alone was still satisfied by PROSE, because the tokenizer under it
 * split on whitespace and stripped the quotes off each piece. Measured on the
 * tree that had it:
 *
 *     echo "node scripts/check-shard-attestation.mjs --verify is how you check"
 *
 * read as a genuine `--verify` invocation. The direction is what makes it worth
 * fixing: `invokesScript` feeds PRESENCE questions — does an attesting job end
 * with the `--emit` pair, does an aggregate gate run `--verify` — and a
 * presence assertion fails toward a silent GREEN, so the symptom is this guard
 * reporting that a leg attests when it does not.
 *
 * ⚠️ One spelling of that was green already, and only by ACCIDENT:
 * `echo "::error::check-shard-attestation.mjs --verify exited 1"` missed
 * because `::error::` fuses onto the basename token, matching neither
 * `=== SCRIPT_BASENAME` nor `endsWith('/' + SCRIPT_BASENAME)`. Write the same
 * annotation with a SPACE after `::error::` and it counted. Both spellings are
 * pinned in the self-test, because a fix that only handles the obvious one
 * leaves the fragile one behind — and writing a diagnostic ABOUT this script is
 * the #4890 shape that keeps re-arming this family (#6589's own second-order
 * trap was a comment; this one is an `echo`).
 *
 * @param {unknown} runText a step's `run:` string
 * @param {string} flag e.g. `--verify` or `--emit`
 */
export function invokesScript(runText, flag) {
  return shellCommands(runText).some((command) => invokes(command, SCRIPT_BASENAME, flag));
}

/**
 * The `--total` a `run:` block hands this script's `--emit`, as the word
 * `emit()` itself would read (`argValue`: the word after the first `--total`),
 * or `undefined` when it hands none. `--total=14` is `undefined` here because
 * `emit()` does not read that spelling either. Pure.
 *
 * @param {unknown} runText a step's `run:` string
 */
export function emittedTotal(runText) {
  const command = shellCommands(runText).find((candidate) => invokes(candidate, SCRIPT_BASENAME, '--emit'));
  if (command === undefined) return undefined;
  const words = commandWords(command).map(({ word }) => word);
  const at = words.indexOf('--total');
  return at === -1 ? undefined : words[at + 1];
}

/**
 * Scan `.github/workflows/ci.yml` and hold the gates to their own declaration.
 *
 * The whole point of "declared = enforced" is that the roster the gate counts
 * against cannot drift from the matrix the shards actually run. GitHub gives no
 * way to share one literal between `strategy.matrix` and a downstream job's
 * step (the `env` context is not available in `strategy`), so the two literals
 * are reconciled HERE instead of being remembered.
 *
 * Missing input is a failure, never a pass (#4690): no workflow file, no gate,
 * an unparseable document — every one of them is a problem, because a scan that
 * reads nothing is indistinguishable from a scan that found nothing wrong.
 *
 * @param {string} root repository root (or a fixture root in --self-test)
 * @returns {Promise<{ problems: string[], gates: number, legs: number, attesters: number }>}
 */
export async function scanWorkflow(root) {
  const { parse } = await requireDependency('yaml', () => import('yaml'), import.meta.url);
  const problems = [];
  const file = join(root, '.github', 'workflows', 'ci.yml');
  if (!existsSync(file)) {
    return { problems: [`${file} does not exist — nothing was verified (see #4690).`], gates: 0, legs: 0, attesters: 0, gateIds: [], attesterIds: [] };
  }

  let doc;
  let workflowText = '';
  try {
    workflowText = readFileSync(file, 'utf8');
    doc = parse(workflowText);
  } catch (error) {
    return { problems: [`${file} does not parse as YAML: ${error.message}`], gates: 0, legs: 0, attesters: 0, gateIds: [], attesterIds: [] };
  }
  const jobs = doc && typeof doc === 'object' ? doc.jobs : undefined;
  if (!jobs || typeof jobs !== 'object') {
    return { problems: [`${file} has no jobs: map — nothing was verified (see #4690).`], gates: 0, legs: 0, attesters: 0, gateIds: [], attesterIds: [] };
  }

  const stepsOf = (job) => (Array.isArray(job?.steps) ? job.steps : []);
  const runTextOf = (job) =>
    stepsOf(job)
      .map((step) => (typeof step?.run === 'string' ? step.run : ''))
      .join('\n');
  /**
   * Does any single step of this job invoke this script with `flag`?
   *
   * Per STEP, never over the job's joined text: two steps' texts concatenated
   * are not a command, and treating them as one is exactly #6589.
   */
  const jobInvokes = (job, flag) => stepsOf(job).some((step) => invokesScript(step?.run, flag));

  /**
   * The shard count a job DECLARES: a matrix's length, a planned matrix's
   * fallback roster (#26084), or 1 for a single job.
   */
  const declaredTotal = (job) => {
    const shard = job?.strategy?.matrix?.shard;
    if (shard === undefined) return 1;
    if (Array.isArray(shard)) return shard.length;
    const planned = plannedMatrix(shard);
    return planned && 'total' in planned ? planned.total : NaN;
  };

  const gates = new Map();
  const claimed = new Map();
  /** Each gate's download patterns, and the artifact names its legs upload (one per roster shard). */
  const downloads = new Map();
  const uploads = new Map();
  for (const [id, job] of Object.entries(jobs)) {
    if (!jobInvokes(job, '--verify')) continue;
    const text = runTextOf(job);
    const legs = [...text.matchAll(LEG_TOKEN)].map((m) => ({ job: m[1], total: Number(m[2]) }));
    gates.set(id, legs);
    const needs = Array.isArray(job.needs) ? job.needs : job.needs ? [job.needs] : [];
    // #43281: a gate held off a draft carries BOTH halves, and no other gate carries either.
    const held = Object.hasOwn(DRAFT_HELD_GATES, id) ? DRAFT_HELD_GATES[id] : null;
    if (held !== null) {
      if (job.if !== DRAFT_HELD_GATE_IF) {
        problems.push(
          `gate '${id}' must carry the job-level if: ${JSON.stringify(DRAFT_HELD_GATE_IF)}, and carries ${JSON.stringify(job.if)}. ` +
            `Without always() a failed dependency publishes no '${held}' (#3622); without the draft term it takes a runner on every draft push (#43281).`,
        );
      }
      if (job.name !== draftHeldName(held)) {
        problems.push(
          `gate '${id}' must be named ${JSON.stringify(draftHeldName(held))}, and is named ${JSON.stringify(job.name)}. A draft skips this job, and a skipped ` +
            `job under the required name '${held}' counts as PASSED: an untested change could land (#43281).`,
        );
      }
    } else if (job.if !== 'always()' && job.if !== BORROWED_PUSH_GATE_IF) {
      problems.push(
        `job '${id}' is an aggregate gate but its job-level if: is ${JSON.stringify(job.if)}, not always() ` +
          `(or ${JSON.stringify(BORROWED_PUSH_GATE_IF)}, #31519) — a gate that skips publishes no required context (#3622).`,
      );
    } else if (job.if === BORROWED_PUSH_GATE_IF && !needs.includes(QUEUE_VERDICT_JOB)) {
      problems.push(`gate '${id}' reads needs.${QUEUE_VERDICT_JOB} in its if: without listing '${QUEUE_VERDICT_JOB}' in needs:, so the output is always empty (#31519).`);
    }
    if (id === TESTS_OWED_GATE) {
      const step = stepsOf(job).find((candidate) => invokesScript(candidate?.run, '--verify'));
      const token = /--tests-owed\s+['"]?\$\{?([A-Za-z_][A-Za-z0-9_]*)/.exec(String(step?.run ?? ''));
      if (!token || step?.env?.[token[1]] !== TESTS_OWED_EXPRESSION) {
        problems.push(
          `gate '${id}' must pass --tests-owed "$VAR" with VAR set to \`${TESTS_OWED_EXPRESSION}\`, or a cancelled pull-request or queue run reads as a pass on a head ` +
            `nobody tested (#43281, #43502).`,
        );
      }
      const unread = legs.filter((leg) => jobs[leg.job] && !String(jobs[leg.job].if ?? '').includes(TESTS_OWED_FILTER_TERM));
      if (unread.length > 0) {
        problems.push(`gate '${id}' says the tests are owed on ${TESTS_OWED_FILTER_TERM}, which job '${unread[0].job}' does not read in its if: any more (#43281).`);
      }
    }
    if (!needs.includes('filter')) {
      problems.push(`gate '${id}' does not list 'filter' in needs:, so it cannot apply the #4928 skipped-only-when-filter-succeeded guard.`);
    }
    const patterns = stepsOf(job)
      .filter((step) => typeof step?.uses === 'string' && step.uses.startsWith('actions/download-artifact@'))
      .map((step) => String(step?.with?.pattern ?? ''));
    if (patterns.length === 0) {
      problems.push(`gate '${id}' never downloads the shard attestations it claims to count.`);
    }
    downloads.set(id, patterns);
    uploads.set(id, []);

    // #22606 / #22653: the legs `shardsNeedingCancelCause` can ever ask about —
    // every MATRIX leg (a partially attested one asks per unattested shard)
    // and a single-leg roster beside another leg. That read is declared HERE
    // or it is not done: without the permissions and the token every such
    // verdict fails closed — a superseded run painted red, #3668's false red
    // back — and without a display name the runtime can read from the text,
    // the shard's check run cannot be found at all.
    const causeLegs = legs.filter((leg) => leg.total > 1 || legs.length > 1);
    if (causeLegs.length > 0) {
      const perms = job.permissions;
      const grants = (scope) =>
        perms === 'read-all' || perms === 'write-all' || (perms && typeof perms === 'object' && ['read', 'write'].includes(perms[scope]));
      for (const scope of ['actions', 'checks']) {
        if (!grants(scope)) {
          problems.push(
            `gate '${id}' counts ${causeLegs.map((leg) => `'${leg.job}'`).join(', ')}, whose cancelled shards are judged by their recorded ` +
              `cancel cause — and that read needs \`permissions: ${scope}: read\` on the gate job (#22606, #22653).`,
          );
        }
      }
      const verifyStep = stepsOf(job).find((step) => invokesScript(step?.run, '--verify'));
      if (!verifyStep?.env || typeof verifyStep.env.GITHUB_TOKEN !== 'string' || verifyStep.env.GITHUB_TOKEN.trim() === '') {
        problems.push(
          `gate '${id}': its --verify step must receive GITHUB_TOKEN in its env for the cancel-cause read of ` +
            `${causeLegs.map((leg) => `'${leg.job}'`).join(', ')} (#22606, #22653).`,
        );
      }
      for (const leg of causeLegs) {
        const target = jobs[leg.job];
        if (!target) continue; // reported below as an unknown leg
        if (leg.total === 1) {
          const declared = typeof target.name === 'string' ? target.name : leg.job;
          const seen = workflowJobDisplayName(workflowText, leg.job);
          if (seen !== declared) {
            problems.push(
              `job '${leg.job}' is named ${JSON.stringify(declared)} but the runtime's text reading resolves ${JSON.stringify(seen ?? null)} — ` +
                `the cancel-cause read finds the leg's check run by that name, so a cancelled '${leg.job}' could never be judged (#22606). ` +
                `Give it a literal, single-line \`name:\`.`,
            );
          }
          continue;
        }
        // A matrix shard's check run is listed under the EXPANDED name
        // (`Test Core (3/6)`, measured on run 38036705318), so the template
        // must hold `${{ matrix.shard }}` and no other expression, and the
        // text reading must expand to what the parsed YAML expands to, for
        // every shard on the roster.
        for (let shard = 1; shard <= leg.total; shard += 1) {
          const declared = expandMatrixShardName(target.name, shard);
          const seen = workflowJobDisplayName(workflowText, leg.job, shard);
          if (declared === undefined || seen !== declared) {
            problems.push(
              `job '${leg.job}' is named ${JSON.stringify(target.name ?? null)}, which for shard ${shard} the parsed YAML expands to ` +
                `${JSON.stringify(declared ?? null)} and the runtime's text reading to ${JSON.stringify(seen ?? null)} — the cancel-cause ` +
                `read finds a shard's check run by that name, so a cancelled shard of '${leg.job}' could never be judged (#22653). ` +
                `Give it a single-line \`name:\` whose only expression is \`\${{ matrix.shard }}\`.`,
            );
            break;
          }
        }
      }
    }

    for (const leg of legs) {
      const target = jobs[leg.job];
      if (!target) {
        problems.push(`gate '${id}' counts a leg '${leg.job}' that is not a job in this workflow.`);
        continue;
      }
      if (claimed.has(leg.job)) {
        problems.push(`job '${leg.job}' is counted by both '${claimed.get(leg.job)}' and '${id}' — one attesting job, one gate.`);
      }
      claimed.set(leg.job, id);
      if (!needs.includes(leg.job)) {
        problems.push(`gate '${id}' counts leg '${leg.job}' but does not list it in needs:, so it cannot read its result.`);
      }
      const total = declaredTotal(target);
      const planned = plannedMatrix(target?.strategy?.matrix?.shard);
      if (planned && 'problem' in planned) {
        problems.push(`job '${leg.job}': ${planned.problem}.`);
        continue;
      }
      if (!Number.isInteger(total)) {
        problems.push(`job '${leg.job}' declares a strategy.matrix.shard that is not a list — the roster cannot be derived.`);
        continue;
      }
      // #26084: a planned matrix is counted against the PLANNED roster, so the
      // gate must be handed the very expression the matrix reads, and the plan
      // job's result beside it.
      const verifyStep = stepsOf(job).find((step) => invokesScript(step?.run, '--verify'));
      const verifyRun = typeof verifyStep?.run === 'string' ? verifyStep.run : '';
      const verifyEnv = verifyStep?.env && typeof verifyStep.env === 'object' ? verifyStep.env : {};
      const plannedToken = new RegExp(`--planned\\s+['"]?${leg.job}=\\$\\{?([A-Za-z_][A-Za-z0-9_]*)`).exec(verifyRun);
      if (planned) {
        const targetNeeds = Array.isArray(target.needs) ? target.needs : target.needs ? [target.needs] : [];
        if (!targetNeeds.includes(planned.plan)) {
          problems.push(`job '${leg.job}' builds its matrix from needs.${planned.plan} but does not list '${planned.plan}' in needs: (#26084).`);
        }
        if (!needs.includes(planned.plan)) {
          problems.push(`gate '${id}' counts the planned leg '${leg.job}' but does not list its plan job '${planned.plan}' in needs:, so it cannot read the roster (#26084).`);
        }
        const wanted = `\${{ ${planned.expression} }}`;
        if (!plannedToken) {
          problems.push(
            `gate '${id}' counts '${leg.job}', whose matrix is planned by '${planned.plan}', without --planned "${leg.job}=…" — ` +
              `it would count 1..${total} against a matrix that created only the planned shards (#26084).`,
          );
        } else if (verifyEnv[plannedToken[1]] !== wanted) {
          problems.push(
            `gate '${id}' hands --planned "${leg.job}=$${plannedToken[1]}" the value ${JSON.stringify(verifyEnv[plannedToken[1]] ?? null)}, ` +
              `not the matrix's own expression ${JSON.stringify(wanted)} — the gate and the matrix would count different rosters (#26084).`,
          );
        }
        const resultToken = /--plan-result\s+['"]?\$\{?([A-Za-z_][A-Za-z0-9_]*)/.exec(verifyRun);
        if (!resultToken || verifyEnv[resultToken[1]] !== `\${{ needs.${planned.plan}.result }}`) {
          problems.push(`gate '${id}' must pass --plan-result "$VAR" with VAR set to \`\${{ needs.${planned.plan}.result }}\` for the planned leg '${leg.job}' (#26084).`);
        }
      } else if (plannedToken) {
        problems.push(`gate '${id}' passes --planned for '${leg.job}', whose matrix is a literal list — there is no plan to narrow it (#26084).`);
      }
      if (total !== leg.total) {
        problems.push(
          `gate '${id}' expects ${leg.total} attestation(s) from '${leg.job}', which declares ${total} shard(s). ` +
            `Change the matrix and the gate's --leg together, or the gate counts against a roster that no longer exists (#6082).`,
        );
      }
      // The credential must mean "every step of this job passed": emit + upload
      // are the LAST two steps and neither may carry an `if:`.
      const steps = stepsOf(target);
      const [emit, upload] = steps.slice(-2);
      const emitsHere = invokesScript(emit?.run, '--emit');
      const uploadsHere = typeof upload?.uses === 'string' && upload.uses.startsWith('actions/upload-artifact@');
      if (!emitsHere || !uploadsHere) {
        problems.push(
          `job '${leg.job}' must END with the attestation pair (${SCRIPT_BASENAME} --emit, then actions/upload-artifact). ` +
            `Anything after them can fail the job while its credential already counts as a pass (#6082).`,
        );
        continue;
      }
      // The credential's own id carries `--total`, so an emit step left behind
      // by a matrix change publishes `dogfood-1-of-4` where the gate counts
      // `dogfood-1-of-6`: every queue group red, and nothing red before it.
      const emitted = emittedTotal(emit.run);
      if (emitted !== String(total)) {
        problems.push(
          `job '${leg.job}' declares ${total} shard(s), but its attestation step passes --total ${emitted ?? '(none)'} — each credential would ` +
            `name a roster the gate does not count, so '${id}' goes red on every run. Pass --total ${total}.`,
        );
      }
      const targetNeeds = Array.isArray(target.needs) ? target.needs : target.needs ? [target.needs] : [];
      const seedOnlyGuard = emit.if === SEED_ONLY_CREDENTIAL_IF && upload.if === SEED_ONLY_CREDENTIAL_IF;
      if (!seedOnlyGuard && (emit.if !== undefined || upload.if !== undefined)) {
        problems.push(
          `job '${leg.job}' guards its attestation steps with an if: — the credential must mean "every earlier step succeeded", which only an unguarded step says (#6082). ` +
            `The one guard admitted is ${JSON.stringify(SEED_ONLY_CREDENTIAL_IF)} on BOTH steps (#31519).`,
        );
      } else if (seedOnlyGuard && !targetNeeds.includes(QUEUE_VERDICT_JOB)) {
        problems.push(`job '${leg.job}' guards its attestation pair on needs.${QUEUE_VERDICT_JOB} without listing '${QUEUE_VERDICT_JOB}' in needs: (#31519).`);
      }
      const declaredName = String(upload?.with?.name ?? '');
      if (!declaredName.startsWith(`${ARTIFACT_PREFIX}${leg.job}-`) || !declaredName.endsWith(`-of-${leg.total}`)) {
        problems.push(
          `job '${leg.job}' uploads its attestation as '${declaredName}', which the gate cannot count — it must read ` +
            `'${ARTIFACT_PREFIX}${leg.job}-<shard>-of-${leg.total}'.`,
        );
      }
      // Every shard's EXPANDED name, matched the way download-artifact
      // matches a pattern (#31914): a prefix test passed `shard-attest-test-*`
      // for Test Core while that pattern also downloads `shard-attest-test-ui-*`.
      const names = Array.from({ length: leg.total }, (_, i) => expandMatrixShardName(declaredName, i + 1) ?? declaredName);
      uploads.get(id).push(...names.map((name) => ({ leg: leg.job, name })));
      const unmatched = names.filter((name) => !patterns.some((p) => artifactPatternMatches(p, name)));
      if (unmatched.length > 0) {
        problems.push(`gate '${id}' downloads pattern(s) ${JSON.stringify(patterns)}, none of which matches '${unmatched[0]}' ('${declaredName}').`);
      }
    }
  }
  // A gate that downloads ANOTHER gate's credentials reads them as unexpected
  // and goes red on a run where both lanes ran (#31914: `shard-attest-test-*`
  // is a prefix of `shard-attest-test-ui-*`). Each pattern must match its own
  // gate's legs only.
  for (const [id, patterns] of downloads) {
    for (const [other, named] of uploads) {
      if (other === id) continue;
      const caught = named.find(({ name }) => patterns.some((p) => artifactPatternMatches(p, name)));
      if (caught) {
        problems.push(
          `gate '${id}' downloads pattern(s) ${JSON.stringify(patterns)}, which also match '${caught.name}', a credential of '${caught.leg}' that ` +
            `gate '${other}' counts — '${id}' would read it as an unexpected attestation and go red on any run where both ran (#31914).`,
        );
      }
    }
  }

  for (const required of REQUIRED_GATE_JOBS) {
    if (!gates.has(required)) {
      problems.push(`job '${required}' carries a branch-protection-required context but no longer counts shard attestations (#6082/#3622).`);
    }
  }
  // Any job that publishes a credential must be counted by exactly one gate,
  // or the credential is decoration. Same invocation test as the gate side and
  // as `emitsHere` above (#6589): the question is "does this job publish a
  // credential the way the pair check requires", and a bare `--emit` substring
  // — `esbuild --emit`, a comment — does not answer it.
  for (const [id, job] of Object.entries(jobs)) {
    if (jobInvokes(job, '--emit') && !claimed.has(id)) {
      problems.push(`job '${id}' publishes an attestation that no gate counts — declared but not enforced.`);
    }
  }

  const legs = [...gates.values()].reduce((n, l) => n + l.length, 0);
  // `gateIds` / `attesterIds` are the CLASSIFICATION itself, reported so a test
  // can assert what a job was taken for instead of inferring it from the
  // absence of a problem — #6589's misclassification produced problems that
  // named neither the classifier nor the flag.
  return { problems, gates: gates.size, legs, attesters: claimed.size, gateIds: [...gates.keys()], attesterIds: [...claimed.keys()] };
}

/**
 * Does an `actions/download-artifact` `pattern:` match this artifact name?
 * The action matches with minimatch; artifact names hold no `/`, so the
 * subset read here is the whole of it for them: `*`, `?` and a `[...]` class
 * (`!` or `^` negating). Anything else is a literal character. Pure.
 *
 * @param {string} pattern
 * @param {string} name
 */
export function artifactPatternMatches(pattern, name) {
  let source = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === '*') source += '.*';
    else if (c === '?') source += '.';
    else if (c === '[' && pattern.indexOf(']', i + 2) !== -1) {
      const close = pattern.indexOf(']', i + 2);
      let body = pattern.slice(i + 1, close);
      const negate = body.startsWith('!') || body.startsWith('^');
      if (negate) body = body.slice(1);
      source += `[${negate ? '^' : ''}${body.replace(/[\\\]]/g, '\\$&')}]`;
      i = close;
    } else source += c.replace(/[.+^${}()|\\[\]]/g, '\\$&');
  }
  return new RegExp(`^${source}$`).test(name);
}

// ── Reading a cancelled shard's cause off the platform (#22606, #22653) ─────

/**
 * One matrix shard's display name: the job's `name:` template with every
 * `${{ matrix.shard }}` replaced by the shard number, the way the runner
 * expands it — measured: `Test Core (${{ matrix.shard }}/6)` is listed as
 * `Test Core (3/6)` by the jobs API (run 38036705318), and
 * `Dogfood Regression Gate (${{ matrix.shard }}/3)` as `… (1/3)` (run
 * 38044009552).
 *
 * `undefined` means "cannot say", and the caller then fails closed: a template
 * holding no `${{ matrix.shard }}` (GitHub then appends the matrix values
 * itself, a shape this does not reproduce), one holding any OTHER expression,
 * or no template at all.
 *
 * @param {unknown} template a job's `name:` value
 * @param {number} shard the shard number on the roster (1..N)
 * @returns {string | undefined}
 */
export function expandMatrixShardName(template, shard) {
  if (typeof template !== 'string' || !Number.isInteger(shard)) return undefined;
  const expression = /\$\{\{\s*matrix\.shard\s*\}\}/g;
  if (!expression.test(template)) return undefined;
  const expanded = template.replace(expression, String(shard));
  return expanded.includes('${{') ? undefined : expanded;
}

/**
 * A job's display name as the jobs API reports it, read from the workflow TEXT
 * — for a matrix job, the name of ONE shard (`shard`), expanded by
 * `expandMatrixShardName`.
 *
 * Text, not YAML, on purpose: `--verify` runs in a gate job that checks out the
 * repository and never installs dependencies, so the `yaml` package
 * `scanWorkflow()` uses is not there. The static guard (which does have it)
 * holds this reading equal to the parsed `name:` for every leg — and every
 * shard of it — the cause read can be asked about, so the two cannot drift
 * apart silently.
 *
 * `undefined` means "cannot say" — an expression other than a matrix shard's
 * (`${{ … }}`), a block scalar, an unterminated quote, no such job — and the
 * caller then fails closed. A job with no `name:` is shown by GitHub under its
 * id, so the id is returned; a matrix job with no `name:` is `undefined`.
 *
 * @param {string} text the workflow file's contents
 * @param {string} jobKey the job's id under `jobs:`
 * @param {number} [shard] the shard to name, for a matrix job
 * @returns {string | undefined}
 */
export function workflowJobDisplayName(text, jobKey, shard) {
  const lines = String(text ?? '').split(/\r?\n/);
  const jobsAt = lines.findIndex((line) => /^jobs:\s*(#.*)?$/.test(line));
  if (jobsAt === -1) return undefined;
  const header = new RegExp(`^  ${jobKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*(#.*)?$`);
  let at = -1;
  for (let i = jobsAt + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && !lines[i].startsWith('#')) break;
    if (header.test(lines[i])) {
      at = i;
      break;
    }
  }
  if (at === -1) return undefined;
  for (let i = at + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*(#.*)?$/.test(line)) continue;
    if (/^ {0,3}\S/.test(line)) break; // the next job, or a top-level key
    const match = /^ {4}name:[ \t]*(.*?)[ \t]*$/.exec(line);
    if (!match) continue;
    const raw = match[1];
    let value;
    if (raw.startsWith("'")) {
      const quoted = /^'((?:[^']|'')*)'(?:[ \t]+#.*)?$/.exec(raw);
      if (!quoted) return undefined;
      value = quoted[1].replace(/''/g, "'");
    } else if (raw.startsWith('"')) {
      const quoted = /^("(?:[^"\\]|\\.)*")(?:[ \t]+#.*)?$/.exec(raw);
      try {
        value = quoted ? JSON.parse(quoted[1]) : undefined;
      } catch {
        return undefined;
      }
    } else {
      value = raw.replace(/[ \t]+#.*$/, '');
    }
    if (typeof value !== 'string' || value === '' || value === '|' || value === '>') return undefined;
    if (shard !== undefined) return expandMatrixShardName(value, shard);
    return value.includes('${{') ? undefined : value;
  }
  return shard === undefined ? jobKey : undefined;
}

/**
 * The live fetcher: one JSON GET against the REST API with the job's token.
 * One retry, for a 5xx / 429 / network failure only — a 4xx is an answer (a
 * 403 here names a missing `permissions:` entry and asking again does not help).
 * The token is never printed: every failure carries the status and GitHub's own
 * message, nothing else.
 *
 * @returns {(url: string) => Promise<{ ok: true, status: number, body: unknown } | { ok: false, status: number, error: string }>}
 */
export function githubFetchJson(token, { fetchImpl = globalThis.fetch, timeoutMs = 20_000, retryDelayMs = 2_000 } = {}) {
  return async (url) => {
    let last = { ok: false, status: 0, error: 'not attempted' };
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const res = await fetchImpl(url, {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': SCRIPT_BASENAME,
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) return { ok: true, status: res.status, body: await res.json() };
        last = { ok: false, status: res.status, error: (await res.text()).replace(/\s+/g, ' ').slice(0, 300) };
        if (res.status < 500 && res.status !== 429) return last;
      } catch (error) {
        last = { ok: false, status: 0, error: String(error?.message ?? error) };
      }
      if (attempt === 1) await new Promise((done) => setTimeout(done, retryDelayMs));
    }
    return last;
  };
}

/**
 * The cause the platform recorded for every shard `shardsNeedingCancelCause()`
 * names (#22606, #22653), keyed by attestation id — and NO request at all when
 * it names none, which is every run except a cancelled single leg beside an
 * attested sibling or a cancelled matrix that partially attested.
 *
 * Documented reads, all under the gate job's own `GITHUB_TOKEN`:
 *   - `GET /repos/{owner}/{repo}/actions/runs/{run_id}/attempts/{attempt}/jobs`
 *     ("Actions" repository permission, read), ONCE per run however many
 *     shards are asked — THIS attempt's jobs, matched by each shard's display
 *     name, because `needs.<leg>.result` is this attempt's;
 *   - `GET {check_run_url}/annotations` ("Checks" repository permission,
 *     read), once per asked shard.
 *
 * Every failure is an `unreadable` cause naming why, which `judge()` turns red:
 * an unanswerable question never buys #3668's pass on this path.
 *
 * @param {{
 *   legs: { job: string, total: number, result: string }[],
 *   present: Map<string, unknown>,
 *   runId: string, runAttempt: string, repository?: string, apiUrl?: string,
 *   token?: string, fetchJson: (url: string) => Promise<{ ok: boolean, status: number, body?: unknown, error?: string }>,
 *   workflowText: string,
 * }} input
 * @returns {Promise<Map<string, { kind: 'timeout' | 'superseded' | 'other' | 'unreadable', detail: string }>>}
 */
export async function readCancelCauses({ legs, present, runId, runAttempt, repository, apiUrl, token, fetchJson, workflowText }) {
  const causes = new Map();
  const wanted = shardsNeedingCancelCause(legs, present);
  if (wanted.length === 0) return causes;
  const unreadable = (detail) => ({ kind: 'unreadable', detail });
  const attempt = parseAttempt(runAttempt);
  const precondition = !token
    ? "no GITHUB_TOKEN in the verify step's environment — the gate job needs `permissions:` actions: read + checks: read, and the token passed to this step"
    : !/^[^/\s]+\/[^/\s]+$/.test(String(repository ?? ''))
      ? `GITHUB_REPOSITORY is unreadable (${JSON.stringify(repository ?? '')})`
      : !/^\d+$/.test(String(runId ?? ''))
        ? `GITHUB_RUN_ID is unreadable (${JSON.stringify(runId ?? '')})`
        : attempt === undefined
          ? `GITHUB_RUN_ATTEMPT is unreadable (${JSON.stringify(runAttempt ?? '')})`
          : undefined;
  if (precondition) {
    for (const { id } of wanted) causes.set(id, unreadable(precondition));
    return causes;
  }

  const base = String(apiUrl || 'https://api.github.com').replace(/\/+$/, '');
  const jobsUrl = (page) => `${base}/repos/${repository}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100&page=${page}`;
  const jobs = [];
  let listError;
  for (let page = 1; ; page += 1) {
    const res = await fetchJson(jobsUrl(page));
    if (!res.ok) {
      listError = `GET ${jobsUrl(page)} answered ${res.status || 'nothing'}: ${res.error}`;
      break;
    }
    const batch = Array.isArray(res.body?.jobs) ? res.body.jobs : undefined;
    if (!batch) {
      listError = `GET ${jobsUrl(page)} answered without a jobs array`;
      break;
    }
    jobs.push(...batch);
    const total = Number(res.body?.total_count);
    if (batch.length < 100 || (Number.isInteger(total) && jobs.length >= total)) break;
    if (page === 10) {
      listError = `this attempt lists more than ${jobs.length} jobs — refusing to judge from a partial list`;
      break;
    }
  }

  for (const { id, job, shard, total } of wanted) {
    if (listError) {
      causes.set(id, unreadable(listError));
      continue;
    }
    const name = total > 1 ? workflowJobDisplayName(workflowText, job, shard) : workflowJobDisplayName(workflowText, job);
    if (name === undefined) {
      causes.set(
        id,
        unreadable(`job '${job}'${total > 1 ? ` (shard ${shard}/${total})` : ''} has no readable display name in the workflow file, so its check run cannot be found`),
      );
      continue;
    }
    const matches = jobs.filter((record) => record?.name === name);
    if (matches.length !== 1) {
      causes.set(id, unreadable(`this attempt's jobs list holds ${matches.length} job(s) named '${name}', not exactly one`));
      continue;
    }
    const [record] = matches;
    if (record.conclusion !== 'cancelled') {
      causes.set(id, unreadable(`this attempt's jobs list reads '${name}' (job ${record.id}) as ${JSON.stringify(record.conclusion)}, not cancelled`));
      continue;
    }
    const checkRun = typeof record.check_run_url === 'string' && record.check_run_url ? record.check_run_url : `${base}/repos/${repository}/check-runs/${record.id}`;
    const annotationsUrl = `${checkRun}/annotations?per_page=100`;
    const res = await fetchJson(annotationsUrl);
    if (!res.ok || !Array.isArray(res.body)) {
      causes.set(id, unreadable(`GET ${annotationsUrl} answered ${res.ok ? 'without an array' : `${res.status || 'nothing'}: ${res.error}`}`));
      continue;
    }
    const cause = classifyCancelAnnotations(res.body);
    causes.set(id, { kind: cause.kind, detail: `${cause.detail} — check run ${record.id}` });
  }
  return causes;
}

// ── Modes ───────────────────────────────────────────────────────────────────

function argValue(flag, fallback) {
  const i = process.argv.indexOf(flag);
  if (i === -1 || i + 1 >= process.argv.length) return fallback;
  return process.argv[i + 1];
}

function argValues(flag) {
  const out = [];
  for (let i = 0; i < process.argv.length; i += 1) if (process.argv[i] === flag && i + 1 < process.argv.length) out.push(process.argv[i + 1]);
  return out;
}

/** A shard publishes its credential. */
function emit() {
  const job = argValue('--job');
  const shard = Number(argValue('--shard'));
  const total = Number(argValue('--total'));
  const out = argValue('--out');
  if (!job || !Number.isInteger(shard) || !Number.isInteger(total) || !out) {
    console.error(`::error::${SCRIPT_BASENAME} --emit needs --job <id> --shard <n> --total <n> --out <dir>`);
    process.exit(1);
  }
  const id = attestationId(job, shard, total);
  const payload = {
    attestation: id,
    job,
    shard,
    total,
    run_id: process.env.GITHUB_RUN_ID ?? '',
    run_attempt: process.env.GITHUB_RUN_ATTEMPT ?? '',
    sha: process.env.GITHUB_SHA ?? '',
    workflow_job: process.env.GITHUB_JOB ?? '',
    attested_at: new Date().toISOString(),
  };
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `${id}.json`), `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`Attested: ${id} ran to completion with every step green (run ${payload.run_id}, attempt ${payload.run_attempt}).`);
}

/** A gate counts the credentials. */
async function verify() {
  const gate = argValue('--gate', 'gate');
  const dir = argValue('--dir');
  if (!dir) {
    console.error(`::error::${SCRIPT_BASENAME} --verify needs --dir <attestation dir>`);
    process.exit(1);
  }
  const legs = argValues('--leg').map((token) => {
    const at = token.indexOf(':');
    const [job, total] = (at === -1 ? token : token.slice(0, at)).split('/');
    return { job, total: Number(total), result: at === -1 ? '' : token.slice(at + 1).trim() };
  });
  // #26084: `--planned <job>=<roster>` narrows a leg's roster to the shards its
  // matrix created; `--plan-result` is the planning job's result.
  const planProblems = [];
  const planResult = argValue('--plan-result', '');
  for (const token of argValues('--planned')) {
    const at = token.indexOf('=');
    const job = at === -1 ? token : token.slice(0, at);
    const leg = legs.find((l) => l.job === job);
    if (!leg) {
      planProblems.push(`--planned names '${job}', which no --leg declares`);
      continue;
    }
    const parsed = parsePlannedRoster(at === -1 ? '' : token.slice(at + 1), leg.total);
    if ('error' in parsed) {
      planProblems.push(`leg ${job}: ${parsed.error} — refusing to count against a roster it cannot read (#26084)`);
      continue;
    }
    leg.shards = parsed.shards;
    leg.planResult = planResult;
  }
  const { present, problems: readProblems } = readAttestations(dir);
  const problems = [...readProblems, ...planProblems];
  const runId = process.env.GITHUB_RUN_ID ?? '';
  // Read from the environment for the same reason the run id is (#11998):
  // `GITHUB_RUN_ATTEMPT` is a default variable in every job, `--emit` already
  // stamps the credential from it, and taking both ends of the comparison
  // from the same source means no ci.yml step has to remember to pass it.
  const runAttempt = process.env.GITHUB_RUN_ATTEMPT ?? '';
  // #22606 / #22653: the API is asked ONLY when a cancelled single leg sits
  // beside an attested sibling, or a cancelled matrix partially attested;
  // every other run makes no request and needs no token.
  let cancelCauses = new Map();
  if (shardsNeedingCancelCause(legs, present).length > 0) {
    let workflowText = '';
    try {
      workflowText = readFileSync(join(scriptRepoRoot(), '.github', 'workflows', 'ci.yml'), 'utf8');
    } catch {
      // No display name can be read, so every asked leg comes back unreadable — red, never a pass.
    }
    const token = process.env.GITHUB_TOKEN ?? '';
    cancelCauses = await readCancelCauses({
      legs,
      present,
      runId,
      runAttempt,
      repository: process.env.GITHUB_REPOSITORY,
      apiUrl: process.env.GITHUB_API_URL,
      token,
      fetchJson: githubFetchJson(token),
      workflowText,
    });
  }
  // #43281: 'true' or 'false' and nothing else. An expression that did not
  // interpolate must not read as "not owed", the arm that passes a cancelled run.
  const owed = argValue('--tests-owed', 'false');
  if (owed !== 'true' && owed !== 'false') problems.push(`--tests-owed must be 'true' or 'false', got ${JSON.stringify(owed)} (#43281)`);
  const verdict = judge({
    gate,
    legs,
    testsOwed: owed !== 'false',
    filterResult: argValue('--filter-result', ''),
    present,
    runId,
    runAttempt,
    downloadOutcome: argValue('--download-outcome', ''),
    cancelCauses,
  });
  for (const line of verdict.log) console.log(line);
  const errors = [...problems.map((p) => `${gate}: ${p}`), ...verdict.errors];
  if (errors.length > 0) {
    for (const error of errors) console.log(`::error::${error}`);
    process.exit(1);
  }
}

/** The static drift guard. */
async function main() {
  const { problems, gates, legs, attesters } = await scanWorkflow(scriptRepoRoot());
  if (problems.length > 0) {
    console.error(`✗ check-shard-attestation — ${problems.length} problem(s) in .github/workflows/ci.yml\n`);
    for (const problem of problems) console.error(`  • ${problem}`);
    process.exit(1);
  }
  console.log(`✓ check-shard-attestation: ${gates} aggregate gate(s) count ${legs} declared leg(s) across ${attesters} attesting job(s).`);
}

// ── Self-test ───────────────────────────────────────────────────────────────

/**
 * The dominance experiment, in the shape #3668 set for `cancelled` — run as
 * fixtures because a dev cannot fabricate a real runner-starved CI run.
 */

// Returned by `selfTest()` only after its verdict is printed. The dispatch
// refuses anything else: a `return` that leaves the function above that line
// prints nothing and still exits 0 — a self-test that never finished, reported
// as one that passed (#13798).
const SELF_TEST_VERDICT = 'check-shard-attestation self-test reached its verdict';

// ── The self-test's own battery roster and floor (#13489) ──────────────────
//
// `failures.length === 0` used to be this self-test's ONLY success condition, so
// "every case held" and "the cases never ran" printed the same line. Closed the
// way PR #13487 validated on check-doc-authoring: what is pinned is the
// registered NAMES, not a number. Every section opens with `battery('<name>')`,
// every assertion is attributed to the battery most recently opened, and the
// floor requires the OPENED set to equal the DECLARED set with each battery at
// or above its own count.
//
// ⛔ A pinned TOTAL is not the repair: a battery dropping from 9 cases to 3
// keeps a total "right" the moment a sibling grows.
//
// The counts are a FLOOR, not an equality — adding cases is ordinary work and
// must not red. A battery BELOW its floor means cases stopped running; the
// remedy is to find what stopped registering.
const SELF_TEST_BATTERIES = Object.freeze({
  '(i) all N positives ⇒ green': 1,
  '(ii) N-1 positives, one never scheduled ⇒ red': 7,
  '(iii) N-1 positives + one explicit failure ⇒ red': 4,
  '(iv) filter-skipped family ⇒ green with expected-N adjusted to 0': 1,
  'the #4928 guard itself must not regress': 8,
  '#3668 lifecycle: a superseded matrix (cancelled, zero attestations) passes without counting': 3,
  '#16157 partial cancellation: attested shards make the roster REQUIRED': 14,
  'dogfood-gate: a matrix leg and a single leg under one context': 5,
  "#22606 single-leg cancel cause: the platform's recorded cause decides": 29,
  '#22606 the cause read, offline: two documented GETs, and every failure is unreadable': 32,
  "#22653 partial cancel cause: every unattested shard's recorded cause decides": 32,
  '#22653 the cause read, offline: one jobs list, then one annotations read per unattested shard': 22,
  'foreign / stale credentials': 3,
  '#11998: attempt scoping, in both directions': 26,
  'missing input is a failure, never a pass (#4690)': 2,
  'the classifier: adjacency, not co-occurrence (#6589)': 14,
  '…and the PROGRAM word must be unquoted (#10889)': 12,
  'readAttestations over a real directory': 4,
  'the static drift guard, over fixture workflows': 17,
  '#22606 the static guard pins the cause read where the verdict needs it': 13,
  '#22653 the static guard pins the cause read on every matrix leg, test-gate included': 19,
  '#6589: a shard job is not a gate because a step says `--verify`': 23,
  '#26084 a planned roster: only the shards the plan started are counted': 16,
  '#26084 the static guard holds the planned matrix and the gate to one expression': 10,
  '#31519 a borrowed push: the gate skip and the seed-only credential guard': 8,
  '#31517 merge-queue fail-fast: one shard red, the rest cancelled by the strategy': 8,
  '#45972 the live-database leg: only a skip by paths, or a recorded supersession, passes without its credential': 10,
  '#43281 a pull request that owes its tests: no cancelled or unexplained skip passes': 14,
  '#43502 a merge queue build: one package’s shards, counted, and an empty plan is green': 7,
  '#43281 the static guard holds a draft-held gate to its if:, its name and the owed flag': 17,
  'the static guard holds the emit --total to the matrix size': 14,
});

// DELETING an entry silences that battery's floor exactly as effectively as
// zeroing it, so the roster's own size is pinned too.
const SELF_TEST_BATTERY_FLOOR = 31;

// The key an assertion is filed under when no battery is open. It is not a
// declared battery, so it reds by the same set difference rather than silently
// inflating whichever battery happened to run last.
const UNATTRIBUTED_BATTERY = '(no battery open)';

async function selfTest() {
  // The battery ledger this self-test's floor is evaluated against (#13489).
  // `battery()` opens a battery; every assertion below is attributed to the one
  // most recently opened, so a section that stops running stops registering and
  // names ITSELF at the floor rather than going quiet.
  const seen = new Map();
  let openBattery = null;
  const battery = (name) => {
    openBattery = name;
  };
  const registerCase = () => {
    const b = openBattery ?? UNATTRIBUTED_BATTERY;
    seen.set(b, (seen.get(b) ?? 0) + 1);
  };
  const failures = [];
  let checked = 0;
  const assert = (condition, description) => {
    registerCase();
    checked += 1;
    if (!condition) failures.push(description);
  };

  const attest = (job, shard, total, runId = '99', runAttempt = '1') =>
    [attestationId(job, shard, total), { attestation: attestationId(job, shard, total), job, shard, total, run_id: runId, run_attempt: runAttempt }];

  const testGate = (results, ids, filterResult = 'success') =>
    judge({
      gate: 'Test Core',
      legs: [{ job: 'test', total: 3, result: results }],
      filterResult,
      present: new Map(ids),
      runId: '99',
    });

  // ── (i) all N positives ⇒ green ───────────────────────────────────────────
  battery('(i) all N positives ⇒ green');
  assert(testGate('success', [attest('test', 1, 3), attest('test', 2, 3), attest('test', 3, 3)]).ok, 'all 3 declared shards attested ⇒ green');

  // ── (ii) N-1 positives, one never scheduled ⇒ red ─────────────────────────
  // COUNTER-EXAMPLE PIN 1 — "abandoned is not moot" (#6082 comment 5208599210,
  // run 31120902911). A discarded shard has runner_id 0 and no `steps`: it
  // executed zero tests while the queue was still consuming this run's
  // verdicts. Whitelisting the word (option A) would have published `Test
  // Core: success` over that. Counting cannot: the credential is absent.
  battery('(ii) N-1 positives, one never scheduled ⇒ red');
  const abandonedNotMoot = testGate('abandoned', [attest('test', 1, 3), attest('test', 2, 3)]);
  assert(!abandonedNotMoot.ok, 'abandoned-not-moot: 2 of 3 attested + aggregate `abandoned` ⇒ red');
  assert(
    abandonedNotMoot.errors.some((e) => e.includes('test-3-of-3') && e.includes('#6082')),
    'abandoned-not-moot: the error names the shard that published nothing',
  );
  // The same shape must stay red no matter what word the runner leaks, which is
  // the whole reason the verdict no longer consults a word list.
  for (const leaked of ['abandoned', 'success', 'neutral', 'stale', '']) {
    assert(!testGate(leaked, [attest('test', 1, 3), attest('test', 2, 3)]).ok, `a missing credential is red even when the aggregate reads '${leaked || '(empty)'}'`);
  }

  // ── (iii) N-1 positives + one explicit failure ⇒ red ──────────────────────
  battery('(iii) N-1 positives + one explicit failure ⇒ red');
  assert(!testGate('failure', [attest('test', 1, 3), attest('test', 2, 3)]).ok, 'a genuinely failing shard ⇒ red');
  // COUNTER-EXAMPLE PIN 2 — "a real failure swallowed by a sibling's lifecycle
  // value" (#6082 comment 5208599210, run 31114735713: shard `Test Core (3/3)`
  // at job-level conclusion=failure while the aggregate gate read `abandoned`).
  // Under whitelisting-by-word, adding `abandoned` would have turned this run's
  // only required red green with a real failure in it. Here the failing shard
  // and the discarded shard are both simply absent from the count.
  const swallowedFailure = testGate('abandoned', [attest('test', 1, 3)]);
  assert(!swallowedFailure.ok, 'real-failure-swallowed: aggregate `abandoned` over a failed + a discarded shard ⇒ red');
  assert(
    swallowedFailure.errors.some((e) => e.includes('test-2-of-3') && e.includes('test-3-of-3')),
    'real-failure-swallowed: BOTH unattested shards are named, so the failure cannot hide behind the lifecycle value',
  );
  // A declared negative is a veto even on a full roster — a leg can attest and
  // then be failed by a post step.
  assert(!testGate('failure', [attest('test', 1, 3), attest('test', 2, 3), attest('test', 3, 3)]).ok, 'a full roster never overrides a declared `failure`');

  // ── (iv) filter-skipped family ⇒ green with expected-N adjusted to 0 ──────
  battery('(iv) filter-skipped family ⇒ green with expected-N adjusted to 0');
  assert(testGate('skipped', []).ok, '#4928: skipped legs + filter success ⇒ green, expected-N adjusts to 0');
  // ── the #4928 guard itself must not regress ───────────────────────────────
  battery('the #4928 guard itself must not regress');
  for (const bad of ['failure', 'skipped', '']) {
    const guarded = testGate('skipped', [], bad);
    assert(!guarded.ok, `#4928 guard: skipped legs while filter result is '${bad || '(empty)'}' ⇒ red`);
    assert(guarded.errors.some((e) => e.includes('#4928')), `#4928 guard names its issue for filter result '${bad || '(empty)'}'`);
  }
  assert(testGate('skipped', [], 'cancelled').ok, '#3668: a cancelled filter still lets a skipped leg pass');
  assert(!testGate('skipped', [attest('test', 1, 3)]).ok, 'a credential from a leg that was reported skipped is a contradiction ⇒ red');

  // ── #3668 lifecycle: a superseded matrix passes without counting ──────────
  // The shape #3668 measured: cancel-in-progress killed the whole matrix on a
  // superseded SHA, no shard ran, none attested. That — and only that — is the
  // cancellation the gate passes without counting.
  battery('#3668 lifecycle: a superseded matrix (cancelled, zero attestations) passes without counting');
  const superseded = testGate('cancelled', []);
  assert(superseded.ok, '#3668: a cancelled matrix passes with zero credentials (superseded SHA)');
  assert(
    superseded.log.some((l) => l.includes('#3668') && l.includes('expected attestations: 0')),
    '#3668: the zero-attestation pass still says so in its own log line, verbatim',
  );
  assert(
    superseded.log.some((l) => l.includes('no shard was expected to run, and none claimed to')),
    '#3668: with nothing attested the verdict line may honestly say none claimed to',
  );

  // ── #16157 partial cancellation: attested shards make the roster REQUIRED ─
  // THE MEASURED SEQUENCE (run 34007386254, PR #16131): `Test Core (2/6)` was
  // cancelled at 35m01s by its job timeout with `Run this shard's tests` still
  // `in_progress`; shards 1, 3, 4, 5 and 6 attested; the aggregate read
  // `cancelled`; and the required `Test Core` context went green two seconds
  // later printing `expected attestations: 0` — while the step above it had
  // just downloaded five credentials. A killed shard produces no verdict, so
  // #3668's "failure dominates" argument has nothing to dominate with. The
  // ruling on #16157 (option A) overturns the pin that used to sit here
  // ("a leg that attested before the cancellation is allowed, not required"):
  // once ANY shard of a cancelled leg attested, the roster is REQUIRED.
  //
  // Every case in this battery passes NO `cancelCauses`, so each unattested
  // shard of a partially attested matrix reads as an UNREADABLE cause — the
  // side the ruling on #22653 fails to — and what remains is #16157's reading,
  // unchanged: red, naming every missing shard. The recorded-cause verdict on
  // the same path is its own battery below.
  battery('#16157 partial cancellation: attested shards make the roster REQUIRED');
  const partialCancel = testGate('cancelled', [attest('test', 1, 3)]);
  assert(!partialCancel.ok, '#16157: a cancelled leg with 1 of 3 attested ⇒ red (the overturned #3668 pin, inverted)');
  assert(
    partialCancel.errors.some((e) => e.includes('test-2-of-3') && e.includes('test-3-of-3') && e.includes('#16157')),
    '#16157: the error names EVERY missing shard and its issue',
  );
  assert(
    partialCancel.errors.some((e) => e.includes('test-1-of-3') && e.includes('sibling')),
    '#16157: the error also names the sibling(s) that did attest — the reason the roster is knowable',
  );
  assert(
    partialCancel.log.some((l) => l.includes('cancelled AFTER 1 of 3') && l.includes('REQUIRED')),
    '#16157: the log states that the leg fell through to the count and why',
  );
  assert(
    !partialCancel.log.some((l) => l.includes('expected attestations: 0')),
    '#16157: a partially attested leg never prints the zero-expectation line that made the transcript contradict itself',
  );
  // The measured shape itself, on the real 6-shard roster.
  const sixShard = (result, ids, runAttempt = '1') =>
    judge({ gate: 'Test Core', legs: [{ job: 'test', total: 6, result }], filterResult: 'success', present: new Map(ids), runId: '99', runAttempt });
  const fiveOfSix = [1, 3, 4, 5, 6].map((n) => attest('test', n, 6));
  const measuredCancel = sixShard('cancelled', fiveOfSix);
  assert(!measuredCancel.ok, '#16157 measured sequence: shard 2/6 killed mid-run, five siblings attested ⇒ red');
  assert(
    measuredCancel.errors.some((e) => e.includes('1 of 6 declared shard(s)') && e.includes('(test-2-of-6) while 5 sibling(s) did')),
    '#16157 measured sequence: exactly the killed shard is named as missing, none of the five that attested',
  );
  // Both directions of the split: zero attested keeps #3668's pass; a full
  // roster under a late cancellation (a post-step cancelled after every shard
  // attested) is a pass because every shard is accounted for, not because the
  // word `cancelled` waived the count.
  assert(sixShard('cancelled', []).ok, '#16157 boundary: cancelled with ZERO attestations is still the #3668 pass');
  const lateCancel = sixShard('cancelled', [1, 2, 3, 4, 5, 6].map((n) => attest('test', n, 6)));
  assert(lateCancel.ok, '#16157: cancelled with 6 of 6 attested ⇒ green — every shard is accounted for');
  assert(
    lateCancel.log.some((l) => l.includes('all 6 declared shard(s) published a positive attestation')),
    '#16157: that green is a COUNTED verdict (6/6), never "none claimed to"',
  );
  // Orthogonal to the dominance experiment: a real failure is still a declared
  // negative, and it still dominates a cancelled sibling in the aggregate, so
  // the `failure` path is untouched by the split.
  const dominated = testGate('failure', [attest('test', 1, 3), attest('test', 2, 3)]);
  assert(!dominated.ok && dominated.errors.some((e) => e.includes('declared negative')), '#3668 dominance: a real failure over a cancelled sibling still reads `failure` and is red on its own veto');
  // #11998 interplay: attempt scoping is unchanged. Credentials a declared leg
  // accounts for are counted whichever attempt of this run published them.
  const carriedFull = sixShard('cancelled', [1, 2, 3, 4, 5, 6].map((n) => attest('test', n, 6, '99', '1')), '2');
  assert(carriedFull.ok, '#16157 × #11998: attempt 2 cancelled, all six attempt-1 credentials carried over ⇒ green');
  const carriedShort = sixShard('cancelled', [1, 2, 3, 4, 5].map((n) => attest('test', n, 6, '99', '1')), '2');
  assert(!carriedShort.ok && carriedShort.errors.some((e) => e.includes('(test-6-of-6)')), '#16157 × #11998: attempt 2 cancelled with five carried-over credentials ⇒ red naming the sixth');
  // The final verdict line never contradicts the download step above it.
  assert(
    !measuredCancel.log.some((l) => l.includes('none claimed to')) && !measuredCancel.log.some((l) => l.includes('satisfied')),
    '#16157: a red partial cancellation prints no satisfied line at all',
  );

  // ── dogfood-gate: a matrix leg and a single leg under one context ─────────
  battery('dogfood-gate: a matrix leg and a single leg under one context');
  const dogfood = (dogfoodResult, verifyResult, ids) =>
    judge({
      gate: 'Dogfood Regression Gate',
      legs: [
        { job: 'dogfood', total: 3, result: dogfoodResult },
        { job: 'dogfood-verify', total: 1, result: verifyResult },
      ],
      filterResult: 'success',
      present: new Map(ids),
      runId: '99',
    });
  const fullDogfood = [attest('dogfood', 1, 3), attest('dogfood', 2, 3), attest('dogfood', 3, 3), attest('dogfood-verify', 1, 1)];
  assert(dogfood('success', 'success', fullDogfood).ok, 'dogfood: 3 shards + the CLI leg all attested ⇒ green');
  assert(!dogfood('success', 'abandoned', fullDogfood.slice(0, 3)).ok, 'dogfood: the single CLI leg is counted too — its absence is red');
  assert(dogfood('skipped', 'skipped', []).ok, 'dogfood: both legs skipped by the filter ⇒ green (#4928)');
  assert(dogfood('success', 'skipped', fullDogfood.slice(0, 3)).ok, 'dogfood: each leg is judged on its own roster — a full matrix + a filter-skipped CLI leg ⇒ green');
  assert(!dogfood('success', 'skipped', fullDogfood).ok, 'dogfood: a credential from the leg reported skipped contradicts the skip ⇒ red');

  // ── #22606: a cancelled single leg is judged by its recorded cause ────────
  // The fixtures are the measured runs: 38021470264 (dogfood 3/3 attested,
  // `Dogfood Verify CLI` killed at its 20-minute timeout) and 37984828810 (the
  // same results and the same credentials, but superseded by a newer push).
  // The count cannot tell them apart; only the cause can.
  battery("#22606 single-leg cancel cause: the platform's recorded cause decides");
  const dogfoodLegs = (dogfoodResult, verifyResult) => [
    { job: 'dogfood', total: 3, result: dogfoodResult },
    { job: 'dogfood-verify', total: 1, result: verifyResult },
  ];
  const withCause = (dogfoodResult, verifyResult, ids, causes) =>
    judge({
      gate: 'Dogfood Regression Gate',
      legs: dogfoodLegs(dogfoodResult, verifyResult),
      filterResult: 'success',
      present: new Map(ids),
      runId: '99',
      cancelCauses: causes,
    });
  const matrix3 = fullDogfood.slice(0, 3);
  // Causes are keyed by attestation id (#22653): a single leg is a 1-shard roster.
  const VERIFY_ID = attestationId('dogfood-verify', 1, 1);
  const TIMEOUT_CAUSE = { kind: 'timeout', detail: 'The job has exceeded the maximum execution time of 20m0s — check run 114123251343' };
  const SUPERSEDED_CAUSE = {
    kind: 'superseded',
    detail: 'Canceling since a higher priority waiting request for ci-CI-push-refs/heads/main exists — check run 114005072147',
  };
  assert(
    JSON.stringify(shardsNeedingCancelCause(dogfoodLegs('success', 'cancelled'), new Map(matrix3)).map(({ id }) => id)) === `["${VERIFY_ID}"]`,
    '#22606: the measured shape asks exactly one question — the cause of dogfood-verify',
  );
  assert(shardsNeedingCancelCause(dogfoodLegs('cancelled', 'cancelled'), new Map()).length === 0, '#22606: every leg cancelled with zero credentials asks nothing — #3668 decides without the API');
  assert(
    shardsNeedingCancelCause(dogfoodLegs('cancelled', 'success'), new Map([fullDogfood[3]])).length === 0,
    "#22606: a zero-attestation MATRIX leg beside an attested single leg asks nothing — not this path (run 38038213421's shape)",
  );
  assert(shardsNeedingCancelCause(dogfoodLegs('success', 'cancelled'), new Map(fullDogfood)).length === 0, '#22606: a cancelled single leg that DID attest asks nothing — the count decides');
  assert(shardsNeedingCancelCause([{ job: 'dogfood-verify', total: 1, result: 'cancelled' }], new Map()).length === 0, '#22606: a single leg with no sibling leg asks nothing');
  assert(shardsNeedingCancelCause(dogfoodLegs('success', 'abandoned'), new Map(matrix3)).length === 0, '#22606: only `cancelled` asks — every other value is decided by the count');

  const killedRun = withCause('success', 'cancelled', matrix3, new Map([[VERIFY_ID, TIMEOUT_CAUSE]]));
  assert(!killedRun.ok, '#22606 run 38021470264: dogfood-verify killed by its own timeout beside 3/3 attested ⇒ red');
  assert(
    killedRun.errors.some((e) => e.includes('leg dogfood-verify') && e.includes('own job timeout') && e.includes('exceeded the maximum execution time') && e.includes('#22606')),
    '#22606: the red names dogfood-verify and quotes the recorded timeout',
  );
  assert(killedRun.log.some((l) => l.includes('- dogfood-verify-1-of-1  MISSING')), "#22606: the killed leg's roster is REQUIRED — its credential is listed missing");
  assert(!killedRun.log.some((l) => l.includes('expected attestations: 0')), '#22606: a killed leg never prints the #3668 zero-expectation line');
  assert(!killedRun.log.some((l) => l.includes('satisfied')), '#22606: a red killed-leg verdict prints no satisfied line at all');

  const supersededRun = withCause('success', 'cancelled', matrix3, new Map([[VERIFY_ID, SUPERSEDED_CAUSE]]));
  assert(supersededRun.ok, '#22606 run 37984828810: the same inputs, but a recorded supersession ⇒ green (#3668)');
  assert(
    supersededRun.log.some((l) => l.includes('superseded') && l.includes('higher priority waiting request') && l.includes('#3668')),
    '#22606: the superseded pass says why, quoting the recorded cause',
  );

  const noCause = withCause('success', 'cancelled', matrix3, new Map());
  assert(!noCause.ok, '#22606: no cause read at all ⇒ red — an unanswered question never buys the pass');
  assert(noCause.errors.some((e) => e.includes('leg dogfood-verify') && e.includes('unreadable')), '#22606: the fail-closed red names the leg and says the cause is unreadable');
  assert(!withCause('success', 'cancelled', matrix3, undefined).ok, '#22606: a caller that passes no cancelCauses at all gets red, not the old pass');
  const refused = withCause('success', 'cancelled', matrix3, new Map([[VERIFY_ID, { kind: 'unreadable', detail: 'GET …/attempts/1/jobs answered 403: Resource not accessible by integration' }]]));
  assert(!refused.ok && refused.errors.some((e) => e.includes('403')), '#22606: an API refusal is red and quotes the status');

  const manualCause = classifyCancelAnnotations([
    { annotation_level: 'failure', message: 'The run was canceled by @someone.' },
    { annotation_level: 'failure', message: 'The operation was canceled.' },
  ]);
  assert(manualCause.kind === 'other', '#22606: a manual cancel is neither a timeout nor a supersession');
  const manualRun = withCause('success', 'cancelled', matrix3, new Map([[VERIFY_ID, manualCause]]));
  assert(
    !manualRun.ok && manualRun.errors.some((e) => e.includes('not a recorded supersession') && e.includes('canceled by @someone')),
    '#22606: a manual cancel beside an attested sibling ⇒ red, quoting what was recorded',
  );

  assert(withCause('cancelled', 'cancelled', [], new Map()).ok, '#22606 control: every leg cancelled with zero attestations ⇒ green, #3668 unchanged');
  assert(withCause('cancelled', 'success', [fullDogfood[3]], new Map()).ok, '#22606 control: a zero-attestation matrix leg beside the attested single leg keeps its #3668 pass — not this path');
  const partialMatrix = withCause('cancelled', 'success', [fullDogfood[0], fullDogfood[3]], new Map());
  assert(
    !partialMatrix.ok && partialMatrix.errors.some((e) => e.includes('#16157')),
    "#22653: a partially attested matrix with NO cause read stays red — #16157's reading is the side an unanswered question fails to",
  );
  assert(
    withCause('cancelled', 'success', [fullDogfood[0], fullDogfood[3]], new Map([['dogfood', SUPERSEDED_CAUSE]])).errors.some((e) => e.includes('#16157')),
    '#22653: a cause keyed by the matrix LEG answers no shard — each unattested shard is asked under its own attestation id',
  );

  const annotation = (message, level = 'failure') => ({ annotation_level: level, message });
  const UBUNTU_NOTICE = annotation('"The ubuntu-latest label will migrate to Ubuntu 26 beginning October 19, 2026."', 'notice');
  assert(
    classifyCancelAnnotations([annotation('The job has exceeded the maximum execution time of 20m0s'), annotation('The operation was canceled.'), UBUNTU_NOTICE]).kind === 'timeout',
    "#22606: job 114123251343's measured annotations read as a timeout",
  );
  assert(
    classifyCancelAnnotations([annotation('Canceling since a higher priority waiting request for ci-CI-pull_request-22645 exists'), annotation('The operation was canceled.'), UBUNTU_NOTICE]).kind === 'superseded',
    "#22606: job 114173074639's measured annotations read as a supersession",
  );
  assert(
    classifyCancelAnnotations([annotation('Canceling since a higher priority waiting request for ci-CI-push-refs/heads/main exists'), annotation('The job has exceeded the maximum execution time of 20m0s')]).kind === 'timeout',
    '#22606: two contradictory records resolve to the red side',
  );
  assert(classifyCancelAnnotations([annotation('The operation was canceled.')]).kind === 'other', '#22606: the bare cancel line every cancelled job carries is not a cause');
  assert(classifyCancelAnnotations([]).kind === 'other' && classifyCancelAnnotations(undefined).kind === 'other', '#22606: no annotations, or no array, is other — never a supersession');
  assert(classifyCancelAnnotations([UBUNTU_NOTICE]).detail.includes('ubuntu-latest'), '#22606: with no failure-level message the detail still says what was there');

  // ── #22606: the cause read itself, offline ─────────────────────────────────
  battery('#22606 the cause read, offline: two documented GETs, and every failure is unreadable');
  const API = 'https://api.test';
  const VERIFY_JOB = { id: 114123251343, name: 'Dogfood Verify CLI', conclusion: 'cancelled', check_run_url: `${API}/repos/o/r/check-runs/114123251343` };
  const jobsBody = (verify = VERIFY_JOB, extra = []) => ({
    total_count: 2 + extra.length,
    jobs: [{ id: 1, name: 'filter', conclusion: 'success', check_run_url: `${API}/repos/o/r/check-runs/1` }, verify, ...extra],
  });
  const fakeApi = (routes) => {
    const calls = [];
    const fetchJson = async (url) => {
      calls.push(url);
      for (const [pattern, answer] of routes) if (pattern.test(url)) return typeof answer === 'function' ? answer(url) : answer;
      return { ok: false, status: 404, error: 'Not Found' };
    };
    return { calls, fetchJson };
  };
  const ok = (body) => ({ ok: true, status: 200, body });
  const ATTEMPT_JOBS = /\/repos\/o\/r\/actions\/runs\/38021470264\/attempts\/1\/jobs\?per_page=100&page=1$/;
  const ANNOTATIONS = /\/repos\/o\/r\/check-runs\/114123251343\/annotations\?per_page=100$/;
  const WORKFLOW_TEXT =
    'on: push\njobs:\n  dogfood:\n    name: Dogfood Regression Gate (${{ matrix.shard }}/3)\n    runs-on: ubuntu-latest\n\n' +
    '  # the CLI pass\n  dogfood-verify:\n    name: Dogfood Verify CLI\n    runs-on: ubuntu-latest\n';
  const ask = (fetchJson, over = {}) =>
    readCancelCauses({
      legs: dogfoodLegs('success', 'cancelled'),
      present: new Map(matrix3),
      runId: '38021470264',
      runAttempt: '1',
      repository: 'o/r',
      apiUrl: API,
      token: 'not-a-real-token',
      fetchJson,
      workflowText: WORKFLOW_TEXT,
      ...over,
    });

  const timeoutApi = fakeApi([
    [ATTEMPT_JOBS, ok(jobsBody())],
    [ANNOTATIONS, ok([annotation('The job has exceeded the maximum execution time of 20m0s'), annotation('The operation was canceled.')])],
  ]);
  const timeoutCauses = await ask(timeoutApi.fetchJson);
  assert(timeoutCauses.get(VERIFY_ID)?.kind === 'timeout', '#22606: the recorded timeout is read off the leg’s own check run');
  assert(timeoutCauses.get(VERIFY_ID)?.detail.includes('check run 114123251343'), '#22606: the cause names the check run it was read from');
  assert(
    timeoutApi.calls.length === 2 && ATTEMPT_JOBS.test(timeoutApi.calls[0]) && ANNOTATIONS.test(timeoutApi.calls[1]),
    "#22606: exactly the two documented GETs — THIS attempt's jobs, then that job's annotations",
  );
  assert(
    !judge({ gate: 'Dogfood Regression Gate', legs: dogfoodLegs('success', 'cancelled'), filterResult: 'success', present: new Map(matrix3), runId: '99', runAttempt: '1', cancelCauses: timeoutCauses }).ok,
    '#22606 end to end: read, then judged — the killed leg is red',
  );
  const supersededApi = fakeApi([[ATTEMPT_JOBS, ok(jobsBody())], [ANNOTATIONS, ok([annotation('Canceling since a higher priority waiting request for ci-CI-push-refs/heads/main exists')])]]);
  const supersededCauses = await ask(supersededApi.fetchJson);
  assert(
    judge({ gate: 'Dogfood Regression Gate', legs: dogfoodLegs('success', 'cancelled'), filterResult: 'success', present: new Map(matrix3), runId: '99', runAttempt: '1', cancelCauses: supersededCauses }).ok,
    '#22606 end to end: read, then judged — the superseded leg passes',
  );

  const silentApi = fakeApi([]);
  const nothingAsked = await readCancelCauses({ legs: dogfoodLegs('success', 'success'), present: new Map(fullDogfood), runId: '1', runAttempt: '1', repository: 'o/r', token: '', fetchJson: silentApi.fetchJson, workflowText: '' });
  assert(nothingAsked.size === 0 && silentApi.calls.length === 0, '#22606: nothing to ask ⇒ no request at all, and no token needed');
  const unreadableWith = async (label, over, routes, needle) => {
    const api = fakeApi(routes);
    const cause = (await ask(api.fetchJson, over)).get(VERIFY_ID);
    assert(cause?.kind === 'unreadable' && cause.detail.includes(needle), `#22606 unreadable — ${label}: got ${JSON.stringify(cause)}`);
    return api;
  };
  const noTokenApi = await unreadableWith('no token in the step env', { token: '' }, [], 'GITHUB_TOKEN');
  assert(noTokenApi.calls.length === 0, '#22606: without a token no request is attempted');
  await unreadableWith('an unreadable attempt', { runAttempt: '' }, [], 'GITHUB_RUN_ATTEMPT');
  await unreadableWith('an unreadable run id', { runId: 'latest' }, [], 'GITHUB_RUN_ID');
  await unreadableWith('the jobs list refused', {}, [[ATTEMPT_JOBS, { ok: false, status: 403, error: 'Resource not accessible by integration' }]], '403');
  await unreadableWith('the jobs list with no jobs array', {}, [[ATTEMPT_JOBS, ok({ message: 'odd' })]], 'without a jobs array');
  await unreadableWith('the leg absent from this attempt', {}, [[ATTEMPT_JOBS, ok({ total_count: 1, jobs: [jobsBody().jobs[0]] })]], "0 job(s) named 'Dogfood Verify CLI'");
  await unreadableWith('the leg listed twice', {}, [[ATTEMPT_JOBS, ok(jobsBody(VERIFY_JOB, [{ ...VERIFY_JOB, id: 7 }]))]], '2 job(s)');
  await unreadableWith('the API reads the leg as not cancelled', {}, [[ATTEMPT_JOBS, ok(jobsBody({ ...VERIFY_JOB, conclusion: 'success' }))]], 'not cancelled');
  await unreadableWith('the annotations refused', {}, [[ATTEMPT_JOBS, ok(jobsBody())], [ANNOTATIONS, { ok: false, status: 403, error: 'Resource not accessible by integration' }]], 'annotations');
  await unreadableWith('no display name in the workflow text', { workflowText: 'jobs:\n  other:\n    name: x\n' }, [[ATTEMPT_JOBS, ok(jobsBody())]], 'no readable display name');
  const pages = fakeApi([
    [/attempts\/1\/jobs\?per_page=100&page=1$/, ok({ total_count: 101, jobs: Array.from({ length: 100 }, (_, i) => ({ id: 1000 + i, name: `job ${i}`, conclusion: 'success' })) })],
    [/attempts\/1\/jobs\?per_page=100&page=2$/, ok({ total_count: 101, jobs: [VERIFY_JOB] })],
    [ANNOTATIONS, ok([annotation('The job has exceeded the maximum execution time of 20m0s')])],
  ]);
  assert((await ask(pages.fetchJson)).get(VERIFY_ID)?.kind === 'timeout' && pages.calls.length === 3, '#22606: a second page of jobs is read before the leg is looked up');

  const fakeFetch = (answers) => {
    const seen = [];
    const impl = async (url, init) => {
      seen.push({ url, init });
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return { ok: next.status < 300, status: next.status, json: async () => next.body, text: async () => next.text ?? '' };
    };
    return { seen, impl };
  };
  const flaky = fakeFetch([{ status: 502, text: 'Bad Gateway' }, { status: 200, body: [1] }]);
  const flakyRes = await githubFetchJson('sekrit', { fetchImpl: flaky.impl, retryDelayMs: 0 })('https://api.test/x');
  assert(flakyRes.ok && flaky.seen.length === 2, '#22606: one 5xx is retried once');
  assert(flaky.seen[0].init.headers.Authorization === 'Bearer sekrit', '#22606: the token travels only in the Authorization header');
  const denied = fakeFetch([{ status: 403, text: '{"message":"Resource not accessible by integration"}' }]);
  const deniedRes = await githubFetchJson('sekrit', { fetchImpl: denied.impl, retryDelayMs: 0 })('https://api.test/x');
  assert(!deniedRes.ok && deniedRes.status === 403 && denied.seen.length === 1, '#22606: a 4xx is an answer, not retried');
  assert(!JSON.stringify(deniedRes).includes('sekrit'), '#22606: a failure never carries the token');
  const dropped = fakeFetch([new Error('socket hang up'), new Error('socket hang up')]);
  const droppedRes = await githubFetchJson('sekrit', { fetchImpl: dropped.impl, retryDelayMs: 0 })('https://api.test/x');
  assert(!droppedRes.ok && droppedRes.status === 0 && droppedRes.error.includes('socket hang up') && dropped.seen.length === 2, '#22606: a network failure twice is a failure, with its message');

  assert(workflowJobDisplayName(WORKFLOW_TEXT, 'dogfood-verify') === 'Dogfood Verify CLI', '#22606: a literal job name is read off the text, past a 2-space comment');
  assert(workflowJobDisplayName(WORKFLOW_TEXT, 'dogfood') === undefined, '#22606: an expression name cannot be resolved from text ⇒ undefined');
  assert(workflowJobDisplayName('jobs:\n  a:\n    runs-on: x\n  b:\n    name: B\n', 'a') === 'a', '#22606: a job with no name: is shown under its id — and the next job’s name is not borrowed');
  assert(workflowJobDisplayName("jobs:\n  a:\n    name: 'It''s A' # note\n", 'a') === "It's A", '#22606: single-quoted names unescape');
  assert(workflowJobDisplayName('jobs:\n  a:\n    name: "Q \\"A\\""\n', 'a') === 'Q "A"', '#22606: double-quoted names unescape');
  assert(workflowJobDisplayName('jobs:\n  a:\n    name: Plain A # trailing comment\n', 'a') === 'Plain A', '#22606: a trailing comment is not part of a plain name');
  assert(workflowJobDisplayName('jobs:\n  a:\n    name: >\n      folded\n', 'a') === undefined, '#22606: a block scalar is not read from text ⇒ undefined');
  assert(workflowJobDisplayName('jobs:\n  a:\n    steps:\n      - name: step A\n', 'a') === 'a', '#22606: a STEP name is never taken for the job name');
  assert(workflowJobDisplayName('jobs:\n  b:\n    name: B\n', 'a') === undefined, '#22606: no such job ⇒ undefined');

  // ── #22653: a partially attested matrix is judged per unattested shard ───
  // The fixtures are the measured runs. 38036705318 (PR #22644): `Test Core
  // (5/6)` attested, the other five cancelled, each annotated `Canceling since
  // a higher priority waiting request for ci-CI-pull_request-22644 exists` —
  // red under #16157's proxy, a false red on a dead SHA. 34007386254 attempt 1
  // (PR #16131, #16157's own run): five attested, `Test Core (2/6)` annotated
  // `The job has exceeded the maximum execution time of 30m0s` — green before
  // #16157, red after it, and it must stay red. 38044009552 (PR #22674): the
  // dogfood twin of the first, `(1/3)` superseded beside 2/3 attested.
  battery("#22653 partial cancel cause: every unattested shard's recorded cause decides");
  const supersededBy = (group, checkRun) => ({ kind: 'superseded', detail: `Canceling since a higher priority waiting request for ${group} exists — check run ${checkRun}` });
  const PR_22644 = 'ci-CI-pull_request-22644';
  const OWN_TIMEOUT = { kind: 'timeout', detail: 'The job has exceeded the maximum execution time of 30m0s — check run 101417030701' };
  const testCore = (ids, causes, { result = 'cancelled', runAttempt = '1' } = {}) =>
    judge({ gate: 'Test Core', legs: [{ job: 'test', total: 6, result }], filterResult: 'success', present: new Map(ids), runId: '99', runAttempt, cancelCauses: causes });
  const shardIds = (legs, ids) => shardsNeedingCancelCause(legs, new Map(ids)).map(({ id }) => id);
  const testLegs = (result) => [{ job: 'test', total: 6, result }];
  const only5 = [attest('test', 5, 6)];
  const allBut2 = [1, 3, 4, 5, 6].map((n) => attest('test', n, 6));
  const SUPERSEDED_5 = new Map([1, 2, 3, 4, 6].map((n) => [attestationId('test', n, 6), supersededBy(PR_22644, 114168570850 + n)]));

  assert(
    JSON.stringify(shardIds(testLegs('cancelled'), only5)) === JSON.stringify(['test-1-of-6', 'test-2-of-6', 'test-3-of-6', 'test-4-of-6', 'test-6-of-6']),
    '#22653 run 38036705318: a partially attested cancelled matrix asks about EVERY unattested shard, and only those',
  );
  assert(JSON.stringify(shardIds(testLegs('cancelled'), allBut2)) === '["test-2-of-6"]', "#22653 run 34007386254: five attested ⇒ one question, the killed shard's");
  assert(shardIds(testLegs('cancelled'), [1, 2, 3, 4, 5, 6].map((n) => attest('test', n, 6))).length === 0, '#22653: a cancelled matrix whose every shard attested asks nothing — the count decides');
  assert(shardIds(testLegs('cancelled'), []).length === 0, '#22653 ruled not extended: a matrix with ZERO attestations asks nothing — #3668 passes it by count, with no read');
  assert(shardIds(testLegs('failure'), only5).length === 0, '#22653: a FAILED matrix asks nothing — a real failure dominates and stays red on its own veto');
  for (const value of ['success', 'abandoned', 'skipped']) {
    assert(shardIds(testLegs(value), only5).length === 0, `#22653: only \`cancelled\` asks — '${value}' is decided by the count as before`);
  }

  const supersededPartial = testCore(only5, SUPERSEDED_5);
  assert(supersededPartial.ok, '#22653 run 38036705318: five unattested shards, each a recorded supersession ⇒ green — the false red is gone');
  assert(
    [1, 2, 3, 4, 6].every((n) => supersededPartial.log.some((l) => l.includes(`~ test-${n}-of-6`) && l.includes(PR_22644))),
    '#22653: the superseded pass quotes each shard’s own recorded cause, shard by shard',
  );
  assert(supersededPartial.log.some((l) => l.includes('+ test-5-of-6')), '#22653: …and lists the shard that DID attest');
  assert(
    supersededPartial.log.some((l) => l.includes('satisfied') && l.includes('5 unattested shard(s)') && l.includes('#22653') && l.includes('after 1 sibling')) &&
      !supersededPartial.log.some((l) => l.includes('none claimed to') || l.includes('expected attestations: 0')),
    '#22653: the verdict line says the run was superseded after a shard attested — never "none claimed to" over an attested shard',
  );

  const ownTimeout = testCore(allBut2, new Map([['test-2-of-6', OWN_TIMEOUT]]));
  assert(!ownTimeout.ok, '#22653 run 34007386254: shard 2/6 killed by its own timeout beside five attested ⇒ red, as #16157 ruled');
  assert(
    ownTimeout.errors.some((e) => e.includes('(test-2-of-6)') && e.includes('test-2-of-6: killed by its own job timeout') && e.includes('maximum execution time of 30m0s') && e.includes('#22653')),
    '#22653: the red names the killed shard and quotes its recorded timeout',
  );
  assert(ownTimeout.log.some((l) => l.includes('- test-2-of-6  MISSING — killed by its own job timeout')), "#22653: the roster listing carries the killed shard's cause");
  assert(!ownTimeout.log.some((l) => l.includes('satisfied')), '#22653: a red partial prints no satisfied line');

  const mixed = testCore(only5, new Map([...SUPERSEDED_5, ['test-2-of-6', OWN_TIMEOUT]]));
  assert(!mixed.ok, '#22653: ONE shard killed by its own timeout among four superseded ⇒ red — every unattested shard must read superseded');
  assert(
    mixed.errors.some((e) => e.includes('test-2-of-6: killed by its own job timeout') && e.includes('4 other missing shard(s)') && !e.includes('test-1-of-6: ')),
    '#22653: …naming exactly the killed shard, and saying the other four record a supersession',
  );
  const unreadableOne = testCore(only5, new Map([...SUPERSEDED_5, ['test-4-of-6', { kind: 'unreadable', detail: 'GET …/check-runs/114168570868/annotations answered 403: Resource not accessible by integration' }]]));
  assert(
    !unreadableOne.ok && unreadableOne.errors.some((e) => e.includes('test-4-of-6: cancel cause unreadable') && e.includes('403')),
    '#22653: one unreadable cause among superseded ⇒ red, naming that shard and why',
  );
  const manualOne = testCore(only5, new Map([...SUPERSEDED_5, ['test-6-of-6', classifyCancelAnnotations([annotation('The run was canceled by @someone.')])]]));
  assert(
    !manualOne.ok && manualOne.errors.some((e) => e.includes('test-6-of-6: cancel cause not a recorded supersession') && e.includes('canceled by @someone')),
    '#22653: a manual cancel is not a supersession ⇒ red, quoting what was recorded',
  );
  const missingEntry = new Map(SUPERSEDED_5);
  missingEntry.delete('test-3-of-6');
  assert(
    !testCore(only5, missingEntry).ok && testCore(only5, missingEntry).errors.some((e) => e.includes('test-3-of-6: cancel cause unreadable')),
    '#22653: a shard the read returned no answer for is unreadable ⇒ red — four answers do not cover five questions',
  );
  assert(!testCore(only5, undefined).ok && !testCore(only5, new Map()).ok, '#22653: a caller that passes no cause at all gets red — the fail-closed side is #16157’s reading');
  assert(!testCore(only5, new Map([['test', supersededBy(PR_22644, 1)]])).ok, '#22653: a supersession keyed by the LEG answers no shard ⇒ red');
  assert(
    !testCore(only5, SUPERSEDED_5, { result: 'failure' }).ok,
    '#22653: recorded supersessions never override a declared `failure` — the cause is only asked on `cancelled`',
  );
  const foreignBeside = testCore([attest('test', 5, 6, '1234')], SUPERSEDED_5);
  assert(
    !foreignBeside.ok && foreignBeside.errors.some((e) => e.includes('belongs to run 1234')),
    '#22653: a superseded pass still refuses a credential from another run (#6082) — the cause excuses the missing, never the present',
  );
  assert(
    testCore([attest('test', 5, 6, '99', '1')], SUPERSEDED_5, { runAttempt: '2' }).ok,
    "#22653 × #11998: attempt 2 superseded after shard 5's attempt-1 credential carried over ⇒ green",
  );
  assert(testCore([], new Map()).ok, '#22653 control: every shard cancelled with ZERO attestations ⇒ green, #3668 unchanged and asked nothing');

  // Both gates: the dogfood matrix is asked the same way, and the single-leg
  // question (#22606) is the same question for a 1-shard roster.
  const dogfoodRun = (ids, causes, verifyResult = 'success') =>
    judge({ gate: 'Dogfood Regression Gate', legs: dogfoodLegs('cancelled', verifyResult), filterResult: 'success', present: new Map(ids), runId: '99', cancelCauses: causes });
  const PR_22674 = 'ci-CI-pull_request-22674';
  const dogfood23 = [fullDogfood[1], fullDogfood[2]];
  assert(dogfoodRun([...dogfood23, fullDogfood[3]], new Map([['dogfood-1-of-3', supersededBy(PR_22674, 114189818518)]])).ok, '#22653 run 38044009552: dogfood (1/3) superseded beside 2/3 attested and the CLI leg attested ⇒ green');
  const dogfoodKilled = dogfoodRun([...dogfood23, fullDogfood[3]], new Map([['dogfood-1-of-3', TIMEOUT_CAUSE]]));
  assert(
    !dogfoodKilled.ok && dogfoodKilled.errors.some((e) => e.includes('(dogfood-1-of-3)') && e.includes('dogfood-1-of-3: killed by its own job timeout')),
    '#22653: the Dogfood Regression Gate names a killed dogfood shard the same way',
  );
  assert(
    JSON.stringify(shardIds(dogfoodLegs('cancelled', 'cancelled'), dogfood23)) === '["dogfood-1-of-3","dogfood-verify-1-of-1"]',
    '#22653 × #22606: a partial dogfood matrix beside a zero-credential CLI leg asks both questions in one read',
  );
  assert(
    dogfoodRun(dogfood23, new Map([['dogfood-1-of-3', supersededBy(PR_22674, 1)], [VERIFY_ID, supersededBy(PR_22674, 2)]]), 'cancelled').ok,
    '#22653 × #22606: both superseded ⇒ green',
  );
  const verifyKilled = dogfoodRun(dogfood23, new Map([['dogfood-1-of-3', supersededBy(PR_22674, 1)], [VERIFY_ID, TIMEOUT_CAUSE]]), 'cancelled');
  assert(
    !verifyKilled.ok && verifyKilled.errors.some((e) => e.includes('leg dogfood-verify (single leg)') && e.includes('own job timeout')),
    "#22653 control: the single-leg path keeps #22606's verdict and words — a killed CLI leg is red beside a superseded matrix shard",
  );

  // ── #31517: the merge queue's matrices are fail-fast ─────────────────────
  // On `merge_group` the `test` and `dogfood` matrices stop their remaining
  // shards once one is red (ruling record 6730013883). The shape is run
  // 30271824408's: the red shard concludes `failure`, the shards the strategy
  // cancelled conclude `cancelled` and attest nothing, and the matrix result
  // reads `failure`. The annotation below is that run's cancelled shard (check
  // run 89995981782), read from the check-run annotations endpoint.
  battery('#31517 merge-queue fail-fast: one shard red, the rest cancelled by the strategy');
  const FAIL_FAST_ANNOTATIONS = [annotation('The strategy configuration was canceled because "matrix._1" failed'), annotation('The operation was canceled.')];
  const failFast = (ids) => testCore(ids, undefined, { result: 'failure' });
  const fastShardsFirst = failFast([1, 3].map((n) => attest('test', n, 6)));
  assert(!fastShardsFirst.ok, '#31517: shard 2 red, 1 and 3 attested before it, 4-6 cancelled by fail-fast ⇒ red');
  assert(
    fastShardsFirst.errors.some((e) => e.includes("reported result 'failure'")) &&
      fastShardsFirst.errors.some((e) => [2, 4, 5, 6].every((n) => e.includes(`test-${n}-of-6`))),
    '#31517: …by the declared negative AND by the count, which names the red shard and every shard it cancelled',
  );
  assert(!failFast([]).ok, '#31517: the first shard red before any sibling attested, all cancelled ⇒ red — `failure` is never the zero-attestation #3668 pass');
  assert(
    shardsNeedingCancelCause(testLegs('failure'), new Map([1, 3].map((n) => attest('test', n, 6)))).length === 0,
    '#31517: a fail-fast matrix reads `failure`, so the gate asks no cancel cause — no API read can turn it green',
  );
  assert(classifyCancelAnnotations(FAIL_FAST_ANNOTATIONS).kind === 'other', "#31517: a shard cancelled by its matrix's fail-fast is never read as a supersession");
  const ifItEverReadCancelled = testCore(only5, new Map([1, 2, 3, 4, 6].map((n) => [attestationId('test', n, 6), classifyCancelAnnotations(FAIL_FAST_ANNOTATIONS)])));
  assert(
    !ifItEverReadCancelled.ok && ifItEverReadCancelled.errors.some((e) => e.includes('The strategy configuration was canceled')),
    '#31517: were the matrix ever to read `cancelled` after a sibling attested, the fail-fast cause still reds it, quoting the record',
  );
  assert(
    !judge({ gate: 'Test Core', legs: [{ job: 'test', total: 8, result: 'failure', shards: [2, 5, 7], planResult: 'success' }], filterResult: 'success', present: new Map([attest('test', 5, 8)]), runId: '99' }).ok,
    '#31517 × #26084: a planned roster cut short by fail-fast ⇒ red',
  );
  assert(!dogfood('failure', 'success', [fullDogfood[0], fullDogfood[3]]).ok, '#31517: dogfood 2/3 red, 3/3 cancelled by fail-fast, the CLI leg green ⇒ the Dogfood Regression Gate reads red');

  // ── #45972: the live-database leg, a second single leg ───────────────────
  // The merge queue's shape: the CLI leg skipped, the shards attested, and this
  // leg run only when the entry's paths match.
  battery('#45972 the live-database leg: only a skip by paths, or a recorded supersession, passes without its credential');
  const LIVE_ID = attestationId('dogfood-live-databases', 1, 1);
  const LIVE_CREDENTIAL = attest('dogfood-live-databases', 1, 1);
  const liveLeg = (result, { ids = matrix3, cause, filterResult = 'success' } = {}) =>
    judge({
      gate: 'Dogfood Regression Gate',
      legs: [...dogfoodLegs('success', 'skipped'), { job: 'dogfood-live-databases', total: 1, result }],
      filterResult,
      present: new Map(ids),
      runId: '99',
      cancelCauses: cause && new Map([[LIVE_ID, cause]]),
    });
  assert(liveLeg('success', { ids: [...matrix3, LIVE_CREDENTIAL] }).ok, '#45972: it ran and attested ⇒ green');
  const liveRed = liveLeg('failure');
  assert(!liveRed.ok && liveRed.errors.some((e) => e.includes('dogfood-live-databases')), '#45972: a red live test ⇒ the gate reads red, naming the leg');
  assert(liveLeg('skipped').ok, '#45972: skipped by its path list, the filter green ⇒ green, nothing expected of it');
  assert(!liveLeg('skipped', { filterResult: 'failure' }).ok, '#45972: skipped under a filter that did not conclude ⇒ red (#4928)');
  assert(!liveLeg('skipped', { ids: [...matrix3, LIVE_CREDENTIAL] }).ok, '#45972: skipped beside a credential of its own ⇒ red');
  const liveKilled = liveLeg('cancelled', { cause: TIMEOUT_CAUSE });
  assert(!liveKilled.ok && liveKilled.errors.some((e) => e.includes('leg dogfood-live-databases') && e.includes('own job timeout')), '#45972: killed by its own timeout ⇒ red, and says so');
  assert(!liveLeg('cancelled', { cause: manualCause }).ok, '#45972: cancelled by hand ⇒ red');
  assert(!liveLeg('cancelled').ok, '#45972: cancelled with no cause read ⇒ red');
  assert(liveLeg('cancelled', { cause: SUPERSEDED_CAUSE }).ok, '#45972: superseded by a newer run ⇒ green, as for every leg (#3668)');
  assert(!liveLeg('abandoned').ok && !liveLeg('success').ok, '#45972: never started, or a success that attested nothing ⇒ red');

  // ── #22653: the per-shard cause read itself, offline ─────────────────────
  battery('#22653 the cause read, offline: one jobs list, then one annotations read per unattested shard');
  const CI_TEXT = readFileSync(join(scriptRepoRoot(), '.github', 'workflows', 'ci.yml'), 'utf8');
  // The runs replayed below (38036705318, 34007386254) ran the SIX-shard matrix,
  // which #25376 widened to eight, so they are read against the live workflow
  // with the shard name as it stood then. The live names are pinned on their own
  // at the end of this battery, at the sizes the live matrices declare (read
  // through scripts/ci-shard-matrix.mjs, so no size is copied here).
  const LIVE_TEST_TOTAL = shardTotal(CI_TEXT, 'test');
  const LIVE_DOGFOOD_TOTAL = shardTotal(CI_TEXT, 'dogfood');
  const LIVE_TEST_NAME = `name: Test Core (\${{ matrix.shard }}/${LIVE_TEST_TOTAL})`;
  const CI_TEXT_SIX_SHARDS = CI_TEXT.replace(LIVE_TEST_NAME, 'name: Test Core (${{ matrix.shard }}/6)');
  assert(CI_TEXT_SIX_SHARDS !== CI_TEXT, `#22653: the live ci.yml no longer carries \`${LIVE_TEST_NAME}\` — the six-shard replays below would read the live roster`);
  const PARTIAL_JOBS = /\/repos\/o\/r\/actions\/runs\/38036705318\/attempts\/1\/jobs\?per_page=100&page=1$/;
  const ANY_ANNOTATIONS = /\/check-runs\/\d+\/annotations\?per_page=100$/;
  const shardCheckRun = (n) => 114168570850 + n;
  const testCoreJob = (n, conclusion) => ({ id: shardCheckRun(n), name: `Test Core (${n}/6)`, conclusion, check_run_url: `${API}/repos/o/r/check-runs/${shardCheckRun(n)}` });
  const partialJobs = (over = {}) => ({
    total_count: 8,
    jobs: [
      { id: 1, name: 'filter', conclusion: 'success' },
      ...[1, 2, 3, 4, 5, 6].map((n) => over[n] ?? testCoreJob(n, n === 5 ? 'success' : 'cancelled')),
      { id: 2, name: 'Test Core', conclusion: null },
    ],
  });
  const annotationsOf = (n) => new RegExp(`/check-runs/${shardCheckRun(n)}/annotations\\?per_page=100$`);
  const supersededAnnotations = ok([annotation(`Canceling since a higher priority waiting request for ${PR_22644} exists`), annotation('The operation was canceled.')]);
  const askPartial = (fetchJson, over = {}) =>
    readCancelCauses({
      legs: testLegs('cancelled'),
      present: new Map(only5),
      runId: '38036705318',
      runAttempt: '1',
      repository: 'o/r',
      apiUrl: API,
      token: 'not-a-real-token',
      fetchJson,
      workflowText: CI_TEXT_SIX_SHARDS,
      ...over,
    });

  const partialApi = fakeApi([[PARTIAL_JOBS, ok(partialJobs())], [ANY_ANNOTATIONS, supersededAnnotations]]);
  const partialCauses = await askPartial(partialApi.fetchJson);
  assert(
    partialCauses.size === 5 && [...partialCauses.values()].every((cause) => cause.kind === 'superseded'),
    '#22653 run 38036705318: five unattested shards asked, each read off its own check run as superseded',
  );
  assert(
    partialApi.calls.length === 6 && PARTIAL_JOBS.test(partialApi.calls[0]) && [1, 2, 3, 4, 6].every((n, i) => annotationsOf(n).test(partialApi.calls[i + 1])),
    '#22653: exactly ONE jobs list, then one annotations read per unattested shard — the attested shard 5 is never asked',
  );
  assert(partialCauses.get('test-3-of-6')?.detail.includes(`check run ${shardCheckRun(3)}`), "#22653: each cause names its own shard's check run");
  assert(
    judge({ gate: 'Test Core', legs: testLegs('cancelled'), filterResult: 'success', present: new Map(only5), runId: '99', runAttempt: '1', cancelCauses: partialCauses }).ok,
    '#22653 end to end: read, then judged — the superseded partial matrix passes',
  );

  const KILLED_RUN_JOBS = /\/runs\/34007386254\/attempts\/1\/jobs\?per_page=100&page=1$/;
  const killedApi = fakeApi([
    [KILLED_RUN_JOBS, ok({ total_count: 6, jobs: [1, 2, 3, 4, 5, 6].map((n) => ({ id: 101417030700 + n, name: `Test Core (${n}/6)`, conclusion: n === 2 ? 'cancelled' : 'success' })) })],
    [/\/check-runs\/101417030702\/annotations\?per_page=100$/, ok([annotation('The job has exceeded the maximum execution time of 30m0s')])],
  ]);
  const killedCauses = await askPartial(killedApi.fetchJson, { present: new Map(allBut2), runId: '34007386254' });
  assert(
    killedCauses.size === 1 && killedCauses.get('test-2-of-6')?.kind === 'timeout' && killedApi.calls.length === 2,
    '#22653 run 34007386254: one question, two reads — and no check_run_url falls back to the check run of the job id',
  );
  const killedJudged = judge({ gate: 'Test Core', legs: testLegs('cancelled'), filterResult: 'success', present: new Map(allBut2), runId: '99', runAttempt: '1', cancelCauses: killedCauses });
  assert(!killedJudged.ok && killedJudged.errors.some((e) => e.includes('test-2-of-6: killed by its own job timeout')), '#22653 end to end: read, then judged — the killed shard is red, named');

  const absent = await askPartial(fakeApi([[PARTIAL_JOBS, ok({ total_count: 7, jobs: partialJobs().jobs.filter((job) => job.name !== 'Test Core (4/6)') })], [ANY_ANNOTATIONS, supersededAnnotations]]).fetchJson);
  assert(
    absent.get('test-4-of-6')?.kind === 'unreadable' && absent.get('test-4-of-6').detail.includes("0 job(s) named 'Test Core (4/6)'") && absent.get('test-1-of-6')?.kind === 'superseded',
    '#22653: a shard absent from the list is unreadable for itself alone — its siblings are still read',
  );
  const refusedList = fakeApi([[PARTIAL_JOBS, { ok: false, status: 403, error: 'Resource not accessible by integration' }]]);
  const refusedCauses = await askPartial(refusedList.fetchJson);
  assert(
    refusedCauses.size === 5 && [...refusedCauses.values()].every((cause) => cause.kind === 'unreadable' && cause.detail.includes('403')) && refusedList.calls.length === 1,
    '#22653: a refused jobs list makes every asked shard unreadable, and no annotation is read',
  );
  const lostCredential = await askPartial(fakeApi([[PARTIAL_JOBS, ok(partialJobs({ 3: testCoreJob(3, 'success') }))], [ANY_ANNOTATIONS, supersededAnnotations]]).fetchJson);
  assert(
    lostCredential.get('test-3-of-6')?.kind === 'unreadable' && lostCredential.get('test-3-of-6').detail.includes('not cancelled'),
    '#22653: a shard the API reads as SUCCESS whose credential never reached the gate is unreadable — a lost credential is never excused as a supersession',
  );
  const oneRefused = await askPartial(fakeApi([[PARTIAL_JOBS, ok(partialJobs())], [annotationsOf(6), { ok: false, status: 403, error: 'nope' }], [ANY_ANNOTATIONS, supersededAnnotations]]).fetchJson);
  assert(oneRefused.get('test-6-of-6')?.kind === 'unreadable' && oneRefused.get('test-1-of-6')?.kind === 'superseded', "#22653: one shard's refused annotations are that shard's unreadable cause only");
  const noTokenPartial = fakeApi([]);
  const noTokenCauses = await askPartial(noTokenPartial.fetchJson, { token: '' });
  assert(
    noTokenCauses.size === 5 && [...noTokenCauses.values()].every((cause) => cause.kind === 'unreadable' && cause.detail.includes('GITHUB_TOKEN')) && noTokenPartial.calls.length === 0,
    "#22653: without the gate's token every asked shard is unreadable and no request is attempted",
  );
  const secondAttempt = fakeApi([[/\/runs\/38036705318\/attempts\/2\/jobs\?per_page=100&page=1$/, ok(partialJobs())], [ANY_ANNOTATIONS, supersededAnnotations]]);
  assert(
    (await askPartial(secondAttempt.fetchJson, { runAttempt: '2' })).get('test-1-of-6')?.kind === 'superseded' && secondAttempt.calls.length === 6,
    "#22653: attempt 2 reads attempt 2's jobs list — the attempt `needs.test.result` describes",
  );
  const noTemplate = await askPartial(fakeApi([[PARTIAL_JOBS, ok(partialJobs())]]).fetchJson, { workflowText: 'jobs:\n  test:\n    name: Test Core\n' });
  assert(
    noTemplate.get('test-1-of-6')?.kind === 'unreadable' && noTemplate.get('test-1-of-6').detail.includes("job 'test' (shard 1/6) has no readable display name"),
    '#22653: a matrix name with no shard expression cannot locate a shard ⇒ unreadable, naming the shard',
  );

  const oneTo = (total) => Array.from({ length: total }, (_, i) => i + 1);
  assert(oneTo(LIVE_TEST_TOTAL).every((n) => workflowJobDisplayName(CI_TEXT, 'test', n) === `Test Core (${n}/${LIVE_TEST_TOTAL})`), '#22653: the real ci.yml names each Test Core shard as the jobs API lists it');
  assert(oneTo(LIVE_DOGFOOD_TOTAL).every((n) => workflowJobDisplayName(CI_TEXT, 'dogfood', n) === `Dogfood Regression Gate (${n}/${LIVE_DOGFOOD_TOTAL})`), '#22653: …and each dogfood shard');
  assert(workflowJobDisplayName(CI_TEXT, 'dogfood-verify') === 'Dogfood Verify CLI', "#22653 control: the single leg's literal name reads as before");
  assert(workflowJobDisplayName(CI_TEXT, 'dogfood-live-databases') === 'Live Database Tests (PostgreSQL + MySQL)', '#45972: …and so does the live-database leg, whose check run a cancel is looked up by');
  assert(workflowJobDisplayName(CI_TEXT, 'test') === undefined, '#22653: a matrix template asked WITHOUT a shard is still unresolvable ⇒ undefined');
  assert(workflowJobDisplayName('jobs:\n  m:\n    runs-on: x\n', 'm', 1) === undefined, '#22653: a nameless matrix job is not guessed at — GitHub appends the matrix values itself');
  assert(workflowJobDisplayName('jobs:\n  m:\n    name: M (${{ matrix.shard }}, ${{ matrix.os }})\n', 'm', 1) === undefined, '#22653: any expression besides the shard ⇒ undefined');
  assert(workflowJobDisplayName('jobs:\n  m:\n    name: "M ${{matrix.shard}}"\n', 'm', 4) === 'M 4', '#22653: a double-quoted template, tight braces, expands');
  assert(
    expandMatrixShardName('M', 1) === undefined &&
      expandMatrixShardName('M (${{ matrix.shard }}/2) #${{ matrix.shard }}', 2) === 'M (2/2) #2' &&
      expandMatrixShardName(undefined, 1) === undefined &&
      expandMatrixShardName('M ${{ matrix.shard }}', '1') === undefined,
    '#22653 expandMatrixShardName: every occurrence expands; no expression, no template or a non-integer shard ⇒ undefined',
  );

  // ── #26084: a planned roster ─────────────────────────────────────────────
  // The test-plan job starts only the shards whose bin holds work, so the
  // roster the gate counts is the planned list. Every guard above still holds
  // over that list; only the shards that were never created leave the count.
  battery('#26084 a planned roster: only the shards the plan started are counted');
  const planned = (result, ids, { shards = [2, 5], planResult = 'success', filterResult = 'success' } = {}) =>
    judge({ gate: 'Test Core', legs: [{ job: 'test', total: 8, result, shards, planResult }], filterResult, present: new Map(ids), runId: '99' });
  const both = planned('success', [attest('test', 2, 8), attest('test', 5, 8)]);
  assert(both.ok, '#26084: both planned shards attested ⇒ green');
  assert(both.log.some((l) => l.includes('all 2 declared shard(s)')), '#26084: the gate counts the 2 planned shards, not 8');
  assert(both.log.some((l) => l.includes('planned roster [2,5] of 8')), '#26084: the log names the planned roster');
  const short = planned('success', [attest('test', 2, 8)]);
  assert(!short.ok && short.errors.some((e) => e.includes('test-5-of-8')), '#26084: a planned shard with no credential ⇒ red, naming it');
  assert(!short.errors.some((e) => /test-[13467]-of-8/.test(e)), '#26084: an unplanned shard is never named missing');
  assert(!planned('success', [attest('test', 2, 8), attest('test', 5, 8), attest('test', 3, 8)]).ok, '#26084: a credential from a shard the plan did not start ⇒ red (unexpected)');
  assert(!planned('failure', [attest('test', 2, 8), attest('test', 5, 8)]).ok, '#26084: a declared failure still vetoes a full planned roster');
  assert(planned('skipped', [], { shards: [], filterResult: 'failure' }).ok, '#26084: an empty plan from a plan job that SUCCEEDED skips with zero expected, whatever the filter result');
  assert(!planned('skipped', [], { shards: [], planResult: 'failure', filterResult: 'failure' }).ok, '#26084: an empty roster from a FAILED plan job buys nothing — the #4928 guard decides, and reds');
  assert(planned('skipped', [], { shards: [1, 2, 3, 4, 5, 6, 7, 8], planResult: 'skipped' }).ok, '#26084: a filter-skipped run (plan skipped, fallback roster) is the #4928 pass, unchanged');
  assert(!planned('skipped', [attest('test', 2, 8)], { shards: [] }).ok, '#26084: a credential beside an empty plan is a contradiction ⇒ red');
  assert(planned('cancelled', []).ok, '#26084: #3668 still holds over a planned roster — cancelled, zero credentials ⇒ green');
  assert(
    JSON.stringify(shardsNeedingCancelCause([{ job: 'test', total: 8, result: 'cancelled', shards: [2, 5] }], new Map([attest('test', 2, 8)])).map(({ id }) => id)) === '["test-5-of-8"]',
    '#22653 × #26084: a partially attested planned matrix asks only about its planned unattested shard',
  );
  assert('shards' in parsePlannedRoster('[2,5]', 8) && parsePlannedRoster('[]', 8).shards.length === 0, '#26084 parsePlannedRoster: a compact list and the empty plan read');
  assert(parsePlannedRoster('[1, 2, 3, 4, 5, 6, 7, 8]', 8).shards.length === 8, "#26084 parsePlannedRoster: the matrix's spaced fallback literal reads as 1..8");
  const refusals = ['', 'not json', '{"a":1}', '[0]', '[9]', '[2,2]', '[5,2]', '[1.5]', '["1"]'].filter((t) => !('error' in parsePlannedRoster(t, 8)));
  assert(refusals.length === 0, `#26084 parsePlannedRoster: every unreadable roster is refused — accepted ${JSON.stringify(refusals)}`);

  // ── #43281: a pull request that owes its tests ───────────────────────────
  // Each shape is read twice: owed it is red, and unowed (every other event)
  // it is what the batteries above pin.
  battery('#43281 a pull request that owes its tests: no cancelled or unexplained skip passes');
  const FULL8 = [1, 2, 3, 4, 5, 6, 7, 8];
  const owedLeg = (result, ids, { shards = [2, 5], planResult = 'success', filterResult = 'success', testsOwed = true, cancelCauses } = {}) =>
    judge({ gate: 'Test Core', legs: [{ job: 'test', total: 8, result, shards, planResult }], filterResult, present: new Map(ids), runId: '99', testsOwed, cancelCauses });
  const supersededFive = new Map([['test-5-of-8', { kind: 'superseded', detail: 'Canceling since a higher priority waiting request for x exists' }]]);
  for (const [label, result, ids, options] of [
    ['cancelled with no shard attested (run 51245439874)', 'cancelled', [], {}],
    ['cancelled after one shard attested, the rest superseded', 'cancelled', [attest('test', 2, 8)], { cancelCauses: supersededFive }],
    ['skipped because the plan was cancelled (run 51237748870)', 'skipped', [], { shards: FULL8, planResult: 'cancelled' }],
    ['skipped because the run was cancelled before the plan started', 'skipped', [], { shards: FULL8, planResult: 'skipped' }],
    ['skipped because the filter was cancelled (run 51245427895)', 'skipped', [], { shards: FULL8, planResult: 'cancelled', filterResult: 'cancelled' }],
  ]) {
    const red = owedLeg(result, ids, options);
    assert(!red.ok && red.errors.some((e) => e.includes('#43281')), `#43281: owed, ${label} ⇒ red`);
    assert(owedLeg(result, ids, { ...options, testsOwed: false }).ok, `#43281: the same shape on any other event is the pass it was: ${label}`);
  }
  assert(owedLeg('success', [attest('test', 2, 8), attest('test', 5, 8)]).ok, '#43281: owed and every planned shard attested ⇒ green');
  assert(owedLeg('cancelled', [attest('test', 2, 8), attest('test', 5, 8)]).ok, '#43281: owed and cancelled after EVERY planned shard attested ⇒ green, the head was tested');
  assert(owedLeg('skipped', [], { shards: [] }).ok, '#43281: owed and an empty plan from a plan job that succeeded ⇒ green, there is nothing to test');
  assert(
    owedLeg('cancelled', [attest('test', 2, 8)], { cancelCauses: supersededFive }).errors.some((e) => e.includes('test-5-of-8: superseded')),
    '#43281: the red names the unattested shard and its recorded cause',
  );

  // ── #43502: a merge queue build, which runs one package's shards ─────────
  // The package is cut in 2, so its plan is two shards ([1, 2] here, whatever
  // slots the partitioner gives them), or `[]` when the group does not reach it.
  battery('#43502 a merge queue build: one package’s shards, counted, and an empty plan is green');
  const queueLeg = (result, ids, options = {}) => owedLeg(result, ids, { shards: [1, 2], ...options });
  const timedOutTwo = new Map([['test-2-of-8', { kind: 'timeout', detail: 'The job has exceeded the maximum execution time of 60m0s' }]]);
  const bothSlices = [attest('test', 1, 8), attest('test', 2, 8)];
  assert(queueLeg('success', bothSlices).ok, '#43502: the group reaches the package and both its shards passed ⇒ green');
  assert(queueLeg('skipped', [], { shards: [] }).ok, '#43502: the group does not reach the package (`[]` from a plan job that succeeded) ⇒ green, no shard');
  for (const [label, result, ids, options, needle] of [
    ['a red shard', 'failure', [bothSlices[0]], {}, 'test-2-of-8'],
    ['a shard killed by its own timeout', 'cancelled', [bothSlices[0]], { cancelCauses: timedOutTwo }, 'test-2-of-8: killed by its own job timeout'],
    ['a shard that was due and published nothing', 'success', [bothSlices[1]], {}, 'test-1-of-8'],
    ['shards that never started although the plan job died', 'skipped', [], { shards: FULL8, planResult: 'failure' }, 'refusing to report a pass over zero runs'],
    ['shards that never started although the plan named them', 'skipped', [], {}, 'refusing to report a pass over zero runs'],
  ]) {
    const red = queueLeg(result, ids, options);
    assert(!red.ok && red.errors.some((e) => e.includes(needle)), `#43502: ${label} ⇒ red, saying ${needle} (got ${JSON.stringify(red.errors)})`);
  }

  // ── foreign / stale credentials ───────────────────────────────────────────
  battery('foreign / stale credentials');
  assert(!testGate('success', [attest('test', 1, 3), attest('test', 2, 3), attest('test', 3, 3), attest('test', 4, 4)]).ok, 'a credential no declared leg accounts for ⇒ red');
  assert(
    !testGate('success', [attest('test', 1, 3), attest('test', 2, 3), attest('test', 3, 3, '1234')]).ok,
    'a credential from another run ⇒ red',
  );
  const forged = new Map([attest('test', 1, 3), attest('test', 2, 3), attest('test', 3, 3)]);
  forged.get('test-3-of-3').attestation = 'test-1-of-3';
  assert(!judge({ gate: 'Test Core', legs: [{ job: 'test', total: 3, result: 'success' }], filterResult: 'success', present: forged, runId: '99' }).ok, 'a credential that does not describe itself ⇒ red');

  // ── #11998: attempt scoping, in both directions ───────────────────────────
  //
  // THE MEASURED SEQUENCE (run 32806633489, attempt 2, 2026-08-25 — the run
  // this card was filed from), replayed as a fixture because the live instance
  // was unblocked by a base merge and cannot be re-entered. Attempt 1: the
  // filter died before any path judgement, THE FILTER CONTRACT (#4928) let all
  // 9 shards run, they attested. Attempt 2 via `rerun_failed_jobs`: filter
  // succeeded, judged docs-only, the legs stayed `skipped` — and the gates
  // refused attempt 1's own credentials one by one. The two error clusters
  // below are quoted from that run's job logs verbatim.
  battery('#11998: attempt scoping, in both directions');
  const rerun = (legs, ids, runAttempt = '2', filterResult = 'success') =>
    judge({ gate: 'Test Core', legs, filterResult, present: new Map(ids), runId: '99', runAttempt });
  const testLeg = (result) => [{ job: 'test', total: 6, result }];
  const attempt1Roster = (runAttempt = '1') => [1, 2, 3, 4, 5, 6].map((n) => attest('test', n, 6, '99', runAttempt));

  const measured = rerun(testLeg('skipped'), attempt1Roster());
  assert(measured.ok, '#11998 measured sequence: attempt-1 credentials + legs the filter skipped on attempt 2 ⇒ green, so the run can converge');
  assert(
    measured.log.some((l) => l.includes("discarded 'test-1-of-6'") && l.includes('attempt 2') && l.includes('#11998')),
    '#11998: a carried-over credential is DISCARDED WITH A LOG LINE naming it and both attempts — never silently dropped',
  );
  // The dogfood twin of the same measured sequence: a matrix leg and a single
  // leg under one context, both skipped, all four credentials carried over.
  const measuredDogfood = judge({
    gate: 'Dogfood Regression Gate',
    legs: [
      { job: 'dogfood', total: 3, result: 'skipped' },
      { job: 'dogfood-verify', total: 1, result: 'skipped' },
    ],
    filterResult: 'success',
    present: new Map([attest('dogfood', 1, 3), attest('dogfood', 2, 3), attest('dogfood', 3, 3), attest('dogfood-verify', 1, 1)]),
    runId: '99',
    runAttempt: '2',
  });
  assert(measuredDogfood.ok, '#11998 measured sequence, dogfood twin: 3 shard + 1 single-leg credentials carried over ⇒ green');

  // ⭐ THE OTHER DIRECTION, which is what stops this from being "the gate off":
  // the SAME shape with the credentials stamped with the CURRENT attempt is
  // still refused, with the same words the production log showed.
  const sameAttemptForeign = rerun(testLeg('skipped'), attempt1Roster('2'));
  assert(!sameAttemptForeign.ok, '#11998: a credential from the CURRENT attempt that no declared leg accounts for is still refused — the tolerance is attempt-scoped, not blanket');
  assert(
    sameAttemptForeign.errors.some((e) => e === "Test Core: unexpected attestation 'test-1-of-6' that no declared leg accounts for."),
    '#11998: …and it is refused in the exact words run 32806633489 printed, so the fail-closed limb is unchanged',
  );
  // Nor may the exemption launder another RUN's credential just because it
  // claims an earlier attempt: both halves of `carriedOver` are required.
  const foreignRunEarlierAttempt = rerun(testLeg('skipped'), [attest('test', 1, 6, '1234', '1')]);
  assert(!foreignRunEarlierAttempt.ok, '#11998: an earlier-attempt credential from ANOTHER run is still refused — the run_id half of the test is load-bearing');
  const foreignRunInRoster = rerun(testLeg('success'), [...attempt1Roster().slice(0, 5), attest('test', 6, 6, '1234', '1')]);
  assert(
    foreignRunInRoster.errors.some((e) => e.includes('belongs to run 1234')),
    '#11998: …and one that IS on the roster still trips the run_id veto (#6082), attempt notwithstanding',
  );
  // The tolerance must not fire on attempt 1, where there is no earlier attempt
  // for a credential to have come from: the #4928 contradiction pin stands.
  assert(!rerun(testLeg('skipped'), attempt1Roster(), '1').ok, '#11998: on attempt 1 a credential from a leg reported skipped is still a contradiction ⇒ red');

  // ⭐ THE MIS-FIX THIS PIN EXISTS TO BLOCK: "accept only the CURRENT attempt's"
  // — whether spelled as an attempt-namespaced artifact or as a verify-side
  // filter — reads the ordinary `rerun_failed_jobs` case as five missing
  // credentials. `overwrite: true` on every upload means a re-running leg
  // REPLACES its own artifact, so what persists is exactly the credential of a
  // leg that did NOT re-run, and that leg keeps its earlier conclusion in
  // `needs.test.result`. Refusing it moves this same never-converges defect
  // onto the commoner case instead of removing it.
  const partialRerun = rerun(testLeg('success'), [...attempt1Roster().slice(0, 2), attest('test', 3, 6, '99', '2'), ...attempt1Roster().slice(3)]);
  assert(partialRerun.ok, '#11998: a partial re-run (shard 3 re-ran on attempt 2, five legs carried over) ⇒ green — latest-per-shard within one run');
  assert(
    partialRerun.log.some((l) => l.includes('attested 6 / 6 declared shard(s)')),
    '#11998: …and the carried-over credentials are COUNTED, not merely tolerated — the roster is satisfied 6/6',
  );
  assert(
    partialRerun.log.some((l) => l.includes('test-1-of-6') && l.includes('carried over')),
    '#11998: …with each carried-over credential marked in the roster listing',
  );
  // Counting them can still never override a declared negative (#6082).
  assert(!rerun(testLeg('failure'), attempt1Roster()).ok, '#11998: a full roster of carried-over credentials never overrides a declared `failure`');

  // FAIL-CLOSED on an unreadable attempt, on BOTH sides of the comparison. An
  // exemption is never bought with a value nobody could read — so the worst a
  // garbled attempt can do is restore the strict pre-#11998 verdict.
  for (const bad of [null, '', '   ', 'latest', '0', '-1', '1.5', 'NaN']) {
    assert(!rerun(testLeg('skipped'), [attest('test', 1, 6, '99', bad)]).ok, `#11998 fail-closed: a credential whose run_attempt reads ${JSON.stringify(bad)} gets no exemption`);
  }
  // The field ABSENT entirely — a credential minted before it was stamped, or
  // by a fake. Spelled as a literal because `attest()`'s default parameter
  // would silently turn `undefined` back into '1' (which is how this very
  // assertion first failed: the fixture, not the verdict, was wrong).
  assert(
    !rerun(testLeg('skipped'), [['test-1-of-6', { attestation: 'test-1-of-6', job: 'test', shard: 1, total: 6, run_id: '99' }]]).ok,
    '#11998 fail-closed: a credential with no run_attempt field at all gets no exemption',
  );
  for (const bad of [null, '', 'two']) {
    assert(!rerun(testLeg('skipped'), attempt1Roster(), bad).ok, `#11998 fail-closed: an unreadable GITHUB_RUN_ATTEMPT (${JSON.stringify(bad)}) restores the strict verdict rather than disabling the gate`);
  }
  // …and a caller that passes no `runAttempt` at all — every pre-#11998 call
  // site, this file's own fixtures above included — keeps the old verdict.
  assert(
    !judge({ gate: 'Test Core', legs: testLeg('skipped'), filterResult: 'success', present: new Map(attempt1Roster()), runId: '99' }).ok,
    '#11998 fail-closed: judge() called without a runAttempt is judged exactly as before',
  );
  assert(
    rerun(testLeg('skipped'), attempt1Roster(), '2').log.some((l) => l.includes('run 99, attempt 2')) &&
      rerun(testLeg('skipped'), attempt1Roster(), '').log.some((l) => l.includes('attempt (unreadable)')),
    '#11998: the attempt the gate is judging AS is printed, so an unreadable one is diagnosable instead of invisible',
  );

  // ── missing input is a failure, never a pass (#4690) ──────────────────────
  battery('missing input is a failure, never a pass (#4690)');
  assert(!judge({ gate: 'Test Core', legs: [], filterResult: 'success', present: new Map(), runId: '99' }).ok, 'a gate with no legs verifies nothing ⇒ red');
  assert(!testGate('', []).ok, 'an aggregate result that did not interpolate ⇒ red');

  // ── the classifier: adjacency, not co-occurrence (#6589) ──────────────────
  // Every one of these strings is in the classifier's own input domain — that
  // is the point. The old test asked whether the basename and the flag both
  // occurred; these ask whether the flag is an ARGUMENT of a command that runs
  // the script.
  battery('the classifier: adjacency, not co-occurrence (#6589)');
  const REAL_GATE_COMMAND = "node scripts/check-shard-attestation.mjs --verify \\\n  --gate 'Test Core' \\\n  --dir \"$OS_ATTEST_DIR\"";
  assert(invokesScript('node scripts/check-shard-attestation.mjs --verify --gate x', '--verify'), 'the flag as an argument on the same line ⇒ an invocation');
  assert(invokesScript(REAL_GATE_COMMAND, '--verify'), "ci.yml's real gate command, continuations and all ⇒ an invocation");
  assert(
    invokesScript('node scripts/check-shard-attestation.mjs \\\n  --verify \\\n  --gate x', '--verify'),
    'the flag on a CONTINUATION line of the invocation ⇒ still the same command',
  );
  assert(!invokesScript('node scripts/check-shard-attestation.mjs --emit --job test\ngit rev-parse --verify HEAD', '--verify'), '#6589: the script in one command + the flag in another ⇒ NOT an invocation');
  assert(!invokesScript('git rev-parse --verify HEAD', '--verify'), '#6589: another program\'s identically-spelled flag ⇒ not an invocation');
  assert(!invokesScript('git show-ref \\\n  --verify refs/heads/main', '--verify'), '#6589: the flag on another program\'s continuation line ⇒ not an invocation');
  assert(
    !invokesScript('# node scripts/check-shard-attestation.mjs --verify would reclassify this job\necho documented', '--verify'),
    '#6589 second-order trap: DOCUMENTING the invocation in a comment is not making one (the #4890 shape)',
  );
  assert(!invokesScript('echo hi  # node scripts/check-shard-attestation.mjs --verify', '--verify'), '#6589: a trailing comment on a real command is still a comment');
  assert(!invokesScript('node scripts/check-shard-attestation.mjs --emit --job test && git rev-parse --verify HEAD', '--verify'), '#6589: `&&` starts a new command — the flag belongs to git, not to the script');
  assert(invokesScript('node scripts/check-shard-attestation.mjs --emit --job test && git rev-parse --verify HEAD', '--emit'), 'the same line still reads as an --emit invocation');
  assert(!invokesScript('node scripts/check-shard-attestation.mjs --verify-nothing', '--verify'), 'a longer flag that merely STARTS with the flag is a different flag');
  assert(invokesScript('node scripts/check-shard-attestation.mjs --gate "a # b" --verify', '--verify'), 'a quoted `#` is an argument, not a comment — the command must not be truncated');
  assert(invokesScript("node scripts/check-shard-attestation.mjs --gate 'a || b' --verify", '--verify'), 'a quoted separator is an argument, not a command boundary');
  assert(!invokesScript(undefined, '--verify') && !invokesScript(null, '--verify'), 'a step with no run: is not an invocation');

  // ── …and the PROGRAM word must be unquoted (#10889) ───────────────────────
  //
  // Adjacency (above) closed co-occurrence but not PROSE. The tokenizer under
  // it split on whitespace and stripped the quotes off each piece, so a quoted
  // string handed to `echo` was torn into "tokens" and the script name plus its
  // flag INSIDE that string read as a program being run with an argument.
  //
  // ⭐ Direction, because it decides which limb is the dangerous one to lose:
  // these feed PRESENCE questions (does this job end with the `--emit` pair,
  // does this gate run `--verify`), and a presence assertion fails toward a
  // silent GREEN — the guard reporting that a leg attests when it does not.
  // So every "prose" case below is paired with the same text made REAL, and
  // #6589's cases above stay exactly as they were: a recognizer tightened until
  // nothing satisfies it is a worse defect than the prose it excluded, because
  // what a permanently red pin gets is loosened.
  battery('…and the PROGRAM word must be unquoted (#10889)');
  assert(
    !invokesScript('echo "node scripts/check-shard-attestation.mjs --verify is how you would check"', '--verify'),
    '#10889: an `echo` QUOTING the invocation is prose — the quoted blob is ONE argument, not a program being run',
  );
  assert(
    !invokesScript("echo 'node scripts/check-shard-attestation.mjs --verify is how you would check'", '--verify'),
    '#10889: …and single quotes word-split no more than double quotes do',
  );
  assert(
    !invokesScript('echo "run node scripts/check-shard-attestation.mjs --verify to reproduce"', '--verify'),
    '#10889: prose WRAPPED AROUND the invocation is still prose',
  );
  // ⚠️ The two `::error::` spellings are pinned together on purpose. The FUSED
  // one was already false before this fix — but only incidentally, because
  // `::error::` runs into the basename and the joined token matches neither
  // `=== SCRIPT_BASENAME` nor `endsWith('/' + SCRIPT_BASENAME)`. The SPACED one
  // is the same annotation, one space different, and it COUNTED. Keeping only
  // the fused case would let the accident stand in for the fix.
  assert(
    !invokesScript('echo "::error::check-shard-attestation.mjs --verify exited 1"', '--verify'),
    '#10889: a `::error::` annotation about this script is not an invocation of it',
  );
  assert(
    !invokesScript('echo "::error:: check-shard-attestation.mjs --verify exited 1"', '--verify'),
    '#10889: …and the same annotation written with a SPACE, which is the spelling that used to count',
  );
  // The `--emit` half of the same question: an attesting shard job is judged by
  // whether its LAST step invokes `--emit`, so prose there is the same silent
  // green one flag over.
  assert(
    !invokesScript('echo "the attestation step runs check-shard-attestation.mjs --emit --job test"', '--emit'),
    '#10889: the same defect on the `--emit` presence question, which decides whether a shard ATTESTS',
  );
  // ⭐ The asymmetry, stated as a fact and not left to the docblock: only the
  // PROGRAM word has to be unquoted. Refusing a quoted ARGUMENT would turn a
  // presence assertion into a false red.
  assert(
    invokesScript('node scripts/check-shard-attestation.mjs "--verify" --gate x', '--verify'),
    '#10889: quoting the ARGUMENT does not un-invoke the script — only the PROGRAM word must be unquoted',
  );
  assert(
    invokesScript("node scripts/check-shard-attestation.mjs '--verify' --gate \"a b\"", '--verify'),
    '#10889: …in either quote style, alongside other quoted arguments',
  );
  assert(
    !invokesScript('echo "scripts/check-shard-attestation.mjs" --verify', '--verify'),
    '#10889: a QUOTED program word is a string being passed to something else — here, to `echo`',
  );
  // The word-splitter itself, at the seam the readings above rest on.
  assert(
    commandWords('echo "a b c" d').map(({ word, quoted }) => `${quoted ? 'Q' : 'U'}:${word}`).join('|') === 'U:echo|Q:a b c|U:d',
    'commandWords: a quoted region is ONE word and is marked as quoted; unquoted words split on whitespace',
  );
  assert(
    invokes('pnpm check:shard-attestation', 'pnpm', 'check:shard-attestation') &&
      !invokes('echo "pnpm check:shard-attestation is wired below"', 'pnpm', 'check:shard-attestation'),
    'invokes: the same reading generalised over any program — this is the seam check-required-contexts imports (#10877/#10889)',
  );

  assert(
    shellCommands('a \\\n  b\n# c\nd; e | f')
      .map((command) => command.split(/\s+/).join(' '))
      .join(' / ') === 'a b / d / e / f',
    'shellCommands: continuations join, comments drop, `;` and `|` split',
  );

  // ── readAttestations over a real directory ───────────────────────────────
  battery('readAttestations over a real directory');
  const dir = mkdtempSync(join(tmpdir(), 'shard-attest-'));
  try {
    assert(readAttestations(join(dir, 'never-created')).present.size === 0, 'a missing download directory is zero credentials, not a crash');
    mkdirSync(join(dir, 'a'), { recursive: true });
    process.env.GITHUB_RUN_ID = '99';
    process.env.GITHUB_RUN_ATTEMPT = '1';
    const argv = process.argv;
    process.argv = ['node', SCRIPT_BASENAME, '--emit', '--job', 'test', '--shard', '2', '--total', '3', '--out', join(dir, 'a')];
    emit();
    process.argv = argv;
    const round = readAttestations(join(dir, 'a'));
    assert(round.present.has('test-2-of-3'), '--emit writes the id the gate looks for');
    assert(round.present.get('test-2-of-3').run_id === '99', '--emit stamps the run id the gate cross-checks');
    writeFileSync(join(dir, 'a', 'test-1-of-3.json'), 'not json');
    assert(readAttestations(join(dir, 'a')).problems.length === 1, 'an unreadable credential is a problem, not a silent skip');

    // ── the static drift guard, over fixture workflows ──────────────────────
    battery('the static drift guard, over fixture workflows');
    const good = readFileSync(join(scriptRepoRoot(), '.github', 'workflows', 'ci.yml'), 'utf8');
    const withWorkflow = async (source) => {
      const root = mkdtempSync(join(tmpdir(), 'shard-attest-wf-'));
      mkdirSync(join(root, '.github', 'workflows'), { recursive: true });
      writeFileSync(join(root, '.github', 'workflows', 'ci.yml'), source);
      try {
        return await scanWorkflow(root);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    };
    /**
     * A mutated ci.yml, with the mutation itself asserted.
     *
     * Every anchor below is a literal lifted out of ci.yml, so any of them can
     * go stale under an unrelated edit. A `String.replace` that matches nothing
     * returns the input unchanged — which would leave each assertion below
     * judging the PRISTINE workflow. The green-expecting ones would then pass
     * for the wrong reason, permanently, and silently. So the no-op is a named
     * failure of its own, and the label says which anchor died.
     */
    const fixture = async (label, mutate) => {
      const source = mutate(good);
      assert(source !== good, `fixture '${label}': its ci.yml anchor no longer matches — the assertion below would judge the pristine workflow`);
      return withWorkflow(source);
    };
    const baseline = await withWorkflow(good);
    assert(baseline.problems.length === 0, 'the checked-in ci.yml passes the static drift guard');
    // The anchor carries the FULL test matrix, closing bracket included, on
    // purpose: the dogfood job below also spells `shard: [1, 2, 3]`, and
    // `String.replace` takes the first match. A short anchor would silently
    // start mutating dogfood's matrix instead — still red, still for a
    // plausible-looking reason, and no longer the assertion written here.
    // Since #26084 the test matrix is planned, and its full roster is the
    // fallback literal after `||`; growing THAT is growing the matrix. The
    // roster is the one the live matrix declares, spelled as ci.yml spells it.
    const liveTest = readShardMatrix(good, 'test');
    const N = liveTest.total;
    const ROSTER = JSON.stringify(liveTest.values).replaceAll(',', ', ');
    assert(liveTest.form === 'planned', `ci.yml's test matrix reads as ${liveTest.form}, not planned — the #26084 anchors below assume the planned shape`);
    const TEST_MATRIX = `shard: \${{ fromJSON(needs.test-plan.outputs.shards || '${ROSTER}') }}`;
    assert((await fixture('grow the matrix', (s) => s.replace(TEST_MATRIX, TEST_MATRIX.replace(`${N}]`, `${N}, ${N + 1}]`)))).problems.some((p) => p.includes(`declares ${N + 1} shard`)), 'growing the matrix without the gate ⇒ red');
    assert((await fixture('shrink the roster', (s) => s.replace(`--leg "test/${N}:`, '--leg "test/2:'))).problems.some((p) => p.includes('expects 2 attestation')), 'shrinking the gate roster without the matrix ⇒ red');
    assert((await fixture('uncounted intruder', (s) => s.replace(/^jobs:$/m, 'jobs:\n  intruder:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node scripts/check-shard-attestation.mjs --emit'))).problems.some((p) => p.includes('no gate counts')), 'an attestation no gate counts ⇒ red');
    assert((await fixture('rename test-gate', (s) => s.replace('  test-gate:', '  test-gate-renamed:'))).problems.some((p) => p.includes("'test-gate'")), 'losing a required-context gate ⇒ red');
    assert((await fixture('typo the artifact name', (s) => s.replace('name: shard-attest-test-', 'name: shard-attest-typo-'))).problems.some((p) => p.includes('cannot count')), 'an artifact name the gate cannot match ⇒ red');
    assert(
      (await fixture('step after the credential', (s) => s.replace('          overwrite: true\n\n  test-gate:', '          overwrite: true\n\n      - name: after the credential\n        run: echo late\n\n  test-gate:'))).problems.some((p) =>
        p.includes('must END with the attestation pair'),
      ),
      'a step appended after the credential ⇒ red',
    );
    assert(
      (await fixture('unmatchable download pattern', (s) => s.replace('          pattern: shard-attest-test-[0-9]*', '          pattern: shard-attest-nothing-*'))).problems.some((p) => p.includes('none of which matches')),
      'a gate whose download pattern cannot match its legs ⇒ red',
    );
    // #31914: Test Core's pattern before the Test UI legs attested. As a
    // prefix it matches `shard-attest-test-ui-*` too, so test-gate would read
    // Test UI's credentials as unexpected on every run where both ran.
    const collided = await fixture('a pattern that reaches another gate', (s) => s.replace('          pattern: shard-attest-test-[0-9]*', '          pattern: shard-attest-test-*'));
    assert(
      collided.problems.some((p) => p.includes("gate 'test-gate'") && p.includes('shard-attest-test-ui-1-of-16') && p.includes("gate 'test-ui-gate' counts")),
      "#31914: a gate whose download pattern also matches another gate's credentials ⇒ red, naming both gates",
    );
    assert(
      (await fixture('a class pattern that misses one shard', (s) => s.replace('          pattern: shard-attest-test-[0-9]*', '          pattern: shard-attest-test-[1-7]*'))).problems.some((p) =>
        p.includes(`'shard-attest-test-8-of-${N}'`),
      ),
      '#31914: every shard of the roster is matched by its expanded name, so a pattern that misses one shard ⇒ red',
    );
    for (const [pattern, name, want] of [
      ['shard-attest-test-*', 'shard-attest-test-ui-3-of-16', true],
      ['shard-attest-test-[0-9]*', 'shard-attest-test-ui-3-of-16', false],
      ['shard-attest-test-[0-9]*', 'shard-attest-test-3-of-8', true],
      ['shard-attest-test-?-of-8', 'shard-attest-test-3-of-8', true],
      ['shard-attest-test-[!0-9]*', 'shard-attest-test-3-of-8', false],
      ['shard-attest-a.b', 'shard-attest-aXb', false],
    ]) {
      assert(artifactPatternMatches(pattern, name) === want, `#31914: download pattern ${pattern} ${want ? 'matches' : 'does not match'} ${name}, as minimatch reads it`);
    }
    const EMIT_GUARD = `      - name: Attest this shard ran and passed\n        if: ${SEED_ONLY_CREDENTIAL_IF}\n        run: |\n          node scripts/check-shard-attestation.mjs --emit \\\n            --job dogfood`;
    const UPLOAD_GUARD = `      - name: Publish this shard's attestation\n        if: ${SEED_ONLY_CREDENTIAL_IF}\n        uses: actions/upload-artifact@`;
    assert(
      (await fixture('if: on the credential step', (s) => s.replace(EMIT_GUARD, EMIT_GUARD.replace(SEED_ONLY_CREDENTIAL_IF, 'always()')))).problems.some((p) => p.includes('guards its attestation steps with an if:')),
      'an `if:` on the credential step ⇒ red (the credential would stop meaning "every earlier step passed")',
    );

    // ── #31519: the borrowed push's two admitted spellings, and only those ──
    battery('#31519 a borrowed push: the gate skip and the seed-only credential guard');
    assert(good.includes(EMIT_GUARD) && good.includes(UPLOAD_GUARD), "#31519: ci.yml's dogfood pair carries the seed-only guard on both steps (the anchors below)");
    assert(
      (await fixture('a seed-only guard on one step only', (s) => s.replace(UPLOAD_GUARD, UPLOAD_GUARD.replace(`        if: ${SEED_ONLY_CREDENTIAL_IF}\n`, '')))).problems.some((p) => p.includes('on BOTH steps')),
      '#31519: the seed-only guard on the credential step but not its upload ⇒ red',
    );
    assert(
      (await fixture('a widened credential guard', (s) => s.replace(EMIT_GUARD, EMIT_GUARD.replace(SEED_ONLY_CREDENTIAL_IF, `${SEED_ONLY_CREDENTIAL_IF} || failure()`)))).problems.some((p) => p.includes('guards its attestation steps with an if:')),
      '#31519: a guard that adds a status function to the credential ⇒ red',
    );
    assert(
      (await fixture('a credential guard on the wrong spelling', (s) => s.replace(EMIT_GUARD, EMIT_GUARD.replace("!= 'true'", "== 'false'")).replace(UPLOAD_GUARD, UPLOAD_GUARD.replace("!= 'true'", "== 'false'")))).problems.some((p) => p.includes('guards its attestation steps with an if:')),
      "#31519: `== 'false'` (an empty output would withhold the credential) ⇒ red",
    );
    assert(
      (await fixture('a seed-only guard without the probe in needs', (s) => s.replace('    needs: [filter, queue-verdict]\n', '    needs: [filter]\n'))).problems.some((p) => p.includes("guards its attestation pair on needs.queue-verdict without listing")),
      '#31519: a credential guard on an output the job cannot read ⇒ red',
    );
    const GATE_IF = `    if: ${BORROWED_PUSH_GATE_IF}\n`;
    assert(good.includes(GATE_IF), "#31519: ci.yml's dogfood-gate carries the borrowed-push if: (the anchor below)");
    assert(
      (await fixture('a gate skipped on any push', (s) => s.replace(GATE_IF, "    if: always() && github.event_name != 'push'\n"))).problems.some((p) => p.includes('is an aggregate gate but its job-level if:')),
      '#31519: a gate skipped on every push, not only a covered one ⇒ red',
    );
    assert(
      (await fixture('a gate under !cancelled() and the probe', (s) => s.replace(GATE_IF, `    if: \${{ !cancelled() && ${SEED_ONLY_CREDENTIAL_IF} }}\n`))).problems.some((p) => p.includes('is an aggregate gate but its job-level if:')),
      '#31519: the borrowed conjunct does not license dropping always() ⇒ red',
    );
    assert(
      (await fixture('a borrowed gate without the probe in needs', (s) => s.replace('    needs: [dogfood, dogfood-verify, dogfood-live-databases, filter, queue-verdict]\n', '    needs: [dogfood, dogfood-verify, dogfood-live-databases, filter]\n'))).problems.some((p) => p.includes("reads needs.queue-verdict in its if: without listing")),
      '#31519: a gate reading an output it cannot see ⇒ red',
    );

    // ── #43281: the draft-held gates ─────────────────────────────────────────
    battery('#43281 the static guard holds a draft-held gate to its if:, its name and the owed flag');
    const heldRed = async (label, from, to, ...needles) => {
      const { problems } = await fixture(label, (s) => s.replace(from, to));
      assert(problems.length === 1 && needles.every((needle) => problems[0].includes(needle)), `#43281: ${label} ⇒ exactly one red naming ${needles.join(' + ')} (got ${JSON.stringify(problems)})`);
    };
    const gateIf = (id) => new RegExp(`(\\n  ${id}:\\n(?:.*\\n)*?    if: ).*\\n`);
    for (const [id, context] of Object.entries(DRAFT_HELD_GATES)) {
      const NAME = `    name: ${draftHeldName(context)}\n`;
      await heldRed(`${id} skips on a draft under the required name`, NAME, `    name: ${context}\n`, `gate '${id}' must be named`, 'counts as PASSED');
      await heldRed(`${id} runs on a draft`, gateIf(id), '$1always()\n', `gate '${id}' must carry the job-level if:`);
    }
    await heldRed('test-gate drops always()', gateIf('test-gate'), '$1${{ !github.event.pull_request.draft }}\n', "gate 'test-gate' must carry the job-level if:");
    await heldRed('another gate takes the draft skip', GATE_IF, `    if: ${DRAFT_HELD_GATE_IF}\n`, "job 'dogfood-gate' is an aggregate gate but its job-level if:");
    await heldRed('test-gate loses --tests-owed', ' \\\n            --tests-owed "$OS_TESTS_OWED"', '', '--tests-owed');
    await heldRed('the owed flag stops reading crosspkg', `          OS_TESTS_OWED: ${TESTS_OWED_EXPRESSION}`, `          OS_TESTS_OWED: \${{ ${TESTS_OWED_EVENTS} && needs.filter.outputs.core != 'false' }}`, '--tests-owed');
    await heldRed('the owed flag leaves the merge queue out', TESTS_OWED_EVENTS, "github.event_name == 'pull_request'", '--tests-owed');

    // ── #26084: the planned matrix and the gate read one expression ─────────
    battery('#26084 the static guard holds the planned matrix and the gate to one expression');
    const GATE_PLAN = `          OS_TEST_PLAN: \${{ needs.test-plan.outputs.shards || '${ROSTER}' }}\n`;
    const planProblem = async (label, mutate, ...needles) => hasPlanProblem(await fixture(label, mutate), ...needles);
    const hasPlanProblem = (result, ...needles) => result.problems.some((p) => needles.every((needle) => p.includes(needle)));
    assert(
      await planProblem('the gate reads another fallback', (s) => s.replace(GATE_PLAN, GATE_PLAN.replace(`, ${N}]`, ']')), 'not the matrix', '#26084'),
      '#26084: a gate roster expression that differs from the matrix by one byte ⇒ red',
    );
    assert(
      await planProblem('the gate loses --planned', (s) => s.replace(' \\\n            --planned "test=$OS_TEST_PLAN"', ''), 'without --planned', '#26084'),
      '#26084: a gate that counts a planned leg against its full 1..N roster ⇒ red',
    );
    assert(
      await planProblem('the gate loses --plan-result', (s) => s.replace(' \\\n            --plan-result "$OS_TEST_PLAN_RESULT"', ''), '--plan-result', '#26084'),
      '#26084: a gate that is not handed the plan result ⇒ red',
    );
    assert(
      await planProblem('the gate loses the plan job from needs', (s) => s.replace('    needs: [test, filter, test-plan]\n', '    needs: [test, filter]\n'), "plan job 'test-plan'", '#26084'),
      '#26084: a gate that cannot read the plan job ⇒ red',
    );
    assert(
      await planProblem('the test job loses the plan job from needs', (s) => s.replace('    needs: [filter, test-plan]\n', '    needs: filter\n'), "does not list 'test-plan'", '#26084'),
      '#26084: a matrix built from a job it does not need ⇒ red',
    );
    assert(
      await planProblem('a fallback that is not 1..N', (s) => s.replace(TEST_MATRIX, TEST_MATRIX.replace('[1, 2, 3', '[1, 3')), 'not the full roster', '#26084'),
      '#26084: a fallback literal that skips a shard ⇒ red',
    );
    assert(
      await planProblem('a planned matrix with no fallback', (s) => s.replace(TEST_MATRIX, 'shard: ${{ fromJSON(needs.test-plan.outputs.shards) }}'), 'fallback literal', '#26084'),
      '#26084: a planned matrix with no full-roster fallback ⇒ red',
    );
    assert(
      await planProblem('--planned on a literal matrix', (s) => s.replace(TEST_MATRIX, `shard: ${ROSTER}`), 'literal list', '#26084'),
      '#26084: --planned beside a literal matrix ⇒ red (nothing to narrow)',
    );
    assert(plannedMatrix("${{ fromJSON(needs.p.outputs.s || '[1, 2]') }}")?.total === 2 && plannedMatrix('[1, 2]') === null, '#26084 plannedMatrix: reads the planned shape, ignores a literal list');
    assert('problem' in (plannedMatrix('${{ fromJSON(steps.x.outputs.y) }}') ?? {}), '#26084 plannedMatrix: any other fromJSON is a problem, never a pass');

    // ── #22606: the cause read's prerequisites, declared where it is needed ──
    battery('#22606 the static guard pins the cause read where the verdict needs it');
    const PERMS_ANCHOR = '      actions: read\n      checks: read\n';
    const TOKEN_LINE = '          GITHUB_TOKEN: ${{ github.token }}\n';
    /**
     * `from` → `to` inside ONE job's block of the workflow, never elsewhere
     * (#22653). Both gates now carry the same permissions lines and the same
     * token line, and `String.replace` takes the FIRST match — which would
     * silently move every dogfood-gate fixture onto test-gate: still red, for
     * the wrong gate. A missing job or anchor returns the source unchanged,
     * which `fixture()` reports as a dead anchor.
     */
    const inJob = (jobId, from, to) => (source) => {
      const header = `\n  ${jobId}:\n`;
      const start = source.indexOf(header);
      if (start === -1) return source;
      const bodyAt = start + header.length;
      const next = source.slice(bodyAt).search(/\n {2}[A-Za-z0-9_-]+:[ \t]*\n/);
      const end = next === -1 ? source.length : bodyAt + next;
      return source.slice(0, start) + source.slice(start, end).replace(from, to) + source.slice(end);
    };
    const hasProblem = (result, ...needles) => result.problems.some((p) => needles.every((needle) => p.includes(needle)));
    const dogfoodNoChecks = await fixture('drop checks: read (dogfood-gate)', inJob('dogfood-gate', PERMS_ANCHOR, '      actions: read\n'));
    assert(hasProblem(dogfoodNoChecks, '#22606', "gate 'dogfood-gate'", 'checks: read'), '#22606: dogfood-gate without checks: read ⇒ red — the annotations read would 403');
    assert(
      !dogfoodNoChecks.problems.some((p) => p.includes("'test-gate'")),
      "#22653: a fixture scoped to dogfood-gate names dogfood-gate only — test-gate's identical lines are not what it mutated",
    );
    assert(
      hasProblem(await fixture('drop actions: read (dogfood-gate)', inJob('dogfood-gate', PERMS_ANCHOR, '      checks: read\n')), '#22606', "gate 'dogfood-gate'", 'actions: read'),
      '#22606: dogfood-gate without actions: read ⇒ red — the jobs list read would 403',
    );
    assert(
      hasProblem(await fixture('an empty permissions block (dogfood-gate)', inJob('dogfood-gate', `      contents: read\n${PERMS_ANCHOR}`, '')), "gate 'dogfood-gate'", 'actions: read'),
      '#22606: a gate whose permissions block grants nothing ⇒ red',
    );
    assert(
      (await fixture('permissions: read-all (dogfood-gate)', inJob('dogfood-gate', `    permissions:\n      contents: read\n${PERMS_ANCHOR}`, '    permissions: read-all\n'))).problems.length === 0,
      '#22606: read-all grants both reads ⇒ green',
    );
    assert(
      hasProblem(await fixture('drop the token (dogfood-gate)', inJob('dogfood-gate', TOKEN_LINE, '')), "gate 'dogfood-gate'", 'GITHUB_TOKEN'),
      '#22606: a verify step without GITHUB_TOKEN in its env ⇒ red',
    );
    assert(
      hasProblem(await fixture('an expression job name', (s) => s.replace('    name: Dogfood Verify CLI\n', '    name: Dogfood Verify CLI (${{ github.event_name }})\n')), '#22606', "job 'dogfood-verify' is named"),
      "#22606: a leg name the runtime cannot read from text ⇒ red — its check run could never be found",
    );

    // ── the emit step's own --total ──────────────────────────────────────────
    battery('the static guard holds the emit --total to the matrix size');
    const SINGLE_LEGS = ['dogfood-verify', 'dogfood-live-databases']; // no matrix
    for (const id of baseline.attesterIds) {
      const size = SINGLE_LEGS.includes(id) ? 1 : shardTotal(good, id);
      const { problems } = await fixture(`${id} emits another --total`, inJob(id, ` --total ${size} `, ` --total ${size + 1} `));
      assert(
        problems.length === 1 && problems[0].includes(`job '${id}' declares ${size} shard(s)`) && problems[0].includes(`--total ${size + 1}`),
        `an emit step of '${id}' whose --total is not its matrix size ⇒ exactly one red, naming both numbers (got ${JSON.stringify(problems)})`,
      );
    }
    assert(['test', 'dogfood', 'test-ui'].every((id) => baseline.attesterIds.includes(id)), 'the loop above covered every sharded job that attests');
    assert(hasProblem(await fixture('dogfood emits no --total', inJob('dogfood', / --total \d+ /, ' ')), "job 'dogfood'", '--total (none)'), 'an emit step with no --total ⇒ red');
    assert(emittedTotal('node scripts/check-shard-attestation.mjs --emit \\\n  --job a --shard 1 --total "6" --out x') === '6', 'emittedTotal reads a continued line and a quoted value');
    assert(emittedTotal('echo --total 4\nnode scripts/check-shard-attestation.mjs --emit --total 6') === '6', "emittedTotal reads the emit command's own --total, not a neighbour's");
    assert(emittedTotal('node scripts/check-shard-attestation.mjs --emit --total=6') === undefined, 'emittedTotal: `--total=6` is no value, as emit() reads none from it');

    // ── #22653: every matrix leg can be asked, so test-gate owes it too ──────
    // A partially attested cancelled matrix asks each unattested shard's own
    // check run for its cause, and a shard's check run is found under the
    // EXPANDED name (`Test Core (3/6)`). So the guard now holds, for every
    // matrix leg as well as for a single leg beside a sibling: the two read
    // permissions, the token in the --verify step, and a `name:` template the
    // text reading expands exactly as the parsed YAML does, shard by shard.
    battery('#22653 the static guard pins the cause read on every matrix leg, test-gate included');
    assert(
      hasProblem(await fixture("test-gate as it stood before #22653 (contents: read only)", inJob('test-gate', `      contents: read\n${PERMS_ANCHOR}`, '      contents: read\n')), '#22653', "gate 'test-gate'", 'actions: read'),
      "#22653: test-gate's pre-#22653 permissions block ⇒ red — every partial supersession would read as unreadable",
    );
    assert(
      hasProblem(await fixture('drop checks: read (test-gate)', inJob('test-gate', PERMS_ANCHOR, '      actions: read\n')), "gate 'test-gate'", 'checks: read'),
      '#22653: test-gate without checks: read ⇒ red — the annotations read would 403',
    );
    assert(
      hasProblem(await fixture('drop actions: read (test-gate)', inJob('test-gate', PERMS_ANCHOR, '      checks: read\n')), "gate 'test-gate'", 'actions: read'),
      '#22653: test-gate without actions: read ⇒ red — the jobs list read would 403',
    );
    assert(
      hasProblem(await fixture('drop the token (test-gate)', inJob('test-gate', TOKEN_LINE, '')), "gate 'test-gate'", 'GITHUB_TOKEN'),
      "#22653: test-gate's verify step without GITHUB_TOKEN ⇒ red",
    );
    const TEST_NAME = `    name: Test Core (\${{ matrix.shard }}/${N})\n`;
    const DOGFOOD_NAME = `    name: Dogfood Regression Gate (\${{ matrix.shard }}/${shardTotal(good, 'dogfood')})\n`;
    assert(
      hasProblem(await fixture('a matrix name without the shard expression', (s) => s.replace(TEST_NAME, '    name: Test Core shards\n')), '#22653', "job 'test' is named"),
      '#22653: a matrix name with no `${{ matrix.shard }}` ⇒ red — the platform would append the values itself, a name the reader cannot rebuild',
    );
    assert(
      hasProblem(await fixture('a matrix name with a second expression', (s) => s.replace(TEST_NAME, TEST_NAME.replace('\n', ' ${{ github.event_name }}\n'))), '#22653', "job 'test' is named"),
      '#22653: any expression besides the shard ⇒ red — the text reading cannot evaluate it',
    );
    assert(
      hasProblem(
        await fixture('the dogfood matrix name on another matrix key', (s) => s.replace(DOGFOOD_NAME, DOGFOOD_NAME.replace('matrix.shard', 'matrix.os'))),
        '#22653',
        "job 'dogfood' is named",
      ),
      "#22653: dogfood's matrix leg is held to the same name rule — it is asked on a partial cancel too",
    );
    assert(
      (await fixture('the matrix name double-quoted', (s) => s.replace(TEST_NAME, `    name: "Test Core (\${{ matrix.shard }}/${N})"\n`))).problems.length === 0,
      '#22653 positive limb: a quoted template reads the same from text and from YAML ⇒ green',
    );
    assert(
      (await fixture('the shard expression without inner spaces', (s) => s.replace(TEST_NAME, TEST_NAME.replace('${{ matrix.shard }}', '${{matrix.shard}}')))).problems.length === 0,
      '#22653 positive limb: `${{matrix.shard}}` is the same expression ⇒ green',
    );
    assert(baseline.problems.length === 0 && baseline.gateIds.includes('test-gate'), '#22653: the checked-in test-gate carries every prerequisite — the baseline is green with it counted as a gate');

    // ── #6589: a shard job is not a gate because a step says `--verify` ──────
    // The classification, asserted as a classification. The measured false red
    // reported neither the classifier nor the flag — it reported that job
    // `test` lacked two properties only an aggregate gate owes, and following
    // that reading means editing the shard job's `if:`, i.e. breaking #3622.
    battery('#6589: a shard job is not a gate because a step says `--verify`');
    assert(
      REQUIRED_GATE_JOBS.every((id) => baseline.gateIds.includes(id)) && baseline.gateIds.length === REQUIRED_GATE_JOBS.length,
      `the real gate invocations, and only those, are classified as gates (${REQUIRED_GATE_JOBS.join(', ')})`,
    );
    assert(baseline.attesterIds.includes('test'), 'the sharded test job is classified as an attester');
    const SHARD_STEP_ANCHOR = "      - name: Compute this shard's package set\n";
    const shardStepProbe = (body) => (s) => s.replace(SHARD_STEP_ANCHOR, `      - name: Probe step (#6589)\n${body}\n${SHARD_STEP_ANCHOR}`);
    const staysAnAttester = async (label, body) => {
      const result = await fixture(label, shardStepProbe(body));
      assert(!result.gateIds.includes('test'), `#6589 '${label}': job 'test' is NOT reclassified as an aggregate gate`);
      assert(result.attesterIds.includes('test'), `#6589 '${label}': job 'test' is still counted as an attester`);
      assert(result.problems.length === 0, `#6589 '${label}': the guard stays green — got ${JSON.stringify(result.problems)}`);
    };
    // The exact edit that was measured red on origin/main: the idiomatic strict
    // ref-existence check, in the step ci.yml routes around with `git cat-file
    // -e` to this day. Whole family: `git show-ref --verify`, `gpg --verify`.
    await staysAnAttester('git rev-parse --verify in a shard step', '        run: git rev-parse --verify "$GITHUB_SHA^{commit}"');
    await staysAnAttester('the flag on another program\'s continuation line', '        run: |\n          git show-ref \\\n            --verify refs/heads/main');
    // The second-order trap, in a fixture: writing DOWN the collision used to
    // re-arm it, because a comment is part of `run:` (#4890's shape). This one
    // spells the whole invocation and must still classify as a shard.
    await staysAnAttester(
      'a comment documenting the invocation',
      '        run: |\n          # node scripts/check-shard-attestation.mjs --verify would have\n          # reclassified this shard job as an aggregate gate (#6589).\n          echo documented',
    );
    // The twin, on the `--emit` side: "publishes an attestation that no gate
    // counts" asked the same co-occurrence question one flag over — a bare
    // `--emit` anywhere in an unclaimed job's `run:` text, script or no script.
    const unclaimedEmitFlag = await fixture('another program\'s --emit flag in an unclaimed job', (s) =>
      s.replace(/^jobs:$/m, 'jobs:\n  bystander:\n    runs-on: ubuntu-latest\n    steps:\n      - run: esbuild src/index.ts --emit\n      - run: echo "see check-shard-attestation.mjs for why this is not an attester"'),
    );
    assert(
      !unclaimedEmitFlag.problems.some((p) => p.includes("'bystander'")),
      '#6589 twin: another program\'s --emit flag is not an unenforced credential — the job is never named',
    );
    assert(unclaimedEmitFlag.problems.length === 0, `#6589 twin: the guard stays green — got ${JSON.stringify(unclaimedEmitFlag.problems)}`);

    // The other direction: a REAL gate invocation must still read as a gate, or
    // the fix has simply turned the guard off. `--verify-nothing` is not the
    // flag, so test-gate stops being one and the required-context check fires.
    const ablated = await fixture('ablate the gate invocation', (s) =>
      s.replace('check-shard-attestation.mjs --verify', 'check-shard-attestation.mjs --verify-nothing'),
    );
    assert(!ablated.gateIds.includes('test-gate'), '#6589 positive limb: a job that no longer INVOKES the script with the flag stops being a gate');
    assert(
      ablated.problems.some((p) => p.includes("job 'test-gate'") && p.includes('#3622')),
      '#6589 positive limb: losing the real gate invocation ⇒ red, naming the branch-protection contract',
    );

    const noFile = mkdtempSync(join(tmpdir(), 'shard-attest-empty-'));
    try {
      assert((await scanWorkflow(noFile)).problems.some((p) => p.includes('does not exist')), '#4690: a missing ci.yml is a failure, never a pass');
      mkdirSync(join(noFile, '.github', 'workflows'), { recursive: true });
      writeFileSync(join(noFile, '.github', 'workflows', 'ci.yml'), 'name: CI\non: push\n');
      assert((await scanWorkflow(noFile)).problems.some((p) => p.includes('no jobs')), '#4690: a workflow with no jobs is a failure, never a pass');
      writeFileSync(join(noFile, '.github', 'workflows', 'ci.yml'), 'jobs: [oops\n  - :\n');
      assert((await scanWorkflow(noFile)).problems.length > 0, '#4690: an unparseable workflow is a failure, never a pass');
    } finally {
      rmSync(noFile, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // ── The floor: every declared battery RAN, and ran its cases (#13489) ───
  //
  // Evaluated after every battery has had its chance and BEFORE the verdict, so
  // the success line below can only be printed by a run in which the set of
  // batteries that registered assertions EQUALS the set declared. A set
  // difference names WHICH battery stopped; a count says only that something did.
  const floorFailure = (message) => {
    failures.push(message);
  };
  const declaredBatteries = Object.keys(SELF_TEST_BATTERIES);
  let floorBreached = false;
  if (declaredBatteries.length < SELF_TEST_BATTERY_FLOOR) {
    floorBreached = true;
    floorFailure(
      `SELF_TEST_BATTERIES declares ${declaredBatteries.length} batteries, below the pinned ` +
        `${SELF_TEST_BATTERY_FLOOR} — a battery deleted from the roster takes its own floor with it.`,
    );
  }
  for (const [name, count] of seen) {
    if (declaredBatteries.includes(name)) continue;
    floorBreached = true;
    floorFailure(
      `self-test battery "${name}" registered ${count} case(s) but is not declared in ` +
        'SELF_TEST_BATTERIES — an assertion attributed to no declared battery is one nothing floors.',
    );
  }
  for (const name of declaredBatteries) {
    const count = seen.get(name) ?? 0;
    if (count >= SELF_TEST_BATTERIES[name]) continue;
    floorBreached = true;
    floorFailure(
      count === 0
        ? `self-test battery "${name}" DID NOT RUN — 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned. ` +
          'The verdict below would have claimed those cases hold.'
        : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of ` +
          `${SELF_TEST_BATTERIES[name]} — cases that used to run no longer do.`,
    );
  }
  if (floorBreached) {
    floorFailure(
      'A battery at or below its floor means cases STOPPED RUNNING — the battery is the bug, not the ' +
        'number. Find what stopped registering (an early return, a deleted block, a guard that now ' +
        'skips) and restore it.',
    );
  }
  if (failures.length > 0) {
    console.error(`✗ check-shard-attestation --self-test -- ${failures.length} failure(s)\n`);
    for (const failure of failures) console.error(`  • ${failure}`);
    process.exit(1);
  }
  console.log(
    `✓ check-shard-attestation --self-test: ${checked} assertions (dominance experiment + both #6082 counter-examples + the #4928 guard + the #6589 classifier pins + the #10889 quoting pins + the #11998 attempt-scoping sequence + the #16157 partial-cancellation split + the #22606 single-leg cancel cause + the #22653 per-shard cancel cause on a partial matrix).`,
  );

  return SELF_TEST_VERDICT;
}

// Exports bindings, so an import for those exports alone must run nothing (#10667).
const invokedDirectly = isEntrypoint(import.meta.url);

if (!invokedDirectly) {
  // imported as a module — expose the exports and do nothing else
} else if (process.argv.includes('--self-test')) {
  if ((await selfTest()) !== SELF_TEST_VERDICT) {
    console.error(
      '\n✗ check-shard-attestation self-test: selfTest() returned without reaching its verdict,\n'
        + 'so no success line was printed. Exiting 0 here would report a self-test\n'
        + 'that never finished as a self-test that passed.\n',
    );
    process.exit(1);
  }
} else if (process.argv.includes('--emit')) {
  emit();
} else if (process.argv.includes('--verify')) {
  await verify();
} else {
  await main();
}
