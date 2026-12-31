#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * release-verify-npm -- after `changeset publish`, prove EVERY published
 * package is readable on npm, and keep failing closed when one is not.
 *
 *   node scripts/release-verify-npm.mjs              # from release.yml
 *   node scripts/release-verify-npm.mjs --self-test  # verify this logic
 *   node scripts/release-verify-npm.mjs --dry-run    # print the target set only
 *   RELEASE_VERSION=V node scripts/release-verify-npm.mjs --probe [--root DIR]
 *                                                    # one read, no waiting: is
 *                                                    # the whole group on npm?
 *   node scripts/release-verify-npm.mjs --start-npm-record   # release-publish.sh:
 *                                                    # empty the record dir, print it
 *   node scripts/release-verify-npm.mjs --npm-answers        # release-publish.sh:
 *                                                    # npm's answer per package
 *
 * ## The two defects this replaces (#15321)
 *
 * The last thing the `publish` job used to do was one `npm view`:
 *
 *     if ! npm view "@objectstack/cli@$VERSION" version >/dev/null 2>&1; then
 *       echo "publish ran but @objectstack/cli@$VERSION is still not on npm"
 *       exit 1
 *     fi
 *
 * On the 17.3.0 release (run 8330, job 100996109699) that step exited 1 on a
 * release that had succeeded COMPLETELY -- all 69 packages were on npm, checked
 * one by one afterwards.
 *
 * **① It raced the registry.** npm committed `@objectstack/cli@17.3.0` at
 * 10:53:25.108Z; the check read at 10:53:32, seven seconds later, and got an
 * absence. npm's write path and its CDN-fronted read path are eventually
 * consistent, and seven seconds is well inside that window. One shot,
 * immediately after a 69-package burst, makes every release a bet on how fast
 * the read path settles.
 *
 * **② It looked at 1 package of 69.** The one thing it verified was
 * `@objectstack/cli`. Had a package genuinely failed to publish, this step
 * could not have seen it -- and the false red on `cli` would have MASKED it.
 * That is the more expensive half: it is the case the step exists for. Measured
 * on the same release, `@objectstack/runtime` did not commit until 11:00:32, so
 * between 10:53 and 11:00 the fixed group really was partially readable and
 * nothing was looking.
 *
 * ## Where the retry budget comes from
 *
 * Not a guess -- npm's own `time` field, read on the releases that set it. The
 * spread runs from the FIRST read (when this verification starts) to the LAST
 * package npm commits, and the budget is that spread times one margin.
 *
 * **17.3.0** (run 8330, job 100996109699). The burst took ~8 minutes to commit
 * end to end, and the spread from the first read (`cli`, 10:53:25) to the last
 * commit (`runtime`, 11:00:32) is 7m07s. The budget was set at 15 minutes: a
 * little over twice the observed spread (900 s / 427 s = 2.11x), because burst
 * latency scales with whatever else the registry is absorbing and the cost of
 * being wrong in the short direction is a false red on a good release.
 *
 * **18.0.0** (run 39421537775, job 118624531794) is the first reading past it.
 * Verification started at 12:41:37Z and spent its 900 s over 19 rounds; the
 * step ended red at 12:57:38Z with 1 of 73 packages unread,
 * `@objectstack/console`, whose npm `time` is 12:57:59.327Z -- 21 s later, and
 * 16m22s after the first read. All 73 were on npm; the false red skipped that
 * job's GitHub Releases, its ADR-0087 D4 asset and the runtime image. Same
 * margin, new spread: 982 s x 2.11 = 34m30s, so `RETRY_BUDGET_MS` is 35
 * minutes (2.14x the 18.0.0 spread).
 *
 * It is ONE number for the whole group, not an allowance per package scaled by
 * its size, because size did not predict which package settled last. On
 * 18.0.0 `console`'s packed tarball is 9,399,458 bytes (36 MB unpacked) and
 * `spec`'s is 42,118,133 bytes (193 MB unpacked), yet `spec` was readable at
 * +10m04s, six minutes before `console`. On 17.5.0 the order was the other way
 * round (`console` 08:05:24Z, `spec` last at 08:09:33Z), and on 17.3.0 the
 * last package was `runtime`. Scaled by size, the slowest package of 18.0.0
 * would have drawn a SMALLER allowance than one that settled six minutes before
 * it -- and the allowance would need the size of a package the registry cannot
 * serve yet.
 *
 * The budget is a CEILING, not a wait: the loop returns on the first round
 * that finds the last target, so a good publish pays only its own settle time
 * (18.0.0, replayed on this schedule, goes green at +17m15s -- battery 14).
 * Only a GENUINELY broken publish spends all 35 minutes before it is reported.
 * Whoever raises it re-checks the caller: the publish job's `timeout-minutes:
 * 120` in release.yml bounds this step together with everything before it
 * (17m23s on 18.0.0, build included), and that 120 was set from the sum of the
 * job's step ceilings, this 35-minute budget among them. Raising the budget
 * means re-checking that sum: a job timeout here kills a publish half done.
 *
 * **18.0.0, 18.1.0 and 18.2.0, per package (#26558).** Read off npm's `time`
 * for every package tag of each version. T0 is the instant `changeset publish`
 * had every upload back: the tagger date of its annotated tags, which it
 * creates only after the last `pnpm publish` returns (18.0.0: 12:41:28Z, nine
 * seconds before this verification's first read at 12:41:37Z). Lag is npm's
 * `time` minus T0; a negative lag committed while other uploads were still
 * running.
 *
 *     version  pkgs  T0 (tagger)  first   p50     p90     slowest three
 *     18.0.0    73   12:41:28Z    -0m56s  +1m22s  +3m52s  spec +10m13s, verify +11m09s,
 *                                                         @objectstack/console +16m31s
 *     18.1.0    73   09:02:22Z    -0m29s  +0m48s  +2m53s  skills +4m07s,
 *                                                         @objectstack/console +6m14s, spec +9m34s
 *     18.2.0   110   06:16:43Z    -0m47s  +1m13s  +3m18s  plugin-ai +5m45s,
 *                                                         @objectstack/console +8m36s,
 *                                                         @object-ui/console +54m22s
 *
 * (18.0.0's +16m31s is the +16m22s above measured from T0 instead of from the
 * first read.) The budget stays at 35 minutes, on that table. The p90 of every
 * release is under 4 minutes, and every package of the three but one is
 * readable inside 17. The
 * 18.2.0 tail is one package, 3.3 times the next-worst spread of the three
 * releases; giving it the 2.11x margin would mean a 115-minute step inside the
 * job's 120-minute ceiling, which also has to hold the build, and would make
 * every genuinely lost package cost two hours before it is named. A longer wait
 * was not the defect. The log said "not on the registry" for a package npm had
 * accepted, which reads the same as a lost one. The next section fixes that,
 * and a tail like 18.2.0's now reads as registry lag, still red.
 *
 * ## Telling lag from loss: npm's own answer, per package (#26558)
 *
 * `changeset publish` (@changesets/cli 3.0.3, `dist/getPublishPlan.mjs`, its
 * pnpm branch) counts a package as published when `pnpm publish` exits 0 and
 * keeps none of its output. pnpm 10 hands the upload itself to `npm publish`
 * (`runNpm(["publish", "--ignore-scripts", TARBALL, …])`), and npm writes a
 * debug log of every run whatever its console level: the argv naming the
 * tarball, `http fetch PUT STATUS URL Nms` for the upload, `error code …` and
 * `verbose exit N`. `release-publish.sh` points npm's `logs-dir` at
 * `npmRecordDir()` (under `$RUNNER_TEMP`, emptied first by
 * `--start-npm-record`) and lifts `logs-max` off its default of 10, so every
 * npm run of the publish leaves its log there. It then prints `--npm-answers`,
 * one line per package, inside a collapsed group with a count line under it.
 *
 * When a package is still unreadable after the budget, the failure text says
 * what npm answered for it:
 *
 *   accepted   PUT 2xx. Registry lag, not loss: still red, nothing to
 *              republish; re-read with `--probe` and backfill once it answers
 *              `published`.
 *   refused    PUT non-2xx, with npm's code and summary. A failed publish.
 *   not-sent   npm exited before sending the upload. A failed publish.
 *   no-upload  no publish of it ran in this run.
 *   (no record) the record is missing or unreadable; the text says lag cannot
 *              be told from loss.
 *
 * Every case except `accepted` keeps the `force: true` repair text. ⛔ The
 * record never decides the verdict. It is read only after the loop has failed,
 * and only to say which kind of red this is; the exit code is 1 for all of
 * them. The record is not the publisher's stdout either (rejected in the next
 * section): the target set still comes from the workspace, and a record that
 * yields nothing makes every missing package read "no upload", never green.
 *
 * Battery 15 pins the parse on npm's real log. It runs the real `pnpm publish`
 * (through to `npm publish`, as changesets calls it) against a stub registry
 * on 127.0.0.1, so if npm changes its log format the self-test goes red and
 * the release log does not quietly lose this information. Its first case
 * asserts that the pnpm it ran IS the repo's `packageManager` pin: on a runner
 * `pnpm` is a Corepack shim, and a fixture without the pin, in an env without
 * `COREPACK_HOME`, made Corepack fetch `pnpm/latest` instead, so the upload
 * never reached npm. Battery 16 runs `release-publish.sh` itself with a stub
 * `changeset` and `git`.
 *
 * ## ⛔ It still fails CLOSED, and that is the whole point
 *
 * The retry absorbs LATENCY, never absence. A package still missing when the
 * budget is exhausted exits non-zero, named. So does a registry that could not
 * be read at all: "we could not tell" is not "it is there". There is no
 * `|| true` here, no downgrade to a warning, and no path that reports success
 * without having read every target.
 *
 * The vacuity direction is guarded too: an EMPTY target set is a hard failure,
 * not a green run of zero checks. "Everything published is readable" is worth
 * nothing when the derivation quietly yields nothing, and that fixed point --
 * an empty finding set -- is this repo's standing failure shape.
 *
 * ## Why the target set is DERIVED from the workspace
 *
 * The set is every non-private workspace package, each at the version its own
 * manifest declares. Never a transcribed list: this repo has 69 publishable
 * packages today and the count moves.
 *
 * The alternative source is `changeset publish`'s stdout. It was rejected on
 * the direction it fails in. Parsing the publisher's own report is
 * self-referential -- if the publish died early, printed nothing, or changed
 * its output format, the parse yields an EMPTY set and the verification passes
 * having checked nothing. That is the silent-success direction, and it is
 * exactly the class of bug this card is about.
 *
 * The workspace derivation is independent of the publish's belief: it is the
 * set that OUGHT to be on npm, computed from the tree the guard step already
 * proved matches `github.sha`. Its failure direction is loud. If it ever
 * OVER-selects -- a package the publish deliberately skipped -- the run goes
 * red naming that package, which is noticed within one release. It cannot
 * UNDER-select against `changeset publish`, whose own publishable set is the
 * same workspace filter: a package outside the workspace is not something this
 * repo can publish at all.
 *
 * Two gates keep the derivation honest, and neither is this one:
 *   - `scripts/check-changeset-fixed.mjs` (run by this same job, before the
 *     build) asserts every non-private workspace package is in the Changesets
 *     `fixed` group, so the set and the lockstep group cannot diverge.
 *   - `.changeset/config.json` `ignore` is empty, and a package this repo does
 *     NOT publish is marked `private: true` in its own manifest -- the filter
 *     below reads exactly that field. A future non-empty `ignore` would make
 *     this over-select; that shows up as a named red, not as a silent pass.
 *
 * ## Reading the registry
 *
 * The probe is the abbreviated packument -- `application/vnd.npm.install-v1+json`
 * against `<registry>/<name>` -- and asks whether the version key is present.
 * That is semantically what `npm view <pkg>@<version> version` does and it hits
 * the same CDN-fronted read path, so the thing being measured is the thing
 * consumers see. It is one HTTP request rather than an npm subprocess, which is
 * what makes checking 69 of them affordable.
 *
 * Probes run SEQUENTIALLY. #2191 is this repo's standing lesson about bursts of
 * concurrent requests against a shared backend, and the cost here is small:
 * only the first round probes the whole set, and every later round probes just
 * the packages still missing.
 *
 * ## `--probe` — the same question BEFORE anyone waits for the answer (#20627)
 *
 * `release.yml`'s `release-integrity` audit repairs an already-published
 * release: it backfills the GitHub Releases, the ADR-0087 D4 asset and the
 * runtime image. It used to read "already published" off the
 * `@objectstack/cli` canary alone, which is the defect ② above in a second
 * place. A publish commits the group over minutes and `cli` is not the last:
 * npm's own `time` field on 17.5.0 has the first package at 07:54:59.851Z,
 * `cli` at 07:58:57.256Z, `console` at 08:05:24.355Z and `spec`, last, at
 * 08:09:33.521Z. A landing audited at 08:05:53Z read `cli`, backfilled, and its
 * image build went red installing a group npm did not have yet.
 *
 * So "published" has ONE definition, this file's: every package of the derived
 * target set is readable at its own manifest's version. `--probe` asks it with
 * the same derivation, the same refusals and the same `verifyAllPublished`, in
 * ONE round (a budget of 0 — the parameter battery 2 already drives) and prints
 * one JSON line: `state` is `published`, `unpublished` (some package is
 * definitively absent) or `unknown` (nothing is absent, but a read failed).
 * One round, not the verifier's whole backoff budget, because the direction of error is
 * the safe one: a cold read answers `unpublished` and the backfill waits for
 * the next landing, while a false `published` is impossible — every package
 * has to answer present. The exit status is 0 for all three answers; it is
 * non-zero only when there is no answer (a target set this file refuses, an
 * unreadable workspace, or no RELEASE_VERSION to hold the anchor to).
 *
 * `--root` names the workspace the set is derived from. The audit passes the
 * VERSION COMMIT's tree, because that is the tree the publish job checked out
 * and ran this file over: a later landing's tree can carry a package no
 * release of this version contains, which would read as absent forever.
 *
 * The self-test's battery 12 runs the audit step itself — its text, read out of
 * `.github/workflows/release.yml` — against a throwaway repository, a stub
 * registry, a stub Actions API (the audit asks whether the version's publish,
 * or its publishing run's image build, is in flight in another run before it
 * backfills any Release or requests the image) and stub
 * `npm` / `gh` / `curl`, so the wiring is pinned where it lives rather than
 * described here.
 *
 * Battery 13 pins WHICH TREE that backfill builds from (#20982). The audit runs
 * on `github.sha`, the head of whichever push is audited, while the publish job
 * builds the version commit. Battery 13 runs the audit step, then the
 * job's three backfill steps, then the publish job's own D4 step, all from
 * their text in `release.yml`, with each step's `env:` read from there too.
 * The fixture has a landing that moved `packages/spec/src` after the version
 * commit. It asserts that the attached `spec-changes.json` is byte-identical to
 * the publish job's, and that every Release is created at the version commit.
 * Each backfill step must also refuse a tree that is not at the version commit.
 */

import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntrypoint } from './invoked-as.mjs';
import { listWorkspacePackages } from './release-github-releases.mjs';

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));

/** The workflow whose audit step battery 12 runs. Read by the self-test only. */
const RELEASE_WORKFLOW = resolve(SCRIPTS_DIR, '..', '.github/workflows/release.yml');

/** The step in `release-integrity` that reads npm and decides every backfill. */
const AUDIT_STEP_NAME = 'Audit the release that main actually carries';

// ── The self-test's own battery roster and floor (#13489) ──────────────────
//
// `failures.length === 0` as a self-test's only success condition makes "every
// case held" and "the cases never ran" print the same line -- which is the same
// class of defect as the one this script fixes, so it is closed here the way
// PR #13487 validated on check-doc-authoring: what is pinned is the registered
// NAMES, not a number. Every section opens with `battery('<name>')`, every
// assertion is attributed to the battery most recently opened, and the floor
// requires the OPENED set to equal the DECLARED set with each battery at or
// above its own count.
//
// ⛔ A pinned TOTAL is not the repair: a battery dropping from 9 cases to 3
// keeps a total "right" the moment a sibling grows. A set difference says WHICH
// battery stopped; a count says only that something did.
//
// The counts are a FLOOR, not an equality -- adding cases is ordinary work and
// must not red. A battery BELOW its floor means cases stopped running; the
// remedy is to find what stopped registering.
const SELF_TEST_BATTERIES = Object.freeze({
  '1. The backoff schedule is bounded and spends its whole budget': 10,
  '2. The #15321 false red: a cold read seven seconds after the commit': 6,
  '3. The masked defect: runtime never lands, and cli is fine': 6,
  '4. Absence after the budget is a HARD failure, never softened': 5,
  '5. An unreadable registry is a failure, not a pass': 4,
  '6. Targets are derived, and an empty derivation is refused': 7,
  '7. The failure text names what is absent, and only that': 6,
  '8. The registry probe: present, absent, and unreadable': 6,
  '9. The job summary is written SYNCHRONOUSLY, before process.exit': 4,
  '10. The probe: the whole group in one read, three answers': 9,
  '11. The 17.5.0 publish window, replayed on npm\'s own clock': 7,
  '12. The audit step backfills only a version whose whole group is on npm, and no publish or image build of it is in flight': 44,
  '13. The backfill builds from the version commit\'s tree, as the publish does': 15,
  '14. The 18.0.0 publish window: console readable at +16m22s, past the old 900 s': 14,
  '15. Lag or loss: npm\'s own answer per package, parsed from its real log': 26,
  '16. release-publish.sh keeps npm\'s record, prints it, and still pushes tags only after a clean publish': 12,
});

// DELETING an entry silences that battery's floor exactly as effectively as
// zeroing it, so the roster's own size is pinned too.
const SELF_TEST_BATTERY_FLOOR = 16;

// The key an assertion is filed under when no battery is open. It is not a
// declared battery, so it reds by the same set difference rather than silently
// inflating whichever battery happened to run last.
const UNATTRIBUTED_BATTERY = '(no battery open)';

/** Cases registered per battery: `battery()` opens one, `registerCase()` files into it. */
const batteryCases = new Map();
let openBattery = null;

/** Open a battery. Every assertion after this line is attributed to it. */
function battery(name) {
  openBattery = name;
}

/** Called by the self-test's own assertion sink, once per assertion. */
function registerCase() {
  const name = openBattery ?? UNATTRIBUTED_BATTERY;
  batteryCases.set(name, (batteryCases.get(name) ?? 0) + 1);
}

/**
 * The floor: every declared battery RAN, and ran its cases (#13489).
 *
 * Evaluated after every battery has had its chance and BEFORE the verdict, so
 * the success line can only be printed by a run in which the set of batteries
 * that registered assertions EQUALS the set declared.
 */
function batteryFloorFailures() {
  const declared = Object.keys(SELF_TEST_BATTERIES);
  const problems = [];
  if (declared.length < SELF_TEST_BATTERY_FLOOR) {
    problems.push(
      `SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned `
        + `${SELF_TEST_BATTERY_FLOOR} — a battery deleted from the roster takes its own floor with it.`,
    );
  }
  for (const [name, count] of batteryCases) {
    if (declared.includes(name)) continue;
    problems.push(
      `self-test battery "${name}" registered ${count} case(s) but is not declared in `
        + 'SELF_TEST_BATTERIES — an assertion attributed to no declared battery is one nothing floors.',
    );
  }
  for (const name of declared) {
    const count = batteryCases.get(name) ?? 0;
    if (count >= SELF_TEST_BATTERIES[name]) continue;
    problems.push(
      count === 0
        ? `self-test battery "${name}" DID NOT RUN — 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned. `
          + 'The verdict below would have claimed those cases hold.'
        : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of `
          + `${SELF_TEST_BATTERIES[name]} — cases that used to run no longer do.`,
    );
  }
  if (problems.length) {
    problems.push(
      'A battery at or below its floor means cases STOPPED RUNNING — the battery is the bug, not the '
        + 'number. Find what stopped registering (an early return, a deleted block, a guard that now '
        + 'skips) and restore it.',
    );
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * See "Where the retry budget comes from" in the header — spreads of 7m07s
 * (17.3.0) and 16m22s (18.0.0) observed; 35m budgeted, the 17.3.0 margin over 18.0.0.
 */
export const RETRY_BUDGET_MS = 35 * 60 * 1000;

/** First wait after the first round comes back short. */
export const FIRST_DELAY_MS = 5 * 1000;

/** The backoff never waits longer than this between rounds. */
export const CAP_DELAY_MS = 60 * 1000;

/** Per-request ceiling, so one hung socket cannot eat the whole budget. */
export const REQUEST_TIMEOUT_MS = 15 * 1000;

const DEFAULT_REGISTRY = 'https://registry.npmjs.org';
const USER_AGENT = 'objectstack-release-verify-npm';

/**
 * The package whose presence in the derived set is asserted before any probing.
 *
 * Not a transcribed list and not a count — one anchor whose absence means the
 * derivation broke rather than that the workspace shrank. `@objectstack/cli` is
 * the package `release-integrity` audits, the one the approval screen names,
 * and the one the guard step reads out of the object database, so a target set
 * that does not contain it is not describing this release.
 */
export const ANCHOR_PACKAGE = '@objectstack/cli';

/** A registry read did not produce an answer. Never green, never a clean red. */
export class RegistryUnreadable extends Error {}

/** The reason a target carries when the registry answered and the version is not there. */
export const NOT_ON_REGISTRY = 'not on the registry';

// ---------------------------------------------------------------------------
// The backoff schedule
// ---------------------------------------------------------------------------

/**
 * The waits between probing rounds, in order, summing to exactly `budgetMs`.
 *
 * Exponential from `firstMs`, capped at `capMs`, with the final wait truncated
 * so the schedule never overspends. A budget of 0 yields no waits at all, which
 * is the SHAPE THE OLD STEP HAD: one round, then a verdict. The self-test drives
 * the #15321 repro through exactly that, so the old behaviour is a parameter of
 * this code rather than a second implementation nothing holds to it.
 *
 * @param {number} budgetMs
 * @param {{ firstMs?: number, capMs?: number }} [options]
 * @returns {number[]}
 */
export function backoffDelays(budgetMs, { firstMs = FIRST_DELAY_MS, capMs = CAP_DELAY_MS } = {}) {
  const delays = [];
  let next = firstMs;
  let spent = 0;
  while (spent < budgetMs) {
    const delay = Math.min(next, capMs, budgetMs - spent);
    if (delay <= 0) break;
    delays.push(delay);
    spent += delay;
    next = Math.min(next * 2, capMs);
  }
  return delays;
}

// ---------------------------------------------------------------------------
// The target set
// ---------------------------------------------------------------------------

/**
 * Every package this release owes the registry, at the version its own manifest
 * declares.
 *
 * Membership comes from `listWorkspacePackages` in
 * `scripts/release-github-releases.mjs` — the release lane's existing answer to
 * "which packages are publishable", itself built on
 * `scripts/workspace-enumerator.mjs`, this repo's one parse of
 * `pnpm-workspace.yaml`. Reusing it rather than writing a fourth private copy
 * of `manifest.private !== true` is the point: two release-lane scripts
 * disagreeing about which packages a release contains is its own defect.
 *
 * The version is read PER PACKAGE rather than assumed from one release number.
 * The Changesets `fixed` group makes those equal today and
 * `check-changeset-fixed.mjs` keeps it that way, so this is not a disagreement
 * with that invariant — it is a derivation that does not depend on it.
 *
 * @param {Map<string, { name: string; version: string; dir: string }>} packages
 * @returns {{ name: string; version: string }[]} sorted by name
 */
export function resolveVerificationTargets(packages) {
  const targets = [];
  for (const pkg of packages.values()) {
    if (!pkg || !pkg.name) continue;
    targets.push({ name: pkg.name, version: pkg.version });
  }
  return targets.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Refuse a target set that cannot mean what a green run would claim.
 *
 * Returns the problems; empty means the set is usable. Both legs are vacuity
 * guards, not sanity theatre: an empty set makes "everything is readable" a
 * true statement about nothing, and a set missing a version cannot be probed at
 * all — reporting either as a pass is the failure mode this script exists to
 * remove.
 *
 * @param {{ name: string; version: string }[]} targets
 * @param {{ anchor?: string, releaseVersion?: string }} [options]
 * @returns {string[]}
 */
export function targetSetProblems(targets, { anchor = ANCHOR_PACKAGE, releaseVersion } = {}) {
  const problems = [];
  if (!Array.isArray(targets) || targets.length === 0) {
    problems.push(
      'the publishable-package derivation produced NO targets. Verifying zero packages would report '
        + '"every published package is on npm" having read nothing — refusing to pass vacuously.',
    );
    return problems;
  }
  for (const target of targets) {
    if (!target.version) {
      problems.push(`${target.name} declares no version in its manifest, so there is nothing to look up on npm.`);
    }
  }
  const anchored = targets.find((t) => t.name === anchor);
  if (!anchored) {
    problems.push(
      `${anchor} is not in the derived target set. It is the package this workflow audits, names on the `
        + 'approval screen and reads out of the object database, so a set without it is not describing '
        + 'this release — the derivation is broken, not the workspace.',
    );
  } else if (releaseVersion && anchored.version !== releaseVersion) {
    problems.push(
      `${anchor} carries ${anchored.version} in the workspace but this run was approved for `
        + `${releaseVersion}. Refusing to report on a version nobody approved.`,
    );
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Reading the registry
// ---------------------------------------------------------------------------

/**
 * Is `version` of `name` readable on the registry right now?
 *
 * Resolves `true` / `false`; THROWS `RegistryUnreadable` when the registry did
 * not answer. The three outcomes are kept apart on purpose — "absent" and
 * "could not ask" are both non-green, but only one of them names a package the
 * repair dispatch can act on.
 *
 * @param {string} name
 * @param {string} version
 * @param {{ registry?: string, fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 * @returns {Promise<boolean>}
 */
export async function probeVersion(name, version, options = {}) {
  const {
    registry = process.env.npm_config_registry || process.env.NPM_CONFIG_REGISTRY || DEFAULT_REGISTRY,
    fetchImpl = fetch,
    timeoutMs = REQUEST_TIMEOUT_MS,
  } = options;
  const url = `${registry.replace(/\/$/, '')}/${name.replace('/', '%2F')}`;
  let res;
  try {
    res = await fetchImpl(url, {
      headers: {
        // The abbreviated packument: every published version key and the
        // dist-tags, at a fraction of the full document's size.
        Accept: 'application/vnd.npm.install-v1+json',
        'User-Agent': USER_AGENT,
        // Ask the CDN for a revalidated copy. It is not a guarantee — the whole
        // premise here is that the read path settles on its own schedule — but
        // a request that does NOT ask has strictly worse odds each round.
        'Cache-Control': 'no-cache',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new RegistryUnreadable(`GET ${url} — ${err.message}`);
  }
  // A package with no versions at all 404s. That is an ABSENCE, not an
  // unreadable registry: it is precisely the answer "this is not published yet".
  if (res.status === 404) return false;
  if (!res.ok) throw new RegistryUnreadable(`GET ${url} → HTTP ${res.status}`);
  let body;
  try {
    body = await res.json();
  } catch (err) {
    throw new RegistryUnreadable(`GET ${url} → response was not JSON (${err.message})`);
  }
  if (!body || typeof body !== 'object' || typeof body.versions !== 'object' || body.versions === null) {
    throw new RegistryUnreadable(`GET ${url} → no 'versions' map in the response`);
  }
  return Object.prototype.hasOwnProperty.call(body.versions, version);
}

// ---------------------------------------------------------------------------
// npm's own answer, per package — the publish record (see the header)
// ---------------------------------------------------------------------------

/** The record directory's name under the job's temp dir. One spelling, read by both scripts. */
export const NPM_RECORD_DIRNAME = 'objectstack-release-npm-record';

/**
 * Where `release-publish.sh` keeps npm's debug log of every `npm` run the
 * publish makes, and where this verifier reads them back.
 *
 * `RUNNER_TEMP` is per job and emptied after it, so a record can never be read
 * by a later run; the shell script asks this function (`--start-npm-record`)
 * rather than spelling the path a second time.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function npmRecordDir(env = process.env) {
  return join(env.RUNNER_TEMP || tmpdir(), NPM_RECORD_DIRNAME);
}

/**
 * The tarball file name `pnpm pack` and `npm pack` give `name@version`: the
 * scope's `@` dropped and its `/` turned into `-`. It is how one npm log is
 * matched to one target — the `publish` argv names the tarball.
 *
 * @param {string} name
 * @param {string} version
 * @returns {string}
 */
export function tarballName(name, version) {
  return `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
}

/** npm's log-file name carries its run's start instant with `:` and `.` turned into `_`. */
function logStartedAt(file) {
  const m = /^(\d{4}-\d\d-\d\dT\d\d)_(\d\d)_(\d\d)_(\d{3})Z-debug-\d+\.log$/.exec(file);
  return m ? `${m[1]}:${m[2]}:${m[3]}.${m[4]}Z` : null;
}

/**
 * A text from npm's log that is printed into the Actions log. npm already
 * strips credentials from what it logs; this drops anything shaped like one
 * anyway, and bounds the length.
 */
function scrubNpmText(text) {
  return String(text)
    .replace(/\b(_authToken|_auth|_password|token)=\S+/gi, '$1=(redacted)')
    .replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, '//(redacted)@')
    .slice(0, 240);
}

/**
 * Parse ONE npm debug log (every part of one run, joined) into what npm
 * answered. Returns null for a run that is not a `publish` of a tarball.
 *
 *   accepted   npm sent the upload and the registry answered 2xx
 *   refused    npm sent the upload and the registry answered anything else
 *   not-sent   npm exited without sending it (auth, a bad tarball, …)
 *   ambiguous  two npm runs wrote into this one file (they started in the same
 *              millisecond), so its lines cannot be told apart
 *
 * @param {string} text
 * @returns {null | { tarball: string, tarballs?: string[], state: string, status?: number,
 *                    ms?: number, exit?: number, code?: string, summary?: string }}
 */
export function parseNpmPublishLog(text) {
  const lines = String(text).split('\n');
  const argvLines = lines.filter((l) => /^\d+ verbose argv /.test(l));
  // The tarball each `publish` run in this file names (a file holds one run,
  // unless two npm processes started in the same millisecond).
  const published = argvLines.flatMap((line) => {
    const argv = [...line.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => {
      try {
        return JSON.parse(`"${m[1]}"`);
      } catch {
        return m[1];
      }
    });
    const tarball = argv[0] === 'publish' ? argv.slice(1).find((a) => /\.(tgz|tar\.gz)$/.test(a)) : undefined;
    return tarball ? [tarball.split(/[\\/]/).pop()] : [];
  });
  if (published.length === 0) return null;
  const base = published[0];
  if (argvLines.length > 1 || lines.filter((l) => /^0 verbose cli /.test(l)).length > 1) {
    return { tarball: base, tarballs: published, state: 'ambiguous' };
  }

  let put = null;
  let exit;
  let code;
  let summary;
  for (const line of lines) {
    const p = /^\d+ http fetch PUT (\d{3}) \S+ (\d+)ms/.exec(line);
    if (p) put = { status: Number(p[1]), ms: Number(p[2]) };
    const e = /^\d+ verbose exit (-?\d+)/.exec(line);
    if (e) exit = Number(e[1]);
    const c = /^\d+ error code (\S+)/.exec(line);
    if (c && code === undefined) code = c[1];
    const s = /^\d+ error (.+)$/.exec(line);
    if (s && summary === undefined && !/^code /.test(s[1]) && !/^A complete log/.test(s[1])) summary = scrubNpmText(s[1]);
  }
  const extra = { ...(exit === undefined ? {} : { exit }), ...(code ? { code } : {}), ...(summary ? { summary } : {}) };
  if (put) return { tarball: base, state: put.status >= 200 && put.status < 300 ? 'accepted' : 'refused', ...put, ...extra };
  return { tarball: base, state: 'not-sent', ...extra };
}

/**
 * Read the publish record: npm's answer for every target, keyed `name@version`.
 *
 * Never throws. A record that is absent or unreadable is reported as such
 * (`recorded: false` and why), because "npm's answer was not kept" is itself
 * the thing the failure text must say — it is what makes lag and loss look
 * alike.
 *
 * A target with no publish run in the record was not uploaded in this run
 * (`no-upload`): `changeset publish` read it as already published, or stopped
 * before it. When one tarball was published more than once, an acceptance wins
 * over a later refusal (a second upload of a version npm already took is
 * refused by design); otherwise the latest run speaks.
 *
 * @param {string} dir
 * @param {{ name: string, version: string }[]} targets
 * @param {{ readDir?: (dir: string) => string[], readFile?: (file: string) => string }} [io]
 * @returns {{ recorded: boolean, why?: string, dir: string, uploads: number,
 *             answers: Map<string, { state: string, status?: number, ms?: number, exit?: number,
 *                                    code?: string, summary?: string, startedAt?: string | null }> }}
 */
export function readNpmRecord(dir, targets, io = {}) {
  const { readDir = (d) => readdirSync(d), readFile = (f) => readFileSync(f, 'utf8') } = io;
  const answers = new Map();
  let files;
  try {
    files = readDir(dir);
  } catch (err) {
    const why = err && err.code === 'ENOENT'
      ? `no publish record at ${dir} — the publish did not go through scripts/release-publish.sh, which starts it`
      : `the publish record at ${dir} could not be read (${err instanceof Error ? err.message : String(err)})`;
    return { recorded: false, why, dir, uploads: 0, answers };
  }

  // One npm run may span several numbered parts; join them in order.
  const runs = new Map();
  for (const file of files.filter((f) => /-debug-\d+\.log$/.test(f)).sort()) {
    const runId = file.replace(/-debug-\d+\.log$/, '');
    let text;
    try {
      text = readFile(join(dir, file));
    } catch (err) {
      return { recorded: false, why: `${file} in the publish record could not be read (${err instanceof Error ? err.message : String(err)})`, dir, uploads: 0, answers };
    }
    runs.set(runId, `${runs.get(runId) ?? ''}${text}\n`);
  }

  const byTarball = new Map(targets.map((t) => [tarballName(t.name, t.version), `${t.name}@${t.version}`]));
  let uploads = 0;
  for (const [runId, text] of [...runs].sort(([a], [b]) => a.localeCompare(b))) {
    const parsed = parseNpmPublishLog(text);
    if (!parsed) continue;
    const { tarball, tarballs = [tarball], ...answer } = parsed;
    const next = { ...answer, startedAt: logStartedAt(`${runId}-debug-0.log`) };
    for (const name of tarballs) {
      const key = byTarball.get(name);
      if (!key) continue;
      uploads += 1;
      const prev = answers.get(key);
      if (prev && prev.state === 'accepted' && next.state !== 'accepted') continue;
      answers.set(key, next);
    }
  }
  for (const t of targets) {
    const key = `${t.name}@${t.version}`;
    if (!answers.has(key)) answers.set(key, { state: 'no-upload' });
  }
  return { recorded: true, dir, uploads, answers };
}

/**
 * npm's answer for one package, as a phrase.
 *
 * @param {{ state: string, status?: number, ms?: number, exit?: number, code?: string,
 *           summary?: string, startedAt?: string | null } | undefined} a
 * @param {{ recorded: boolean, why?: string }} [record]
 * @returns {string}
 */
export function describeNpmAnswer(a, record) {
  if (record && !record.recorded) return `npm's answer was not recorded: ${record.why}`;
  if (!a) return "npm's answer was not recorded";
  const when = a.startedAt ? ` (npm started ${a.startedAt})` : '';
  const why = [a.code, a.summary].filter(Boolean).join(': ');
  switch (a.state) {
    case 'accepted':
      return `npm ACCEPTED the upload: PUT ${a.status} in ${a.ms} ms${when}`;
    case 'refused':
      return `npm REFUSED the upload: PUT ${a.status}${why ? `, ${why}` : ''}${when}`;
    case 'not-sent':
      return `npm never sent the upload: it exited ${a.exit ?? '(unknown)'}${why ? `, ${why}` : ''}${when}`;
    case 'ambiguous':
      return "npm's answer is in a log two npm runs wrote at once, so it cannot be read";
    case 'no-upload':
      return 'no upload of it was made in this run';
    default:
      return `npm's answer reads "${a.state}"`;
  }
}

/** The short tag a missing package carries on the one-line `::error::` annotation. */
function npmAnswerTag(m) {
  if (!m.npm) return '';
  switch (m.npm.state) {
    case 'accepted': return ' (npm accepted it: registry lag)';
    case 'refused': return ` (npm refused it${m.npm.code ? `: ${m.npm.code}` : ''})`;
    case 'not-sent': return ' (npm never sent it)';
    case 'no-upload': return ' (not uploaded in this run)';
    default: return " (npm's answer not recorded)";
  }
}

/**
 * The publish log's per-package report: npm's answer for every target, right
 * after `changeset publish` returns (it prints none of it). Printed, never a
 * verdict — the verifier reads the record again and fails closed on its own.
 *
 * @param {{ recorded: boolean, why?: string, dir: string, uploads: number, answers: Map<string, object> }} record
 * @param {{ name: string, version: string }[]} targets
 * @returns {string}
 */
export function formatNpmAnswers(record, targets) {
  if (!record.recorded) {
    return `::warning::npm's per-package answers are not available: ${record.why}. If a package is not readable later, this log cannot tell lag from loss.`;
  }
  const counts = { accepted: 0, refused: 0, 'not-sent': 0, 'no-upload': 0, ambiguous: 0 };
  const lines = [`::group::npm's answer per package (${record.uploads} upload(s) recorded)`];
  for (const t of targets) {
    const key = `${t.name}@${t.version}`;
    const a = record.answers.get(key);
    counts[a.state] = (counts[a.state] ?? 0) + 1;
    lines.push(`  ${key} — ${describeNpmAnswer(a)}`);
  }
  lines.push('::endgroup::');
  const failed = counts.refused + counts['not-sent'];
  lines.push(
    `${failed ? '::warning::' : ''}npm's answers: ${counts.accepted} of ${targets.length} package(s) accepted (PUT 2xx), `
      + `${counts.refused} refused, ${counts['not-sent']} never sent, ${counts['no-upload']} not uploaded in this run`
      + `${counts.ambiguous ? `, ${counts.ambiguous} unreadable` : ''}.`,
  );
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// The verification loop
// ---------------------------------------------------------------------------

/** The production wait. Injected in the self-test so no case sleeps. */
const realSleep = (ms) => new Promise((resolve_) => { setTimeout(resolve_, ms); });

/**
 * Probe every target, retrying only what is still missing, until the set is
 * empty or the budget is spent.
 *
 * @param {object} opts
 * @param {{ name: string, version: string }[]} opts.targets
 * @param {(name: string, version: string) => Promise<boolean>} opts.probe
 * @param {(ms: number) => Promise<void>} [opts.sleep]
 * @param {number} [opts.budgetMs] 0 reproduces the old one-shot step
 * @param {number} [opts.firstDelayMs]
 * @param {number} [opts.capDelayMs]
 * @param {(line: string) => void} [opts.log]
 * @returns {Promise<{ ok: boolean, missing: { name: string, version: string, reason: string }[],
 *                     rounds: number, waitedMs: number, checked: number }>}
 */
export async function verifyAllPublished({
  targets,
  probe,
  sleep = realSleep,
  budgetMs = RETRY_BUDGET_MS,
  firstDelayMs = FIRST_DELAY_MS,
  capDelayMs = CAP_DELAY_MS,
  log = () => {},
}) {
  const problems = targetSetProblems(targets);
  if (problems.length) throw new Error(problems.join(' '));

  const delays = backoffDelays(budgetMs, { firstMs: firstDelayMs, capMs: capDelayMs });
  const reasons = new Map();
  let pending = [...targets];
  let rounds = 0;
  let waitedMs = 0;

  for (;;) {
    rounds += 1;
    const stillPending = [];
    for (const target of pending) {
      const key = `${target.name}@${target.version}`;
      let present;
      try {
        // eslint-disable-next-line no-await-in-loop -- sequential by design (#2191)
        present = await probe(target.name, target.version);
      } catch (err) {
        reasons.set(key, `registry unreadable — ${err instanceof Error ? err.message : String(err)}`);
        stillPending.push(target);
        continue;
      }
      if (present) {
        reasons.delete(key);
        continue;
      }
      reasons.set(key, NOT_ON_REGISTRY);
      stillPending.push(target);
    }
    pending = stillPending;

    if (pending.length === 0) {
      return { ok: true, missing: [], rounds, waitedMs, checked: targets.length };
    }
    if (rounds > delays.length) break;

    const delay = delays[rounds - 1];
    log(
      `  ${pending.length} of ${targets.length} package(s) not readable yet after round ${rounds}; `
        + `waiting ${Math.round(delay / 1000)}s (${Math.round((waitedMs + delay) / 1000)}s of `
        + `${Math.round(budgetMs / 1000)}s budget spent).`,
    );
    // eslint-disable-next-line no-await-in-loop -- the backoff IS the loop
    await sleep(delay);
    waitedMs += delay;
  }

  return {
    ok: false,
    missing: pending.map((t) => ({ ...t, reason: reasons.get(`${t.name}@${t.version}`) ?? NOT_ON_REGISTRY })),
    rounds,
    waitedMs,
    checked: targets.length,
  };
}

// ---------------------------------------------------------------------------
// The probe — the same definition, asked once (`--probe`, see the header)
// ---------------------------------------------------------------------------

/**
 * The group's state on npm, read off one `verifyAllPublished` result.
 *
 *   published    every target is readable
 *   unpublished  at least one target is DEFINITIVELY absent — the group is not
 *                (yet) all on npm, whatever else could not be read
 *   unknown      nothing is definitively absent, but at least one read failed
 *
 * Absence outranks unreadability because it is evidence and the other is not:
 * one package the registry answered "no" for already settles the question.
 *
 * @param {{ ok: boolean, missing: { reason: string }[] }} result
 * @returns {'published' | 'unpublished' | 'unknown'}
 */
export function groupState(result) {
  if (result.ok) return 'published';
  return result.missing.some((m) => m.reason === NOT_ON_REGISTRY) ? 'unpublished' : 'unknown';
}

/**
 * Is the WHOLE target set readable on npm right now? One round, no waiting.
 *
 * This is `verifyAllPublished` with a budget of 0, not a second loop: the
 * refusals (an empty set, a set without the anchor) and the per-target reasons
 * are the verifier's own. The sleep it is handed throws, so a future change
 * that made the probe wait would fail here rather than stall an audit.
 *
 * @param {{ targets: { name: string, version: string }[], probe: (name: string, version: string) => Promise<boolean> }} opts
 * @returns {Promise<{ state: 'published' | 'unpublished' | 'unknown', checked: number,
 *                     missing: { name: string, version: string, reason: string }[] }>}
 */
export async function probeGroup({ targets, probe }) {
  const result = await verifyAllPublished({
    targets,
    probe,
    budgetMs: 0,
    sleep: async () => {
      throw new Error('the group probe asks once; it never waits for the registry to settle');
    },
  });
  return { state: groupState(result), checked: result.checked, missing: result.missing };
}

/**
 * The probe's log line, for a human reading the audit (stdout carries the JSON).
 *
 * @param {string} version
 * @param {{ state: string, checked: number, missing: { name: string, version: string, reason: string }[] }} answer
 * @returns {string}
 */
export function formatProbe(version, answer) {
  const { state, checked, missing } = answer;
  if (state === 'published') return `probe: all ${checked} package(s) of ${version} are readable on npm.`;
  const shown = missing.slice(0, 5).map((m) => `${m.name}@${m.version} (${m.reason})`);
  const more = missing.length > shown.length ? `, and ${missing.length - shown.length} more` : '';
  return `probe: ${state} — ${missing.length} of ${checked} package(s) of ${version} not readable: ${shown.join(', ')}${more}.`;
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

/**
 * The failure text. Names the packages that are ABSENT — never a package that
 * was fine.
 *
 * The old message named `@objectstack/cli` on a release where `cli` was the one
 * package definitely published, so whoever picked it up went and looked at a
 * healthy package. The repair channel is a `workflow_dispatch` with `force`, so
 * the message has to hand that dispatch something to act on.
 *
 * Line 1 is the Actions annotation and is deliberately ONE line: the runner
 * parses `::error::` at line start only, and a multi-line annotation would need
 * escaping that makes the text unreadable in the log. The detail block below it
 * is ordinary output.
 *
 * Each missing package may carry `npm`, npm's own answer from the publish
 * record (`readNpmRecord`), with `record` saying whether the record could be
 * read at all. That answer splits the next step in two, and both halves stay
 * red: a package npm ACCEPTED and cannot serve yet is registry lag (wait, then
 * backfill — nothing to republish); every other package is the repair
 * dispatch's to republish.
 *
 * @param {{ ok: boolean, missing: { name: string, version: string, reason: string, npm?: { state: string } }[],
 *           rounds: number, waitedMs: number, checked: number,
 *           record?: { recorded: boolean, why?: string } }} result
 * @returns {string}
 */
export function formatFailure(result) {
  const { missing, rounds, waitedMs, checked, record } = result;
  const names = missing.map((m) => `${m.name}@${m.version}${npmAnswerTag(m)}`);
  const waitedS = Math.round(waitedMs / 1000);
  const lines = [];
  lines.push(
    `::error::publish ran but ${missing.length} of ${checked} package(s) are still not readable on npm `
      + `after ${rounds} round(s) over ${waitedS}s: ${names.join(', ')}`,
  );
  lines.push('');
  lines.push(`Not readable after the full retry budget (${waitedS}s, ${rounds} rounds):`);
  for (const m of missing) {
    lines.push(`  - ${m.name}@${m.version} — ${m.reason}`);
    if (m.npm || record) lines.push(`      ${describeNpmAnswer(m.npm, record)}`);
  }
  lines.push('');
  lines.push(
    'The other '
      + String(checked - missing.length)
      + ' package(s) ARE readable, so this is a partial publish, not a failed one.',
  );

  const lagged = missing.filter((m) => m.npm && m.npm.state === 'accepted');
  const lost = missing.filter((m) => !lagged.includes(m));
  if (lagged.length > 0) {
    const version = lagged[0].version;
    lines.push('');
    lines.push(
      `Registry lag, not loss: npm ACCEPTED the upload of ${lagged.map((m) => `${m.name}@${m.version}`).join(', ')} `
        + `and still did not serve it after ${waitedS}s. This step stays red, because a package nobody can `
        + 'install is not published yet, but there is nothing to republish.',
    );
    lines.push(
      `Next: re-read later with \`RELEASE_VERSION=${version} node scripts/release-verify-npm.mjs --probe\` `
        + '(one read, no waiting). Once it answers `published`, backfill what this run skipped: re-run Release '
        + 'via workflow_dispatch with `force: true`, which republishes nothing npm already serves and runs the '
        + 'GitHub Releases, ADR-0087 D4 asset, dist-tag and image steps.',
    );
  }
  if (lost.length > 0) {
    if (lagged.length > 0) {
      lines.push('');
      lines.push(`NOT accepted by npm: ${lost.map((m) => `${m.name}@${m.version}`).join(', ')}.`);
    }
    if (record && !record.recorded) {
      lines.push(`npm's answer for this run was not kept (${record.why}), so this log cannot tell lag from loss.`);
    }
    lines.push(
      'Repair: re-run Release via workflow_dispatch with `force: true`. `changeset publish` skips versions '
        + 'the registry already has, so it republishes only '
        + (lagged.length > 0 ? 'what npm does not serve yet' : 'what is listed above')
        + ' — a repair, never a duplicate.',
    );
  }
  return lines.join('\n');
}

/**
 * The success text. Says what was checked and how long the read path took to
 * settle, so the next person to tune `RETRY_BUDGET_MS` has measurements rather
 * than this docblock.
 *
 * @param {{ rounds: number, waitedMs: number, checked: number }} result
 * @returns {string}
 */
export function formatSuccess(result) {
  const { rounds, waitedMs, checked } = result;
  const settled = waitedMs === 0
    ? 'on the first read'
    : `after ${Math.round(waitedMs / 1000)}s of backoff across ${rounds} rounds`;
  return `::notice::all ${checked} published package(s) are readable on npm — settled ${settled}.`;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * `probe` and `sleep` are the verifier's own seams, threaded through so the
 * self-test pins THIS function's exit code and its `::error::` naming on a
 * replayed clock — no network, no real wait — under the production budget.
 *
 * The publish record is read from `npmRecordDir(env)`, so a case points it at
 * a fixture by handing `env.RUNNER_TEMP`.
 *
 * @param {{ argv?: string[], env?: NodeJS.ProcessEnv,
 *           probe?: (name: string, version: string) => Promise<boolean>,
 *           sleep?: (ms: number) => Promise<void> }} [options]
 * @returns {Promise<number>} process exit code
 */
export async function main({
  argv = process.argv.slice(2),
  env = process.env,
  probe = (name, version) => probeVersion(name, version),
  sleep = realSleep,
} = {}) {
  // `release-publish.sh`, before `changeset publish`: an EMPTY record
  // directory, printed for the script to hand npm as its logs dir. Failing
  // here stops the publish while stopping it is still free.
  if (argv.includes('--start-npm-record')) {
    const dir = npmRecordDir(env);
    try {
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
    } catch (err) {
      console.error(`::error::cannot start the publish record at ${dir}: ${err instanceof Error ? err.message : String(err)}`);
      return 1;
    }
    process.stdout.write(`${dir}\n`);
    return 0;
  }

  const probeMode = argv.includes('--probe');
  const what = probeMode ? 'probe the fixed group' : 'verify the publish';
  if (probeMode && argv.includes('--dry-run')) {
    console.error('::error::--probe reads the registry and --dry-run reads nothing; pass one of them.');
    return 1;
  }
  // The probe answers for ONE release, so it must be told which: without it
  // the anchor check below has nothing to hold the derived set to, and a
  // `--root` pointing at the wrong tree would be answered about silently.
  if (probeMode && !env.RELEASE_VERSION) {
    console.error('::error::--probe needs RELEASE_VERSION — the version whose whole fixed group it is asked about.');
    return 1;
  }

  let targets;
  try {
    const rootAt = argv.indexOf('--root');
    const root = rootAt === -1 ? undefined : argv[rootAt + 1];
    if (rootAt !== -1 && (!root || root.startsWith('--'))) throw new Error('--root needs a directory');
    targets = resolveVerificationTargets(listWorkspacePackages(root === undefined ? undefined : resolve(root)));
  } catch (err) {
    console.error(`::error::cannot ${what} — the workspace could not be read: ${err instanceof Error ? err.message : err}`);
    return 1;
  }
  const problems = targetSetProblems(targets, { releaseVersion: env.RELEASE_VERSION });
  if (problems.length) {
    console.error(`::error::cannot ${what} — ${problems[0]}`);
    for (const problem of problems.slice(1)) console.error(`  - ${problem}`);
    return 1;
  }

  if (probeMode) {
    const answer = await probeGroup({ targets, probe });
    // stdout is the answer and nothing else; the log line goes to stderr.
    process.stdout.write(`${JSON.stringify({ version: env.RELEASE_VERSION, ...answer })}\n`);
    console.error(formatProbe(env.RELEASE_VERSION, answer));
    return 0;
  }

  if (argv.includes('--dry-run')) {
    console.log(`${targets.length} package(s) would be verified on npm:`);
    for (const t of targets) console.log(`  ${t.name}@${t.version}`);
    return 0;
  }

  // `release-publish.sh`, after `changeset publish`: the log line per package
  // that changesets does not print. A report, never a verdict.
  if (argv.includes('--npm-answers')) {
    console.log(formatNpmAnswers(readNpmRecord(npmRecordDir(env), targets), targets));
    return 0;
  }

  console.log(
    `Verifying ${targets.length} published package(s) on npm, with up to `
      + `${Math.round(RETRY_BUDGET_MS / 1000)}s of bounded backoff for the registry's read path to settle.`,
  );

  const result = await verifyAllPublished({
    targets,
    probe,
    sleep,
    log: (line) => console.log(line),
  });

  if (!result.ok) {
    // ⛔ Read only to SAY which kind of red this is. Nothing below can turn a
    // missing package green: the exit code is 1 whatever npm answered.
    const record = readNpmRecord(npmRecordDir(env), targets);
    const missing = result.missing.map((m) => ({ ...m, npm: record.answers.get(`${m.name}@${m.version}`) }));
    console.error(formatFailure({ ...result, missing, record }));
    appendStepSummary(env, [
      '### npm publish verification: FAILED',
      '',
      `${result.missing.length} of ${result.checked} package(s) not readable after `
        + `${Math.round(result.waitedMs / 1000)}s:`,
      '',
      ...missing.map((m) => `- \`${m.name}@${m.version}\` — ${m.reason}; ${describeNpmAnswer(m.npm, record)}`),
    ]);
    return 1;
  }

  console.log(formatSuccess(result));
  appendStepSummary(env, [
    '### npm publish verification: OK',
    '',
    `All ${result.checked} published package(s) readable on npm`
      + (result.waitedMs === 0
        ? ' on the first read.'
        : ` after ${Math.round(result.waitedMs / 1000)}s of backoff (${result.rounds} rounds).`),
  ]);
  return 0;
}

/**
 * Best-effort append to the job summary; never the reason a release fails.
 *
 * ⚠️ SYNCHRONOUS on purpose. A `import('node:fs').then(...)` here is a floating
 * promise, and the caller's `process.exit(await main())` discards pending
 * microtasks — so the lazy form wrote the summary on NEITHER path while
 * reading, in every review, exactly like one that did.
 */
function appendStepSummary(env, lines) {
  if (!env.GITHUB_STEP_SUMMARY) return;
  try {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  } catch {
    /* a summary that cannot be written is not a publish failure */
  }
}

// ---------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------

/**
 * A registry stub with a settling read path.
 *
 * `coldReads` is how many times a package answers ABSENT before it starts
 * answering present — the 17.3.0 shape, where the version was committed and the
 * read had not caught up. `never` is a package that genuinely did not publish.
 *
 * @param {{ coldReads?: Record<string, number>, never?: string[], throwsFor?: Record<string, string> }} spec
 */
function stubRegistry(spec = {}) {
  const remaining = new Map(Object.entries(spec.coldReads ?? {}));
  const never = new Set(spec.never ?? []);
  const throwsFor = new Map(Object.entries(spec.throwsFor ?? {}));
  const calls = [];
  const probe = async (name, version) => {
    calls.push(`${name}@${version}`);
    const boom = throwsFor.get(name);
    if (boom) throw new RegistryUnreadable(boom);
    if (never.has(name)) return false;
    const left = remaining.get(name) ?? 0;
    if (left > 0) {
      remaining.set(name, left - 1);
      return false;
    }
    return true;
  };
  return { probe, calls };
}

/** A clock that records what it was asked to wait for and waits for none of it. */
function stubSleep() {
  const waits = [];
  return { sleep: async (ms) => { waits.push(ms); }, waits };
}

/** Build a workspace map of the shape `listWorkspacePackages` returns. */
function stubPackages(entries) {
  return new Map(entries.map((e) => [e.name, { name: e.name, version: e.version, dir: `/tmp/${e.name}` }]));
}

// ── Battery 12's instruments: the audit step, run as Actions runs it ────────

/**
 * The `run: |` block of the step named `stepName`, read out of a workflow's
 * TEXT and un-indented — the script Actions would hand to bash.
 *
 * Deliberately narrow: a literal block scalar or a plain one-line `run:`, one
 * step of that name, and no `${{ … }}` inside it (the simulation has no
 * expression evaluator, so a block that needs one is refused rather than run
 * half-evaluated).
 *
 * @param {string} workflowText
 * @param {string} stepName
 * @returns {string}
 */
function workflowStepScript(workflowText, stepName) {
  const lines = workflowText.split('\n');
  const indentOf = (line) => line.length - line.trimStart().length;
  const named = lines.flatMap((line, i) => (line.trim() === `- name: ${stepName}` ? [i] : []));
  if (named.length !== 1) throw new Error(`expected ONE step named "${stepName}", found ${named.length}`);
  const dashIndent = indentOf(lines[named[0]]);
  let runAt = -1;
  for (let i = named[0] + 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '') continue;
    if (indentOf(lines[i]) <= dashIndent) break; // the next step, or the end of `steps:`
    if (lines[i].trim() === 'run: |') {
      runAt = i;
      break;
    }
    // A plain one-line `run:` (the publish job's D4 step is one). Anything
    // else after `run:` (a folded `>`, a quoted scalar) is not read here.
    const oneLine = /^run: ([^|>'"\s].*)$/.exec(lines[i].trim());
    if (oneLine) {
      if (oneLine[1].includes('${{')) {
        throw new Error(`step "${stepName}"'s run line carries an Actions expression this simulation cannot evaluate`);
      }
      return `${oneLine[1]}\n`;
    }
  }
  if (runAt === -1) throw new Error(`step "${stepName}" has no literal \`run: |\` block`);
  const keyIndent = indentOf(lines[runAt]);
  const body = [];
  for (let i = runAt + 1; i < lines.length; i += 1) {
    if (lines[i].trim() !== '' && indentOf(lines[i]) <= keyIndent) break;
    body.push(lines[i]);
  }
  while (body.length > 0 && body[body.length - 1].trim() === '') body.pop();
  const first = body.find((line) => line.trim() !== '');
  if (!first) throw new Error(`step "${stepName}" has an empty run block`);
  const blockIndent = indentOf(first);
  const script = `${body.map((line) => (line.trim() === '' ? '' : line.slice(blockIndent))).join('\n')}\n`;
  if (script.includes('${{')) {
    throw new Error(`step "${stepName}"'s run block carries an Actions expression this simulation cannot evaluate`);
  }
  return script;
}

/**
 * A registry on 127.0.0.1 serving abbreviated packuments from a mutable set of
 * `name@version` strings; names in `broken` answer 503. Records every name it
 * was asked about, so a case can assert what the audit did NOT read.
 */
async function stubRegistryServer() {
  let present = new Set();
  let broken = new Set();
  const asked = [];
  const server = createServer((req, res) => {
    const name = decodeURIComponent(String(req.url).replace(/^\//, ''));
    asked.push(name);
    if (broken.has(name)) {
      res.writeHead(503);
      res.end();
      return;
    }
    const versions = [...present].filter((p) => p.startsWith(`${name}@`)).map((p) => p.slice(name.length + 1));
    if (versions.length === 0) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{}');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ name, versions: Object.fromEntries(versions.map((v) => [v, {}])) }));
  });
  await new Promise((resolve_) => { server.listen(0, '127.0.0.1', resolve_); });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    asked,
    set(next) {
      present = new Set(next.present ?? []);
      broken = new Set(next.broken ?? []);
      asked.length = 0;
    },
    close: () => new Promise((resolve_) => { server.close(resolve_); }),
  };
}

/**
 * The two GitHub APIs the audit asks, on 127.0.0.1. The Releases API its page
 * probe reads (`release-github-releases.mjs --probe`): `set({ releases })` is
 * the published pages as `{ tag_name, assets }`, served as the list and by tag,
 * and `releasesBroken` answers every Releases request 503. And the Actions API
 * its in-flight read asks (`release-pending-publish.mjs in-flight`):
 * `publishing` names a version whose publish job is `publishStatus` (default
 * `in_progress`) in run 4242, which only the `in_progress` run-list filter
 * lists; `docker` is the status of that run's docker job, absent when unset
 * (GitHub has not created it); `broken` answers every Actions request 503.
 * Records every request, so a case can assert the audit asked, or did not.
 */
async function stubActionsApi() {
  let state = { publishing: null, publishStatus: 'in_progress', docker: null, broken: false, releases: [], releasesBroken: false };
  const asked = [];
  const server = createServer((req, res) => {
    const url = new URL(String(req.url), 'http://stub.invalid');
    asked.push(`${req.method} ${url.pathname}${url.search}`);
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'GET') return send(503, { message: 'unavailable' });
    const [, releasePath] = /\/releases(\/tags\/.+)?$/.exec(url.pathname) ?? [null, null];
    if (/\/releases(\/tags\/.+)?$/.test(url.pathname)) {
      if (state.releasesBroken) return send(503, { message: 'unavailable' });
      if (!releasePath) return send(200, url.searchParams.get('page') === '1' ? state.releases : []);
      const page = state.releases.find((rel) => rel.tag_name === decodeURIComponent(releasePath.slice('/tags/'.length)));
      return page ? send(200, page) : send(404, { message: 'Not Found' });
    }
    if (state.broken) return send(503, { message: 'unavailable' });
    const run = { id: 4242, event: 'push', status: 'in_progress' };
    if (url.pathname.endsWith('/actions/workflows/release.yml/runs')) {
      const runs = state.publishing && url.searchParams.get('status') === 'in_progress' ? [run] : [];
      return send(200, { total_count: runs.length, workflow_runs: runs });
    }
    if (state.publishing && url.pathname.endsWith('/actions/runs/4242')) return send(200, run);
    if (state.publishing && url.pathname.endsWith('/actions/runs/4242/jobs')) {
      const jobs = [{ name: `Publish ${state.publishing} to npm (awaiting approval)`, status: state.publishStatus }];
      if (state.docker) jobs.push({ name: 'Docker image / Build & push ghcr.io/objectstack-ai/objectstack', status: state.docker });
      return send(200, { total_count: jobs.length, jobs });
    }
    return send(404, { message: 'Not Found' });
  });
  await new Promise((resolve_) => { server.listen(0, '127.0.0.1', resolve_); });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    asked,
    set(next) {
      state = {
        publishing: next.publishing ?? null,
        publishStatus: next.publishStatus ?? 'in_progress',
        docker: next.docker ?? null,
        broken: next.broken ?? false,
        releases: next.releases ?? [],
        releasesBroken: next.releasesBroken ?? false,
      };
      asked.length = 0;
    },
    close: () => new Promise((resolve_) => { server.close(resolve_); }),
  };
}

/**
 * Stub `npm` / `gh` / `curl` for the audit step: `npm view NAME@V version`
 * answers from STUB_NPM_PRESENT (the same set the registry serves), the two
 * ghcr requests from STUB_GHCR. The audit calls no `gh`, so that one refuses.
 */
function writeStubBin(dir) {
  mkdirSync(dir, { recursive: true });
  const stubs = {
    npm: [
      '#!/bin/sh',
      'case ",${STUB_NPM_PRESENT}," in',
      '  *",$2,"*) echo "${2##*@}"; exit 0 ;;',
      'esac',
      'echo "npm error code E404" >&2',
      'exit 1',
    ],
    gh: [
      '#!/bin/sh',
      'echo "unexpected gh $*" >&2',
      'exit 1',
    ],
    curl: [
      '#!/bin/sh',
      '[ "$STUB_GHCR" = present ] || exit 22',
      'case "$*" in *ghcr.io/token*) echo \'{"token":"stub"}\' ;; esac',
      'exit 0',
    ],
  };
  for (const [name, lines] of Object.entries(stubs)) {
    writeFileSync(join(dir, name), `${lines.join('\n')}\n`);
    chmodSync(join(dir, name), 0o755);
  }
}

/** Run a script the way Actions runs `run:` — bash --noprofile --norc -eo pipefail FILE. */
function runAsActions({ scriptFile, cwd, env }) {
  return new Promise((resolve_, reject) => {
    const child = spawn('bash', ['--noprofile', '--norc', '-eo', 'pipefail', scriptFile], { cwd, env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (status) => resolve_({ status, stdout, stderr }));
  });
}

/** `key=value` lines of a GITHUB_OUTPUT file, as a map. */
function readOutputs(file) {
  const out = {};
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const eq = line.indexOf('=');
    if (eq > 0) out[line.slice(0, eq)] = line.slice(eq + 1);
  }
  return out;
}

// ── Battery 13's instruments: the backfill steps, run after the audit ───────

/** The `release-integrity` steps that build the backfill, in the job's order. */
const BACKFILL_STEP_NAMES = Object.freeze([
  "Install dependencies (the version commit's tree)",
  'Backfill GitHub Releases (bodies truncated to the API limit)',
  'Backfill spec-changes.json on the GitHub Release (ADR-0087 D4)',
]);

/** The `publish` job's own D4 step: the manifest the backfill's must equal. */
const PUBLISH_D4_STEP_NAME = 'Generate the per-release spec-changes section (ADR-0087 D4)';

/**
 * The scripts the audit and the backfill steps run. They are COMMITTED into
 * battery 13's fixture, together with everything they import, and never
 * symlinked. The backfill runs them from a worktree of the fixture's version
 * commit, and Node resolves a symlinked entry point to its real path, so
 * `release-github-releases.mjs` would read this repository's workspace and
 * CHANGELOGs instead of the fixture's.
 */
const BACKFILL_FIXTURE_SCRIPTS = Object.freeze([
  'release-pending-publish.mjs',
  'release-verify-npm.mjs',
  'release-github-releases.mjs',
  'release-spec-changes.sh',
]);

/**
 * The `env:` map of the step named `stepName`, read out of a workflow's TEXT,
 * with each value left as written (an Actions expression stays unevaluated).
 *
 * @param {string} workflowText
 * @param {string} stepName
 * @returns {Record<string, string>}
 */
function workflowStepEnv(workflowText, stepName) {
  const lines = workflowText.split('\n');
  const indentOf = (line) => line.length - line.trimStart().length;
  const named = lines.flatMap((line, i) => (line.trim() === `- name: ${stepName}` ? [i] : []));
  if (named.length !== 1) throw new Error(`expected ONE step named "${stepName}", found ${named.length}`);
  const dashIndent = indentOf(lines[named[0]]);
  let envAt = -1;
  for (let i = named[0] + 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '') continue;
    if (indentOf(lines[i]) <= dashIndent) break;
    if (lines[i].trim() === 'env:') {
      envAt = i;
      break;
    }
  }
  /** @type {Record<string, string>} */
  const env = {};
  if (envAt === -1) return env;
  const keyIndent = indentOf(lines[envAt]);
  for (let i = envAt + 1; i < lines.length; i += 1) {
    const text = lines[i].trim();
    if (text === '' || text.startsWith('#')) continue;
    if (indentOf(lines[i]) <= keyIndent) break;
    const pair = /^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(text);
    if (!pair) throw new Error(`step "${stepName}": cannot read the env line "${text}"`);
    env[pair[1]] = pair[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return env;
}

/**
 * Resolve a step's `env:` against the values this simulation knows. An
 * expression it has no value for is REFUSED, never passed through as text or
 * dropped, so a step wired to an output nobody sets fails here.
 *
 * @param {Record<string, string>} raw
 * @param {Record<string, string>} known expression -> value
 * @returns {Record<string, string>}
 */
function resolveStepEnv(raw, known) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    const expr = /^\$\{\{\s*(.+?)\s*\}\}$/.exec(value);
    if (expr) {
      if (!Object.hasOwn(known, expr[1])) throw new Error(`env ${key}: no value for \`${expr[1]}\` in this simulation`);
      out[key] = known[expr[1]];
    } else if (value.includes('${{')) {
      throw new Error(`env ${key}: an expression inside a longer value is not evaluated here ("${value}")`);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * `entries` plus every `./x.mjs` they import, transitively, as file names
 * under this directory.
 *
 * @param {readonly string[]} entries
 * @returns {string[]}
 */
function scriptClosure(entries) {
  const seen = new Set();
  const queue = [...entries];
  while (queue.length > 0) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    if (!name.endsWith('.mjs')) continue;
    const text = readFileSync(join(SCRIPTS_DIR, name), 'utf8');
    for (const m of text.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+'\.\/([^']+)'/gm)) queue.push(m[1]);
  }
  return [...seen].sort();
}

/**
 * Battery 13's stubs, on top of battery 12's `curl`. Every call that matters is
 * appended to STUB_LOG with the directory it ran in.
 *
 *   gh    `release upload TAG FILE…` copies each FILE into STUB_UPLOADS
 *         as `<tag>__<basename>`, so the manifest and the guide both survive;
 *         any other call is refused.
 *   npm   `view NAME@V version`, `view NAME versions --json` and `pack NAME@V`,
 *         all answered from STUB_NPM_PRESENT; `pack` writes a real tarball.
 *   pnpm  `install` is recorded only. `--filter @objectstack/spec exec tsx
 *         scripts/build-spec-changes.ts` stands in for the generator: it finds
 *         the workspace the way pnpm does, upward from where it runs, and
 *         writes a manifest that is a pure function of that workspace's
 *         `packages/spec/src`. So the bytes say which tree was read.
 *         `… exec tsx scripts/build-upgrade-guide.ts --out FILE` writes a guide
 *         that is a pure function of the same `src`, logged as `guide`.
 */
function writeBackfillStubBin(dir) {
  writeStubBin(dir);
  const stubs = {
    gh: [
      '#!/bin/sh',
      'if [ "$1 $2" = "release upload" ]; then',
      '  printf \'upload\\t%s\\t%s\\n\' "$PWD" "$3" >> "$STUB_LOG"',
      '  tag=$(printf \'%s\' "$3" | tr \'/@\' \'__\')',
      '  shift 3',
      '  for f in "$@"; do',
      '    case "$f" in --*) continue ;; esac',
      '    cp "$f" "$STUB_UPLOADS/${tag}__$(basename "$f")" || exit 1',
      '  done',
      '  exit 0',
      'fi',
      'echo "unexpected gh $*" >&2',
      'exit 1',
    ],
    npm: [
      '#!/usr/bin/env node',
      "'use strict';",
      "const fs = require('node:fs');",
      "const os = require('node:os');",
      "const path = require('node:path');",
      "const { spawnSync } = require('node:child_process');",
      "const present = (process.env.STUB_NPM_PRESENT || '').split(',').filter(Boolean);",
      'const [cmd, what, field, flag] = process.argv.slice(2);',
      "const absent = () => { process.stderr.write('npm error code E404\\n'); process.exit(1); };",
      "if (cmd === 'view' && field === 'version') {",
      '  if (!present.includes(what)) absent();',
      "  console.log(what.slice(what.lastIndexOf('@') + 1));",
      '  process.exit(0);',
      '}',
      "if (cmd === 'view' && field === 'versions' && flag === '--json') {",
      "  const versions = present.filter((p) => p.startsWith(`${what}@`)).map((p) => p.slice(what.length + 1));",
      '  if (versions.length === 0) absent();',
      '  console.log(JSON.stringify(versions));',
      '  process.exit(0);',
      '}',
      "if (cmd === 'pack') {",
      '  if (!present.includes(what)) absent();',
      "  const at = what.lastIndexOf('@');",
      '  const name = what.slice(0, at);',
      '  const version = what.slice(at + 1);',
      "  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'stub-npm-pack-'));",
      "  fs.mkdirSync(path.join(stage, 'package'));",
      "  fs.writeFileSync(path.join(stage, 'package', 'package.json'), JSON.stringify({ name, version }) + '\\n');",
      "  const file = `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;",
      "  const tar = spawnSync('tar', ['-czf', path.join(process.cwd(), file), '-C', stage, 'package']);",
      '  fs.rmSync(stage, { recursive: true, force: true });',
      '  if (tar.status !== 0) process.exit(1);',
      '  console.log(file);',
      '  process.exit(0);',
      '}',
      "process.stderr.write(`stub npm: unexpected call: ${process.argv.slice(2).join(' ')}\\n`);",
      'process.exit(2);',
    ],
    pnpm: [
      '#!/usr/bin/env node',
      "'use strict';",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      'const args = process.argv.slice(2);',
      "const log = (line) => fs.appendFileSync(process.env.STUB_LOG, `${line}\\n`);",
      "if (args[0] === 'install') {",
      '  log(`install\\t${process.cwd()}`);',
      '  process.exit(0);',
      '}',
      "const generator = ['--filter', '@objectstack/spec', 'exec', 'tsx', 'scripts/build-spec-changes.ts'];",
      'if (generator.every((a, i) => args[i] === a)) {',
      '  let root = process.cwd();',
      "  while (!fs.existsSync(path.join(root, 'pnpm-workspace.yaml'))) {",
      '    const up = path.dirname(root);',
      "    if (up === root) { process.stderr.write('stub pnpm: no workspace above the cwd\\n'); process.exit(1); }",
      '    root = up;',
      '  }',
      "  const spec = path.join(root, 'packages', 'spec');",
      '  const walk = (d) => fs.readdirSync(d, { withFileTypes: true })',
      '    .flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));',
      "  const src = Object.fromEntries(walk(path.join(spec, 'src')).sort()",
      "    .map((f) => [path.relative(spec, f).split(path.sep).join('/'), fs.readFileSync(f, 'utf8')]));",
      "  const at = args.indexOf('--previous-package');",
      "  const from = at === -1 ? null : JSON.parse(fs.readFileSync(path.join(args[at + 1], 'package.json'), 'utf8')).version;",
      "  const to = JSON.parse(fs.readFileSync(path.join(spec, 'package.json'), 'utf8')).version;",
      "  fs.writeFileSync(path.join(spec, 'spec-changes.json'), `${JSON.stringify({ release: { from, to }, src }, null, 2)}\\n`);",
      '  log(`generate\\t${root}`);',
      '  process.exit(0);',
      '}',
      "const guideGenerator = ['--filter', '@objectstack/spec', 'exec', 'tsx', 'scripts/build-upgrade-guide.ts', '--out'];",
      'if (guideGenerator.every((a, i) => args[i] === a) && args.length === guideGenerator.length + 1) {',
      '  let root = process.cwd();',
      "  while (!fs.existsSync(path.join(root, 'pnpm-workspace.yaml'))) {",
      '    const up = path.dirname(root);',
      "    if (up === root) { process.stderr.write('stub pnpm: no workspace above the cwd\\n'); process.exit(1); }",
      '    root = up;',
      '  }',
      "  const spec = path.join(root, 'packages', 'spec');",
      '  const walk = (d) => fs.readdirSync(d, { withFileTypes: true })',
      '    .flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));',
      "  const src = walk(path.join(spec, 'src')).sort().map((f) => fs.readFileSync(f, 'utf8')).join('');",
      "  fs.writeFileSync(args[guideGenerator.length], `# guide\\n\\n${src}`);",
      '  log(`guide\\t${root}`);',
      '  process.exit(0);',
      '}',
      "process.stderr.write(`stub pnpm: unexpected call: ${args.join(' ')}\\n`);",
      'process.exit(2);',
    ],
  };
  for (const [name, lines] of Object.entries(stubs)) {
    writeFileSync(join(dir, name), `${lines.join('\n')}\n`);
    chmodSync(join(dir, name), 0o755);
  }
}

/**
 * The Releases API on 127.0.0.1: no version has a Release (an empty list, and
 * 404 by tag), and every POST is recorded and answered 201.
 */
async function stubReleasesApi() {
  /** @type {{ tag_name: string; body: string; target_commitish: string }[]} */
  const posts = [];
  const server = createServer((req, res) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      const url = String(req.url);
      // The audit's in-flight read (`release-pending-publish.mjs in-flight`):
      // this battery's release has no publish in flight, so every run list is
      // empty and the audit goes on to request the backfill.
      if (req.method === 'GET' && /\/actions\/workflows\/release\.yml\/runs\?/.test(url)) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"total_count":0,"workflow_runs":[]}');
        return;
      }
      if (req.method === 'GET' && /\/releases\?/.test(url)) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('[]');
        return;
      }
      if (req.method === 'GET' && url.includes('/releases/tags/')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end('{"message":"Not Found"}');
        return;
      }
      if (req.method === 'POST' && /\/releases$/.test(url)) {
        const body = JSON.parse(data);
        posts.push(body);
        res.writeHead(201, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: posts.length, tag_name: body.tag_name }));
        return;
      }
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end('{"message":"unexpected request"}');
    });
  });
  await new Promise((resolve_) => { server.listen(0, '127.0.0.1', resolve_); });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    posts,
    reset() {
      posts.length = 0;
    },
    close: () => new Promise((resolve_) => { server.close(resolve_); }),
  };
}

// Set by `selfTest()` only after its verdict is printed, and read at the
// dispatch: a `return` that leaves the function above that line prints nothing
// and still exits 0 — a self-test that never finished, reported as one that
// passed (#13798).
let selfTestReachedVerdict = false;

export async function selfTest() {
  const cases = [];
  const t = (name, ok, detail) => {
    registerCase();
    return cases.push({ name, ok: Boolean(ok), detail });
  };

  // The release's real shape, small enough to read: the anchor, a package that
  // committed early, and the one that committed last.
  const RELEASE = [
    { name: '@objectstack/cli', version: '17.3.0' },
    { name: '@objectstack/spec', version: '17.3.0' },
    { name: '@objectstack/runtime', version: '17.3.0' },
  ];

  // ── 1. The backoff schedule ───────────────────────────────────────────────
  battery('1. The backoff schedule is bounded and spends its whole budget');
  {
    const zero = backoffDelays(0);
    t('a zero budget yields NO waits — one round, then a verdict (the old step)', zero.length === 0, JSON.stringify(zero));

    const d = backoffDelays(RETRY_BUDGET_MS);
    const sum = d.reduce((a, b) => a + b, 0);
    t('the schedule spends exactly the budget, never more', sum === RETRY_BUDGET_MS, `sum=${sum} budget=${RETRY_BUDGET_MS}`);
    t('no single wait exceeds the cap', d.every((x) => x <= CAP_DELAY_MS), JSON.stringify(d.slice(0, 6)));
    // All but the LAST, which is truncated to land on the budget exactly.
    const body = d.slice(0, -1);
    t('the waits never shrink, up to the truncated final one', body.every((x, i) => i === 0 || body[i - 1] <= x), JSON.stringify(d.slice(-4)));
    t('it starts at FIRST_DELAY_MS', d[0] === FIRST_DELAY_MS, String(d[0]));
    t('it retries more than once — a budget spent on one wait is not backoff', d.length > 1, String(d.length));

    // The measured worst case from #15321: 7m07s from the first read to the
    // last commit. The budget has to be able to sit through it.
    const OBSERVED_SPREAD_MS = (7 * 60 + 7) * 1000;
    t('the budget outlasts the 7m07s spread measured on the 17.3.0 burst', RETRY_BUDGET_MS > OBSERVED_SPREAD_MS, `${RETRY_BUDGET_MS} > ${OBSERVED_SPREAD_MS}`);

    // The 18.0.0 reading: the first read at 12:41:37Z, `console` committed at
    // 12:57:59.327Z. The budget has to sit through it with the margin 17.3.0
    // was given (900 s over 427 s), not merely outlast it.
    const SPREAD_18_0_0_MS = Date.parse('2026-10-20T12:57:59.327Z') - Date.parse('2026-10-20T12:41:37Z');
    const MARGIN_17_3_0 = (15 * 60 * 1000) / OBSERVED_SPREAD_MS;
    t('the budget outlasts the 16m22s spread measured on the 18.0.0 burst', RETRY_BUDGET_MS > SPREAD_18_0_0_MS, `${RETRY_BUDGET_MS} > ${SPREAD_18_0_0_MS}`);
    t(
      'and keeps the 17.3.0 margin (2.11x) over it',
      RETRY_BUDGET_MS >= SPREAD_18_0_0_MS * MARGIN_17_3_0,
      `${RETRY_BUDGET_MS} >= ${Math.round(SPREAD_18_0_0_MS * MARGIN_17_3_0)} (${(RETRY_BUDGET_MS / SPREAD_18_0_0_MS).toFixed(2)}x)`,
    );

    const tiny = backoffDelays(7000, { firstMs: 5000, capMs: 60000 });
    t('a budget smaller than two waits is truncated, not overspent', tiny.reduce((a, b) => a + b, 0) === 7000, JSON.stringify(tiny));
  }

  // ── 2. The #15321 repro ───────────────────────────────────────────────────
  battery('2. The #15321 false red: a cold read seven seconds after the commit');
  {
    // THE reading. `cli@17.3.0` was committed at 10:53:25.108 and read at
    // 10:53:32 — present on npm, absent to the reader. One cold read.
    const oldShape = stubRegistry({ coldReads: { '@objectstack/cli': 1 } });
    const oldResult = await verifyAllPublished({
      targets: [RELEASE[0]],           // the old step looked at cli and nothing else
      probe: oldShape.probe,
      sleep: stubSleep().sleep,
      budgetMs: 0,                     // ...and it did not retry
    });
    t('OLD SHAPE reds on a package that IS published', oldResult.ok === false, JSON.stringify(oldResult.missing));
    t('OLD SHAPE names @objectstack/cli — the package that was fine', oldResult.missing[0].name === '@objectstack/cli', JSON.stringify(oldResult.missing));
    t('OLD SHAPE read the registry exactly once', oldShape.calls.length === 1, JSON.stringify(oldShape.calls));

    // Same registry, same cold read, this script's parameters. `runtime` stays
    // cold for 11 rounds — the schedule reaches ~7m10s of waiting by then,
    // which is the 7m07s the 17.3.0 burst actually took to commit it.
    const newShape = stubRegistry({ coldReads: { '@objectstack/cli': 1, '@objectstack/spec': 2, '@objectstack/runtime': 11 } });
    const clock = stubSleep();
    const newResult = await verifyAllPublished({
      targets: RELEASE,
      probe: newShape.probe,
      sleep: clock.sleep,
      budgetMs: RETRY_BUDGET_MS,
    });
    t('NEW SHAPE absorbs the cold read and goes GREEN', newResult.ok === true, JSON.stringify(newResult));
    t('NEW SHAPE waited, rather than concluding on the first read', newResult.rounds > 1 && clock.waits.length > 0, `rounds=${newResult.rounds} waits=${clock.waits.length}`);
    t('NEW SHAPE checked all three packages, not just the anchor', newResult.checked === 3, String(newResult.checked));
  }

  // ── 3. The masked defect ──────────────────────────────────────────────────
  battery('3. The masked defect: runtime never lands, and cli is fine');
  {
    // The case the step exists for and could not see: cli readable immediately,
    // one package of the fixed group genuinely absent.
    const reg = stubRegistry({ never: ['@objectstack/runtime'] });
    const oldResult = await verifyAllPublished({
      targets: [RELEASE[0]],
      probe: reg.probe,
      sleep: stubSleep().sleep,
      budgetMs: 0,
    });
    t('OLD SHAPE reports GREEN on a partial publish', oldResult.ok === true, JSON.stringify(oldResult));
    t('OLD SHAPE never even asked about @objectstack/runtime', !reg.calls.some((c) => c.startsWith('@objectstack/runtime')), JSON.stringify(reg.calls));

    const reg2 = stubRegistry({ never: ['@objectstack/runtime'] });
    const newResult = await verifyAllPublished({
      targets: RELEASE,
      probe: reg2.probe,
      sleep: stubSleep().sleep,
      budgetMs: 60_000,
    });
    t('NEW SHAPE reds on the partial publish', newResult.ok === false, JSON.stringify(newResult.missing));
    t('NEW SHAPE names @objectstack/runtime', newResult.missing.map((m) => m.name).includes('@objectstack/runtime'), JSON.stringify(newResult.missing));
    t('NEW SHAPE does NOT name the packages that are fine', newResult.missing.length === 1, JSON.stringify(newResult.missing));
    t('retries probe only what is still missing', reg2.calls.filter((c) => c.startsWith('@objectstack/cli')).length === 1, JSON.stringify(reg2.calls.slice(0, 8)));
  }

  // ── 4. Fail closed ────────────────────────────────────────────────────────
  battery('4. Absence after the budget is a HARD failure, never softened');
  {
    const reg = stubRegistry({ never: ['@objectstack/spec', '@objectstack/runtime'] });
    const clock = stubSleep();
    const result = await verifyAllPublished({
      targets: RELEASE,
      probe: reg.probe,
      sleep: clock.sleep,
      budgetMs: 30_000,
    });
    t('the budget being spent does not turn absence into success', result.ok === false, JSON.stringify(result.missing));
    t('every wait in the schedule was actually taken', clock.waits.reduce((a, b) => a + b, 0) === 30_000, JSON.stringify(clock.waits));
    t('the round count exceeds the wait count by exactly one', result.rounds === clock.waits.length + 1, `${result.rounds} vs ${clock.waits.length}`);
    t('both absent packages are named', result.missing.length === 2, JSON.stringify(result.missing));
    t('the failure text is not a warning and not empty', formatFailure(result).includes('still not readable on npm'), formatFailure(result).split('\n')[0].slice(12, 60));
  }

  // ── 5. Unreadable is not green ────────────────────────────────────────────
  battery('5. An unreadable registry is a failure, not a pass');
  {
    const reg = stubRegistry({ throwsFor: { '@objectstack/spec': 'GET … → HTTP 503' } });
    const result = await verifyAllPublished({
      targets: RELEASE,
      probe: reg.probe,
      sleep: stubSleep().sleep,
      budgetMs: 20_000,
    });
    t('a registry that never answers is NOT reported as published', result.ok === false, JSON.stringify(result.missing));
    t('the unreadable package is named', result.missing[0].name === '@objectstack/spec', JSON.stringify(result.missing));
    t('and the reason says the registry was unreadable, not that it was absent', result.missing[0].reason.includes('registry unreadable'), result.missing[0].reason);
    t('a throw does not abandon the other packages', result.missing.length === 1, JSON.stringify(result.missing));
  }

  // ── 6. Derivation ─────────────────────────────────────────────────────────
  battery('6. Targets are derived, and an empty derivation is refused');
  {
    const derived = resolveVerificationTargets(stubPackages([
      { name: '@objectstack/runtime', version: '17.3.0' },
      { name: '@objectstack/cli', version: '17.3.0' },
    ]));
    t('the derivation returns every package it is handed', derived.length === 2, JSON.stringify(derived));
    t('and sorts them, so the log and the failure list are stable', derived[0].name === '@objectstack/cli', JSON.stringify(derived.map((d) => d.name)));
    t('each target carries the version from its OWN manifest', derived.every((d) => d.version === '17.3.0'), JSON.stringify(derived));

    t('an empty target set is REFUSED, never a vacuous pass', targetSetProblems([]).length === 1, JSON.stringify(targetSetProblems([])));
    t(
      'a target set without the anchor package is refused',
      targetSetProblems([{ name: '@objectstack/spec', version: '17.3.0' }]).some((p) => p.includes(ANCHOR_PACKAGE)),
      JSON.stringify(targetSetProblems([{ name: '@objectstack/spec', version: '17.3.0' }])),
    );
    t(
      'a versionless manifest is refused rather than looked up as undefined',
      targetSetProblems([{ name: ANCHOR_PACKAGE, version: '' }]).some((p) => p.includes('no version')),
      JSON.stringify(targetSetProblems([{ name: ANCHOR_PACKAGE, version: '' }])),
    );
    t(
      'a workspace disagreeing with the approved version is refused',
      targetSetProblems([{ name: ANCHOR_PACKAGE, version: '17.3.0' }], { releaseVersion: '17.4.0' }).some((p) => p.includes('nobody approved')),
      JSON.stringify(targetSetProblems([{ name: ANCHOR_PACKAGE, version: '17.3.0' }], { releaseVersion: '17.4.0' })),
    );
  }

  // ── 7. The message ────────────────────────────────────────────────────────
  battery('7. The failure text names what is absent, and only that');
  {
    const result = {
      ok: false,
      missing: [{ name: '@objectstack/runtime', version: '17.3.0', reason: 'not on the registry' }],
      rounds: 19,
      waitedMs: 900_000,
      checked: 69,
    };
    const text = formatFailure(result);
    t('it names the absent package', text.includes('@objectstack/runtime@17.3.0'), text.split('\n')[0].slice(9, 80));
    t('it does NOT name a package that was fine', !text.includes('@objectstack/cli'), 'no cli in the text');
    t('it says how many of how many', text.includes('1 of 69'), text.split('\n')[0].slice(9, 80));
    t('it points at the repair channel the maintainer actually has', text.includes('force: true'), 'force mentioned');
    t('the annotation is a single line', text.split('\n')[0].startsWith('::error::') && !text.split('\n')[1].startsWith('::'), 'one-line annotation');
    t(
      'the success text says what settled and how long it took',
      formatSuccess({ rounds: 3, waitedMs: 35_000, checked: 69 }).includes('69 published package(s)'),
      formatSuccess({ rounds: 3, waitedMs: 35_000, checked: 69 }).slice(10, 70),
    );
  }

  // ── 8. The probe ──────────────────────────────────────────────────────────
  battery('8. The registry probe: present, absent, and unreadable');
  {
    const packument = (versions) => ({
      ok: true,
      status: 200,
      json: async () => ({ versions: Object.fromEntries(versions.map((v) => [v, {}])) }),
    });
    let seen = null;
    const fetchImpl = async (url, init) => { seen = { url, init }; return packument(['17.2.0', '17.3.0']); };

    t('a version present in the packument reads as published', await probeVersion('@objectstack/cli', '17.3.0', { fetchImpl }) === true);
    t('a version absent from the packument reads as NOT published', await probeVersion('@objectstack/cli', '17.4.0', { fetchImpl }) === false);
    t('the scope separator is encoded for the registry', seen.url.endsWith('/@objectstack%2Fcli'), seen.url);
    t('it asks for the abbreviated packument', seen.init.headers.Accept.includes('install-v1+json'), seen.init.headers.Accept);

    const notFound = async () => ({ ok: false, status: 404, json: async () => ({}) });
    t('a 404 is an ABSENCE, not an unreadable registry', await probeVersion('@objectstack/new', '17.3.0', { fetchImpl: notFound }) === false);

    const boom = async () => ({ ok: false, status: 503, json: async () => ({}) });
    let threw = false;
    try {
      await probeVersion('@objectstack/cli', '17.3.0', { fetchImpl: boom });
    } catch (err) {
      threw = err instanceof RegistryUnreadable;
    }
    t('a 5xx THROWS rather than answering "absent"', threw, 'RegistryUnreadable');
  }

  // ── 9. The job summary ────────────────────────────────────────────────────
  battery('9. The job summary is written SYNCHRONOUSLY, before process.exit');
  {
    // This battery exists for a bug that was live in this file: the append was
    // `import('node:fs').then(...)`, a floating promise, and the caller's
    // `process.exit(await main())` discards pending microtasks. It wrote the
    // summary on NEITHER path while reading exactly like one that did — and a
    // deferred write cannot be told from a working one by inspection.
    const dir = mkdtempSync(join(tmpdir(), 'release-verify-npm-'));
    try {
      const file = join(dir, 'summary.md');
      appendStepSummary({ GITHUB_STEP_SUMMARY: file }, ['### line one', 'line two']);
      // Read IMMEDIATELY, with no await in between: a deferred write fails here.
      const written = readFileSync(file, 'utf8');
      t('the summary is on disk the instant the call returns', written.includes('### line one'), JSON.stringify(written));
      t('every line is written, not just the first', written.includes('line two'), JSON.stringify(written));

      appendStepSummary({ GITHUB_STEP_SUMMARY: file }, ['appended']);
      t('a second call APPENDS rather than replacing', readFileSync(file, 'utf8').includes('### line one'), 'both blocks present');

      let threw = false;
      try {
        appendStepSummary({ GITHUB_STEP_SUMMARY: join(dir, 'no', 'such', 'dir', 's.md') }, ['x']);
      } catch {
        threw = true;
      }
      t('an unwritable summary path is swallowed — it is not a publish failure', !threw, 'no throw');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── 10. The probe ─────────────────────────────────────────────────────────
  battery('10. The probe: the whole group in one read, three answers');
  {
    const GROUP = [
      { name: '@objectstack/cli', version: '17.5.0' },
      { name: '@objectstack/console', version: '17.5.0' },
      { name: '@objectstack/spec', version: '17.5.0' },
    ];
    // The audit of run 36540562567 at 08:05:53Z: cli and console readable, spec not.
    const window = stubRegistry({ never: ['@objectstack/spec'] });
    const answer = await probeGroup({ targets: GROUP, probe: window.probe });
    t('cli on npm and spec absent answers "unpublished"', answer.state === 'unpublished', JSON.stringify(answer));
    t('it names spec, and only spec', answer.missing.length === 1 && answer.missing[0].name === '@objectstack/spec', JSON.stringify(answer.missing));
    t('it read every package exactly once — one round, no retry', window.calls.length === GROUP.length, JSON.stringify(window.calls));

    const canary = await probeGroup({ targets: [GROUP[0]], probe: stubRegistry({ never: ['@objectstack/spec'] }).probe });
    t('OLD READING: the cli canary alone answers "published" at that same instant', canary.state === 'published', JSON.stringify(canary));

    const all = await probeGroup({ targets: GROUP, probe: stubRegistry().probe });
    t('the all-published control answers "published", naming nothing', all.state === 'published' && all.missing.length === 0 && all.checked === 3, JSON.stringify(all));

    const blind = await probeGroup({ targets: GROUP, probe: stubRegistry({ throwsFor: { '@objectstack/spec': 'GET … → HTTP 503' } }).probe });
    t('an unreadable package with none absent answers "unknown", never "published"', blind.state === 'unknown', JSON.stringify(blind));

    const mixed = await probeGroup({
      targets: GROUP,
      probe: stubRegistry({ never: ['@objectstack/console'], throwsFor: { '@objectstack/spec': 'GET … → HTTP 503' } }).probe,
    });
    t('one package absent and another unreadable answers "unpublished" — absence is evidence', mixed.state === 'unpublished', JSON.stringify(mixed));

    // The verifier's backoff absorbs a cold read; the probe does not wait for one.
    const cold = await probeGroup({ targets: GROUP, probe: stubRegistry({ coldReads: { '@objectstack/spec': 1 } }).probe });
    t('a cold read answers "unpublished" — the safe direction: the backfill waits for a later landing', cold.state === 'unpublished', JSON.stringify(cold));

    let refused = false;
    try {
      await probeGroup({ targets: [], probe: stubRegistry().probe });
    } catch (err) {
      refused = /NO targets/.test(String(err && err.message));
    }
    t('an empty target set is refused, exactly as the verifier refuses it', refused, 'refused');
  }

  // ── 11. The 17.5.0 window ─────────────────────────────────────────────────
  battery("11. The 17.5.0 publish window, replayed on npm's own clock");
  {
    // npm's own `time` field for 17.5.0, read off the registry: the first
    // package of the group, the canary, the package the 08:05:53Z audit still
    // had, and the last one.
    const LANDED = {
      '@objectstack/sdui-parser': '2026-09-29T07:54:59.851Z',
      '@objectstack/cli': '2026-09-29T07:58:57.256Z',
      '@objectstack/console': '2026-09-29T08:05:24.355Z',
      '@objectstack/spec': '2026-09-29T08:09:33.521Z',
    };
    const GROUP = Object.keys(LANDED).map((name) => ({ name, version: '17.5.0' }));
    const at = (ms) => async (name) => ms >= Date.parse(LANDED[name]);
    const group = async (ms) => (await probeGroup({ targets: GROUP, probe: at(ms) })).state;
    const canary = async (ms) => (await probeGroup({ targets: [GROUP[1]], probe: at(ms) })).state;
    const ms = (iso) => Date.parse(iso);

    t('before the first package lands: unpublished', (await group(ms('2026-09-29T07:54:00Z'))) === 'unpublished');
    t(
      'the instant cli lands: the canary says published, the group does not',
      (await canary(ms(LANDED['@objectstack/cli']))) === 'published' && (await group(ms(LANDED['@objectstack/cli']))) === 'unpublished',
    );
    t('08:05:53Z, the audit of run 36540562567: unpublished', (await group(ms('2026-09-29T08:05:53Z'))) === 'unpublished');
    t('08:09:32Z, a second before spec: unpublished', (await group(ms('2026-09-29T08:09:32Z'))) === 'unpublished');
    t('the instant spec lands, the last of the group: published', (await group(ms(LANDED['@objectstack/spec']))) === 'published');

    // A second-by-second sweep: the two readings disagree EXACTLY while cli is
    // on npm and spec is not, and the group reading is never early.
    let firstLie = null;
    let lastLie = null;
    let groupEarly = null;
    for (let now = ms('2026-09-29T07:54:00Z'); now <= ms('2026-09-29T08:12:00Z'); now += 1000) {
      const g = await group(now);
      if ((await canary(now)) === 'published' && g !== 'published') {
        firstLie ??= now;
        lastLie = now;
      }
      if (g === 'published' && now < ms(LANDED['@objectstack/spec'])) groupEarly ??= now;
    }
    t(
      'the canary reads published while the group is not from 07:58:58Z to 08:09:33Z, 10m35s of it',
      firstLie === ms('2026-09-29T07:58:58Z') && lastLie === ms('2026-09-29T08:09:33Z'),
      `${firstLie && new Date(firstLie).toISOString()} .. ${lastLie && new Date(lastLie).toISOString()}`,
    );
    t('the group reading never says published before spec lands', groupEarly === null, String(groupEarly && new Date(groupEarly).toISOString()));
  }

  // ── 12. The audit step itself ─────────────────────────────────────────────
  battery('12. The audit step backfills only a version whose whole group is on npm, and no publish or image build of it is in flight');
  {
    // The step's REAL text, read out of release.yml, run by bash the way
    // Actions runs it, in a throwaway repository: base (1.0.0) -> the version
    // commit (1.1.0) -> a landing -> a landing that adds a package no release
    // of 1.1.0 contains. The release scripts it calls are this checkout's; npm,
    // the GitHub API and ghcr are stubs.
    let script = null;
    let unreadable = '';
    try {
      script = workflowStepScript(readFileSync(RELEASE_WORKFLOW, 'utf8'), AUDIT_STEP_NAME);
    } catch (err) {
      unreadable = err instanceof Error ? err.message : String(err);
    }
    t('the audit step is read out of release.yml itself, not a copy of it', script !== null, unreadable);
    let refusedMissing = false;
    try {
      workflowStepScript('jobs:\n  a:\n    steps:\n      - name: Something else\n        run: |\n          true\n', AUDIT_STEP_NAME);
    } catch {
      refusedMissing = true;
    }
    t('a workflow without that step is refused, never simulated as an empty script', refusedMissing);

    const root = mkdtempSync(join(tmpdir(), 'release-verify-npm-audit-'));
    const registry = await stubRegistryServer();
    const actions = await stubActionsApi();
    try {
      const repo = join(root, 'repo');
      mkdirSync(repo);
      const g = (...args) => {
        const r = spawnSync('git', [
          '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid',
          '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args,
        ], { cwd: repo, encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`git ${args.join(' ')} exited ${r.status}: ${r.stderr}`);
        return r.stdout.trim();
      };
      const writePkg = (dir, name, version) => {
        mkdirSync(join(repo, 'packages', dir), { recursive: true });
        writeFileSync(join(repo, 'packages', dir, 'package.json'), `${JSON.stringify({ name, version }, null, 2)}\n`);
        // A package with no CHANGELOG owes no Release.
        writeFileSync(join(repo, 'packages', dir, 'CHANGELOG.md'), `# ${name}\n\n## ${version}\n\n- entry\n`);
      };
      const commit = (message) => {
        g('add', '-A');
        g('commit', '-q', '-m', message);
        return g('rev-parse', 'HEAD');
      };
      g('init', '-q', '-b', 'main');
      writeFileSync(join(repo, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
      writePkg('cli', '@objectstack/cli', '1.0.0');
      writePkg('spec', '@objectstack/spec', '1.0.0');
      mkdirSync(join(repo, '.changeset'));
      writeFileSync(join(repo, '.changeset', 'README.md'), 'what a changeset is\n');
      writeFileSync(join(repo, '.changeset', 'consumed.md'), "---\n'@objectstack/cli': minor\n---\n\nconsumed\n");
      const base = commit('base');
      // A landing the Version Packages PR was never refreshed over: the
      // version commit carries its changeset and does not consume it.
      writeFileSync(join(repo, '.changeset', 'landed-behind.md'), "---\n'@objectstack/cli': patch\n---\n\nbehind\n");
      const behind = commit('a landing behind the Version Packages PR');
      writePkg('cli', '@objectstack/cli', '1.1.0');
      writePkg('spec', '@objectstack/spec', '1.1.0');
      rmSync(join(repo, '.changeset', 'consumed.md'));
      const vc = commit('chore: version packages');
      writeFileSync(join(repo, 'one.txt'), 'one\n');
      const landing = commit('a landing during the publish');
      writePkg('fresh', '@objectstack/fresh', '1.1.0');
      const freshLanding = commit('a package that no release of 1.1.0 contains');
      // A second line of history, whose version commit has a third package.
      g('checkout', '-q', '-B', 'three', base);
      writePkg('cli', '@objectstack/cli', '1.1.0');
      writePkg('spec', '@objectstack/spec', '1.1.0');
      writePkg('mid', '@objectstack/mid', '1.1.0');
      const vc3 = commit('chore: version packages, three of them');
      writeFileSync(join(repo, 'two.txt'), 'two\n');
      const landing3 = commit('a landing after the publish');
      // After every commit, so `git add -A` never took it: the step runs
      // `node scripts/…` from the repository root, and these are ours.
      symlinkSync(SCRIPTS_DIR, join(repo, 'scripts'));
      const bin = join(root, 'bin');
      writeStubBin(bin);
      const scriptFile = join(root, 'audit-step.sh');
      if (script !== null) writeFileSync(scriptFile, script);

      const pages = [
        { tag_name: '@objectstack/cli@1.1.0', assets: [] },
        { tag_name: '@objectstack/spec@1.1.0', assets: [{ name: 'spec-changes.json' }] },
      ];
      const askedActions = (r) => r.actionsAsked.filter((a) => a.includes('/actions/'));
      let runs = 0;
      const audit = async ({ event = 'push', before, head, present, broken = [], releases = false, releasesBroken = false, image = false, flight = {}, token = 'stub' }) => {
        runs += 1;
        const temp = join(root, `run-${runs}`);
        mkdirSync(temp);
        g('checkout', '-q', '--detach', head);
        registry.set({ present, broken });
        // `releases`: true for every page of 1.1.0, or the pages there are.
        actions.set({ ...flight, releases: releases === true ? pages : releases || [], releasesBroken });
        const env = {
          PATH: `${bin}:${dirname(process.execPath)}:${process.env.PATH ?? ''}`,
          HOME: process.env.HOME ?? root,
          SHA: head,
          EVENT: event,
          BEFORE: before ?? '',
          GH_TOKEN: token,
          GITHUB_API_URL: actions.url,
          GITHUB_RUN_ID: '9999',
          GITHUB_REPOSITORY: 'objectstack-ai/objectstack',
          GITHUB_OUTPUT: join(temp, 'output'),
          GITHUB_STEP_SUMMARY: join(temp, 'summary.md'),
          RUNNER_TEMP: temp,
          npm_config_registry: registry.url,
          STUB_NPM_PRESENT: present.join(','),
          STUB_GHCR: image ? 'present' : 'absent',
        };
        const r = script === null ? { status: -1, stdout: '', stderr: 'no script' } : await runAsActions({ scriptFile, cwd: repo, env });
        const summary = existsSync(env.GITHUB_STEP_SUMMARY) ? readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8') : '';
        return { ...r, outputs: readOutputs(env.GITHUB_OUTPUT), summary, asked: [...registry.asked], actionsAsked: [...actions.asked] };
      };
      const said = (r) => `exit ${r.status}; outputs ${JSON.stringify(r.outputs)}; asked ${JSON.stringify(r.asked)}; ${r.stderr.trim().split('\n').slice(-2).join(' | ')}`;
      const backfills = (r) => r.outputs['image-missing'] === 'true' || r.outputs['releases-missing'] === 'true';

      // THE pin: the 17.5.0 window. cli is on npm, spec is not; nothing is
      // backfilled yet, and the image is missing.
      const inWindow = await audit({ before: vc, head: landing, present: ['@objectstack/cli@1.1.0', '@objectstack/spec@1.0.0'] });
      t('IN THE WINDOW (cli on npm, spec not): the audit stays green', inWindow.status === 0, said(inWindow));
      t('...and requests NO image build, though the image is missing', inWindow.outputs['image-missing'] === undefined, said(inWindow));
      t('...and backfills NO GitHub Release, though they are missing', inWindow.outputs['releases-missing'] === undefined, said(inWindow));
      t(
        '...and says why, naming the package npm does not have yet',
        /::notice::.*1 of 2 package\(s\).*@objectstack\/spec@1\.1\.0/.test(inWindow.stdout) && /not fully on npm yet/.test(inWindow.summary),
        said(inWindow),
      );

      // The all-published control: the same landing, spec now on npm.
      const done = await audit({ before: vc, head: landing, present: ['@objectstack/cli@1.1.0', '@objectstack/spec@1.1.0'] });
      t('CONTROL (the whole group on npm, image missing): the backfill branch requests the image', done.status === 0 && done.outputs['image-missing'] === 'true', said(done));
      t('CONTROL: ...and backfills the missing GitHub Releases', done.outputs['releases-missing'] === 'true', said(done));

      const complete = await audit({ before: vc, head: landing, present: ['@objectstack/cli@1.1.0', '@objectstack/spec@1.1.0'], releases: true, image: true });
      t(
        'nothing missing: no backfill, and the group is never read — the common path pays no registry reads',
        complete.status === 0 && !backfills(complete) && complete.asked.length === 0,
        said(complete),
      );

      const blind = await audit({ before: vc, head: landing, present: ['@objectstack/cli@1.1.0'], broken: ['@objectstack/spec'] });
      t(
        'npm unreadable for spec: no backfill off a guess, and a warning says so',
        blind.status === 0 && !backfills(blind) && /::warning::.*could not be read/.test(blind.stdout),
        said(blind),
      );

      // The version push itself: cli is not on npm, so this is a PUBLISH,
      // decided by the cli reading exactly as before — never a backfill.
      const versionPush = await audit({ before: base, head: vc, present: ['@objectstack/cli@1.0.0', '@objectstack/spec@1.0.0'] });
      t('the version push, cli absent: the publish predicate still queues the publish', versionPush.status === 0 && versionPush.outputs['publish-pending'] === 'true', said(versionPush));
      t('...and neither backfills nor reads the group', !backfills(versionPush) && versionPush.asked.length === 0, said(versionPush));
      // The publish moment names what the version commit ships without a
      // CHANGELOG entry -- reported, never refused.
      const unconsumedLine = versionPush.stdout.split('\n').find((line) => line.startsWith('::warning::')) ?? '';
      t(
        "the version push warns of the changeset its version commit did not consume, naming the commit that added it, and still queues",
        versionPush.outputs['publish-pending'] === 'true' &&
          unconsumedLine.startsWith('::warning::1 changeset(s) from 1 commit(s)') &&
          unconsumedLine.endsWith(`.changeset/landed-behind.md (${behind.slice(0, 10)})`),
        said(versionPush),
      );
      t(
        '...neither the changeset it consumed nor README.md is named, and the job summary carries the section',
        !/consumed\.md|README/.test(unconsumedLine) && /### 1 changeset\(s\) ship in 1\.1\.0 without a CHANGELOG entry/.test(versionPush.summary),
        said(versionPush),
      );
      t(
        'a landing that does not queue the publish reports no changesets: the list belongs to the run the approver opens',
        !/CHANGELOG entry|Changesets:/.test(inWindow.stdout + inWindow.summary + done.stdout + complete.stdout),
        said(inWindow),
      );

      // The set is the VERSION COMMIT's workspace: a package that landed after
      // it, and that no release of 1.1.0 contains, is not asked about.
      const later = await audit({ before: landing, head: freshLanding, present: ['@objectstack/cli@1.1.0', '@objectstack/spec@1.1.0'] });
      t("a later landing's new package does not hold the backfill back: the image is requested", later.status === 0 && later.outputs['image-missing'] === 'true', said(later));
      t('...because the group read is the version commit\'s: the new package is never asked about', later.asked.length === 2 && !later.asked.includes('@objectstack/fresh'), said(later));

      // The 17.6.0 race: npm settled before the publish job reached its own
      // Releases step, and a landing's audit wrote the same Releases beside it.
      // The two writers are in different runs, so the audit asks the Actions
      // API whether this version's publish is in flight elsewhere.
      const whole = ['@objectstack/cli@1.1.0', '@objectstack/spec@1.1.0'];
      const flying = await audit({ before: vc, head: landing, present: whole, flight: { publishing: '1.1.0' } });
      t('PUBLISH IN FLIGHT in another run (the whole group on npm, Releases missing): the audit stays green', flying.status === 0, said(flying));
      t('...and backfills NO GitHub Release beside it', flying.outputs['releases-missing'] === undefined, said(flying));
      t(
        '...and says why, naming the run the publish is in flight in',
        /::notice::1\.1\.0's GitHub Releases .* its publish is still in flight .*run 4242/.test(flying.stdout),
        said(flying),
      );
      t(
        'CONTROL: the backfill above passed THROUGH the in-flight read, which found nothing in flight',
        done.actionsAsked.some((a) => /\/actions\/workflows\/release\.yml\/runs\?status=in_progress/.test(a)) && done.actionsAsked.every((a) => a.startsWith('GET ')),
        JSON.stringify(done.actionsAsked),
      );
      const other = await audit({ before: vc, head: landing, present: whole, flight: { publishing: '1.2.0' } });
      t('a publish of ANOTHER version in flight does not hold this one back: the Releases are backfilled', other.outputs['releases-missing'] === 'true', said(other));
      t('...and the image is requested', other.outputs['image-missing'] === 'true', said(other));
      const unreadable = await audit({ before: vc, head: landing, present: whole, flight: { broken: true } });
      t(
        'the Actions API unreadable: the audit stays green, backfills no GitHub Release off a guess, and a warning says so',
        unreadable.status === 0 && unreadable.outputs['releases-missing'] === undefined &&
          /::warning::1\.1\.0's GitHub Releases .* could not be read \(.*HTTP 503/.test(unreadable.stdout),
        said(unreadable),
      );
      t(
        '...and requests no image build off a guess either, with a warning that names the unread image build',
        unreadable.outputs['image-missing'] === undefined &&
          /::warning::No ghcr image for 1\.1\.0 .* still building it could not be read \(.*HTTP 503/.test(unreadable.stdout),
        said(unreadable),
      );
      t(
        'nothing missing: the in-flight read is never asked — the common path pays no Actions reads',
        askedActions(complete).length === 0,
        JSON.stringify(complete.actionsAsked),
      );

      // The image half of the 17.6.0 race: npm settled, and the publishing
      // run's `docker` job (needs: publish) had not been created yet, so both
      // runs built and pushed 17.6.0's image. The same read answers it.
      t(
        'PUBLISH IN FLIGHT (its docker job not created yet): no image build is requested beside it',
        flying.outputs['image-missing'] === undefined,
        said(flying),
      );
      t(
        '...and a notice says why, naming the run whose image build is not finished',
        /::notice::No ghcr image for 1\.1\.0 yet, but its publishing run has not finished building it .*run 4242 .*Docker image not yet created/.test(flying.stdout),
        said(flying),
      );
      const published = await audit({ before: vc, head: landing, present: whole, releases: true, flight: { publishing: '1.1.0', publishStatus: 'completed' } });
      t(
        'the publish job completed, its docker job not created yet (Releases present): no image build is requested',
        published.status === 0 && published.outputs['image-missing'] === undefined && published.outputs['releases-missing'] === undefined &&
          /::notice::No ghcr image for 1\.1\.0 yet/.test(published.stdout),
        said(published),
      );
      t(
        '...because Releases present no longer skips the in-flight read: the image asks it',
        published.actionsAsked.some((a) => /\/actions\/runs\/4242\/jobs/.test(a)) && published.actionsAsked.every((a) => a.startsWith('GET ')),
        JSON.stringify(published.actionsAsked),
      );
      const building = await audit({ before: vc, head: landing, present: whole, flight: { publishing: '1.1.0', publishStatus: 'completed', docker: 'in_progress' } });
      t(
        'the publishing run\'s docker job in_progress: no image build is requested, while the Releases are backfilled',
        building.outputs['image-missing'] === undefined && building.outputs['releases-missing'] === 'true',
        said(building),
      );
      const built = await audit({ before: vc, head: landing, present: whole, flight: { publishing: '1.1.0', publishStatus: 'completed', docker: 'completed' } });
      t(
        'its docker job completed and the image is absent: the image is requested (the repair)',
        built.status === 0 && built.outputs['image-missing'] === 'true',
        said(built),
      );
      const shipped = await audit({ before: vc, head: landing, present: whole, image: true, flight: { publishing: '1.1.0', publishStatus: 'completed', docker: 'completed' } });
      t(
        'its docker job completed and the image is present: no image build is requested',
        shipped.status === 0 && shipped.outputs['image-missing'] === undefined && /ghcr: image for 1\.1\.0 is present\./.test(shipped.stdout),
        said(shipped),
      );
      const unasked = await audit({ before: vc, head: landing, present: whole, token: '' });
      t(
        'the in-flight read cannot run at all: the audit stays green, backfills nothing, and warns for the Releases and the image',
        unasked.status === 0 && !backfills(unasked) &&
          /::warning::1\.1\.0's GitHub Releases .* could not be asked/.test(unasked.stdout) &&
          /::warning::No ghcr image for 1\.1\.0 .* could not be asked/.test(unasked.stdout),
        said(unasked),
      );

      // 19.1.0: GitHub answered 500 to the create of ONE page that is neither
      // cli's nor spec's, and an audit that read those two said "present" from
      // then on (#47451). `mid` is
      // that third package.
      const three = { before: vc3, head: landing3, present: [...whole, '@objectstack/mid@1.1.0'], image: true };
      const midPage = { tag_name: '@objectstack/mid@1.1.0', assets: [] };
      const claimsPresent = (r) => /GitHub Releases \+ the ADR-0087 D4 asset are present/.test(r.stdout);

      const hole = await audit({ ...three, releases: pages });
      t('ONE PAGE MISSING, neither cli nor spec: the audit stays green and requests the Releases backfill', hole.status === 0 && hole.outputs['releases-missing'] === 'true', said(hole));
      t(
        '...names that page and no other, and never says the pages are present',
        /::warning::1\.1\.0 is on npm but .* incomplete \(#4900\): @objectstack\/mid@1\.1\.0 — backfilling\./.test(hole.stdout) && !claimsPresent(hole),
        hole.stdout,
      );
      t('...and hands the backfill the version commit\'s tree', Boolean(hole.outputs['version-tree']) && hole.outputs['version-commit'] === vc3, said(hole));
      const filled = await audit({ ...three, releases: [...pages, midPage] });
      t('CONTROL: that page there too, nothing is backfilled and all 3 are said to be present', filled.status === 0 && !backfills(filled) && /All 3 GitHub Releases/.test(filled.stdout) && claimsPresent(filled), said(filled));
      const racing = await audit({ ...three, releases: pages, flight: { publishing: '1.1.0' } });
      t(
        'the same page missing while its publish is in flight: named, and not backfilled beside it',
        racing.status === 0 && !backfills(racing) && /::notice::1\.1\.0's GitHub Releases .*@objectstack\/mid@1\.1\.0.* its publish is still in flight/.test(racing.stdout),
        said(racing),
      );
      const noAsset = await audit({ ...three, releases: [{ ...pages[1], assets: [] }, pages[0], midPage] });
      t(
        'every page there but spec\'s has no spec-changes.json: the backfill is requested and the asset named',
        noAsset.outputs['releases-missing'] === 'true' && /: spec-changes\.json on @objectstack\/spec@1\.1\.0 — backfilling/.test(noAsset.stdout),
        said(noAsset),
      );
      const dark = await audit({ ...three, releases: [...pages, midPage], releasesBroken: true });
      t(
        'the Releases API unreadable: green, nothing backfilled off a guess, and a warning says NOT MEASURED',
        dark.status === 0 && !backfills(dark) && /::warning::.*3 GitHub Releases of 1\.1\.0 exist was NOT MEASURED \(.*failed: 503/.test(dark.stdout),
        said(dark),
      );
      t('...and it never says the pages are present', !claimsPresent(dark), dark.stdout);
      const darkNoImage = await audit({ ...three, releasesBroken: true, image: false });
      t(
        '...nor holds the image back: a missing image is requested all the same',
        darkNoImage.status === 0 && darkNoImage.outputs['image-missing'] === 'true' && darkNoImage.outputs['releases-missing'] === undefined && !claimsPresent(darkNoImage),
        said(darkNoImage),
      );
      const notOwed = await audit({ before: landing, head: freshLanding, present: whole, releases: true, image: true });
      t(
        'a package that landed after the version commit owes it no page: the 2 of the release are all there are',
        notOwed.status === 0 && !backfills(notOwed) && /All 2 GitHub Releases/.test(notOwed.stdout),
        said(notOwed),
      );
    } finally {
      await registry.close();
      await actions.close();
      rmSync(root, { recursive: true, force: true });
    }
  }

  // ── 13. The backfill's tree ───────────────────────────────────────────────
  battery('13. The backfill builds from the version commit\'s tree, as the publish does');
  {
    // The audit step, the three backfill steps and the publish job's D4 step,
    // each from its own text in release.yml, with each step's `env:` read from
    // there too. The throwaway repository is base (1.0.0) -> the version
    // commit (1.1.0) -> a landing that moved packages/spec/src. The audit runs
    // on that landing, as `github.sha`.
    const workflowText = readFileSync(RELEASE_WORKFLOW, 'utf8');
    /** @type {Record<string, { script: string; env: Record<string, string> }>} */
    const steps = {};
    let unreadable = '';
    for (const name of [AUDIT_STEP_NAME, ...BACKFILL_STEP_NAMES, PUBLISH_D4_STEP_NAME]) {
      try {
        steps[name] = { script: workflowStepScript(workflowText, name), env: workflowStepEnv(workflowText, name) };
      } catch (err) {
        unreadable += `${name}: ${err instanceof Error ? err.message : String(err)}; `;
      }
    }
    const readable = unreadable === '';
    t('the audit, the three backfill steps and the publish job\'s D4 step are read out of release.yml itself', readable, unreadable);

    const root = mkdtempSync(join(tmpdir(), 'release-verify-npm-backfill-'));
    const registry = await stubRegistryServer();
    const api = await stubReleasesApi();
    try {
      const repo = join(root, 'repo');
      mkdirSync(repo);
      const g = (...args) => {
        const r = spawnSync('git', [
          '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid',
          '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args,
        ], { cwd: repo, encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`git ${args.join(' ')} exited ${r.status}: ${r.stderr}`);
        return r.stdout.trim();
      };
      const write = (rel, text) => {
        mkdirSync(dirname(join(repo, rel)), { recursive: true });
        writeFileSync(join(repo, rel), text);
      };
      const writePkg = (dir, name, version) => write(`packages/${dir}/package.json`, `${JSON.stringify({ name, version }, null, 2)}\n`);
      const commit = (message) => {
        g('add', '-A');
        g('commit', '-q', '-m', message);
        return g('rev-parse', 'HEAD');
      };
      g('init', '-q', '-b', 'main');
      write('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
      for (const name of scriptClosure(BACKFILL_FIXTURE_SCRIPTS)) {
        write(`scripts/${name}`, readFileSync(join(SCRIPTS_DIR, name), 'utf8'));
      }
      writePkg('cli', '@objectstack/cli', '1.0.0');
      writePkg('spec', '@objectstack/spec', '1.0.0');
      write('packages/cli/CHANGELOG.md', '# @objectstack/cli\n\n## 1.0.0\n\n- base\n');
      write('packages/spec/CHANGELOG.md', '# @objectstack/spec\n\n## 1.0.0\n\n- base\n');
      write('packages/spec/src/registry.ts', "export const REGISTRY = ['one'];\n");
      commit('base');
      writePkg('cli', '@objectstack/cli', '1.1.0');
      writePkg('spec', '@objectstack/spec', '1.1.0');
      write('packages/cli/CHANGELOG.md', '# @objectstack/cli\n\n## 1.1.0\n\n- the release\n\n## 1.0.0\n\n- base\n');
      // Over the Releases API's limit, so the spec body is truncated and
      // carries its CHANGELOG permalink, the ref this battery reads.
      const longEntry = Array.from({ length: 2000 }, (_, i) => `- change ${i}: ${'x'.repeat(80)}`).join('\n');
      write('packages/spec/CHANGELOG.md', `# @objectstack/spec\n\n## 1.1.0\n\n${longEntry}\n\n## 1.0.0\n\n- base\n`);
      const vc = commit('chore: version packages');
      write('packages/spec/src/registry.ts', "export const REGISTRY = ['one', 'two'];\n");
      const landing = commit('a landing that moved packages/spec/src after the version commit');
      g('checkout', '-q', '--detach', landing);

      const bin = join(root, 'bin');
      writeBackfillStubBin(bin);
      const present = ['@objectstack/cli@1.0.0', '@objectstack/spec@1.0.0', '@objectstack/cli@1.1.0', '@objectstack/spec@1.1.0'];
      registry.set({ present });

      let runs = 0;
      /** Run one step's text the way Actions runs it, in the workspace, with the step's resolved env. */
      const runStep = async (name, known) => {
        runs += 1;
        const temp = join(root, `step-${runs}`);
        mkdirSync(join(temp, 'uploads'), { recursive: true });
        const scriptFile = join(temp, 'step.sh');
        writeFileSync(scriptFile, steps[name].script);
        const env = {
          PATH: `${bin}:${dirname(process.execPath)}:${process.env.PATH ?? ''}`,
          HOME: process.env.HOME ?? root,
          GITHUB_SHA: landing,
          GITHUB_REPOSITORY: 'objectstack-ai/objectstack',
          GITHUB_SERVER_URL: 'https://github.com',
          GITHUB_API_URL: api.url,
          GITHUB_WORKSPACE: repo,
          GITHUB_OUTPUT: join(temp, 'output'),
          GITHUB_STEP_SUMMARY: join(temp, 'summary.md'),
          RUNNER_TEMP: temp,
          npm_config_registry: registry.url,
          STUB_NPM_PRESENT: present.join(','),
          STUB_GHCR: 'present',
          STUB_LOG: join(temp, 'stub.log'),
          STUB_UPLOADS: join(temp, 'uploads'),
          ...resolveStepEnv(steps[name].env, known),
        };
        const r = await runAsActions({ scriptFile, cwd: env.GITHUB_WORKSPACE, env });
        const log = existsSync(env.STUB_LOG) ? readFileSync(env.STUB_LOG, 'utf8').split('\n').filter(Boolean) : [];
        return { ...r, temp, outputs: readOutputs(env.GITHUB_OUTPUT), log };
      };
      const said = (r) => `exit ${r.status}; log ${JSON.stringify(r.log)}; ${r.stderr.trim().split('\n').slice(-2).join(' | ')}`;
      const real = (p) => (existsSync(p) ? realpathSync(p) : p);
      const ranIn = (r, verb) => r.log.filter((line) => line.startsWith(`${verb}\t`)).map((line) => real(line.split('\t')[1]));
      const MANIFEST = 'packages/spec/spec-changes.json';
      const GUIDE = 'packages/spec/protocol-upgrade-guide.md';
      const SPEC_UPLOAD = '_objectstack_spec_1.1.0__spec-changes.json';
      const GUIDE_UPLOAD = '_objectstack_spec_1.1.0__protocol-upgrade-guide.md';

      let envResolved = readable;
      let envProblem = '';
      const known = { 'secrets.GITHUB_TOKEN': 'stub' };
      const tryStep = async (name, extra) => {
        try {
          return await runStep(name, { ...known, ...extra });
        } catch (err) {
          envResolved = false;
          envProblem += `${name}: ${err instanceof Error ? err.message : String(err)}; `;
          return { status: -1, stdout: '', stderr: envProblem, temp: '', outputs: {}, log: [] };
        }
      };

      // What the publish job builds: its D4 step, in a checkout of the version
      // commit (its `ref:`). And the control: the same step in the landing's
      // tree, which is what the backfill used to build from.
      const publishTree = join(root, 'publish');
      g('worktree', 'add', '--quiet', '--detach', publishTree, vc);
      const landingTree = join(root, 'landing');
      g('worktree', 'add', '--quiet', '--detach', landingTree, landing);
      const publishD4 = async (tree, onNpm = present) => {
        if (!readable) return { status: -1, manifest: '', guide: '', stderr: '' };
        runs += 1;
        const temp = join(root, `step-${runs}`);
        mkdirSync(temp, { recursive: true });
        const scriptFile = join(temp, 'step.sh');
        writeFileSync(scriptFile, steps[PUBLISH_D4_STEP_NAME].script);
        let resolved;
        try {
          resolved = resolveStepEnv(steps[PUBLISH_D4_STEP_NAME].env, { 'steps.guards.outputs.version': '1.1.0' });
        } catch (err) {
          envResolved = false;
          envProblem += `${PUBLISH_D4_STEP_NAME}: ${err instanceof Error ? err.message : String(err)}; `;
          return { status: -1, manifest: '', guide: '', stderr: envProblem };
        }
        const env = {
          PATH: `${bin}:${dirname(process.execPath)}:${process.env.PATH ?? ''}`,
          HOME: process.env.HOME ?? root,
          STUB_NPM_PRESENT: onNpm.join(','),
          STUB_LOG: join(temp, 'stub.log'),
          ...resolved,
        };
        const r = await runAsActions({ scriptFile, cwd: tree, env });
        const manifest = existsSync(join(tree, MANIFEST)) ? readFileSync(join(tree, MANIFEST), 'utf8') : '';
        const guide = existsSync(join(tree, GUIDE)) ? readFileSync(join(tree, GUIDE), 'utf8') : '';
        return { ...r, manifest, guide };
      };
      const published = await publishD4(publishTree);
      const fromLanding = await publishD4(landingTree);
      t(
        'FIXTURE: the landing really moved packages/spec/src — a manifest built in its tree differs from the publish job\'s',
        published.status === 0 && fromLanding.status === 0 && published.manifest !== '' && fromLanding.manifest !== ''
          && published.manifest !== fromLanding.manifest && fromLanding.manifest.includes("'two'"),
        `publish exit ${published.status}, landing exit ${fromLanding.status}; ${published.stderr ?? ''}`,
      );
      t(
        'FIXTURE: the publish job\'s D4 step writes the upgrade guide into the package, and the landing\'s differs',
        published.guide !== '' && fromLanding.guide !== '' && published.guide !== fromLanding.guide,
        `publish guide ${published.guide.length} bytes, landing guide ${fromLanding.guide.length} bytes`,
      );

      // The previous release, with daily `next` snapshots on npm in the order npm
      // lists them (semver, so after the last stable version). #46435.
      const comparedWith = async (...versions) => {
        const r = await publishD4(publishTree, versions.map((v) => `@objectstack/spec@${v}`));
        return r.status === 0 ? JSON.parse(r.manifest).release.from : `exit ${r.status}: ${r.stderr}`;
      };
      const overSnapshots = await comparedWith('0.0.0-next-20261228021641', '1.0.0', '1.1.0-next.20261228.1', '1.1.0-next.20270104.12');
      t('the per-release section compares with the last RELEASE, never with a daily snapshot after it', overSnapshots === '1.0.0', overSnapshots);
      const overCandidate = await comparedWith('1.0.0', '1.1.0-next.3', '1.1.0-next.20261228.1');
      t('...and a release candidate (`X.Y.Z-next.N`) still counts as one', overCandidate === '1.1.0-next.3', overCandidate);

      // The audit, on the landing: everything on npm, no Releases, image present.
      const audit = readable
        ? await tryStep(AUDIT_STEP_NAME, { 'github.sha': landing, 'github.event_name': 'push', 'github.event.before': vc })
        : { status: -1, outputs: {}, log: [], stderr: '' };
      const tree = audit.outputs['version-tree'] ?? '';
      const treeHead = tree && existsSync(tree) ? spawnSync('git', ['-C', tree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim() : '';
      t(
        'the audit requests the Releases backfill and names a tree that is at the version commit',
        audit.status === 0 && audit.outputs['releases-missing'] === 'true' && audit.outputs['version-commit'] === vc && treeHead === vc,
        `exit ${audit.status}; outputs ${JSON.stringify(audit.outputs)}; tree head ${treeHead}; ${String(audit.stderr).trim().split('\n').slice(-2).join(' | ')}`,
      );

      const fromAudit = {
        'steps.audit.outputs.version': audit.outputs.version ?? '',
        'steps.audit.outputs.version-commit': audit.outputs['version-commit'] ?? '',
        'steps.audit.outputs.version-tree': tree,
      };
      const installRun = readable ? await tryStep(BACKFILL_STEP_NAMES[0], fromAudit) : null;
      t(
        'install: the version commit\'s tree is installed, never the checkout (github.sha)',
        installRun !== null && installRun.status === 0 && ranIn(installRun, 'install').length === 1
          && ranIn(installRun, 'install')[0] === real(tree),
        installRun ? said(installRun) : 'not run',
      );

      api.reset();
      const releasesRun = readable ? await tryStep(BACKFILL_STEP_NAMES[1], fromAudit) : null;
      const posts = [...api.posts];
      t(
        'Releases: every Release is created with target_commitish = the version commit, never the landing',
        releasesRun !== null && releasesRun.status === 0 && posts.length === 2 && posts.every((p) => p.target_commitish === vc),
        `${releasesRun ? said(releasesRun) : 'not run'}; posted ${JSON.stringify(posts.map((p) => [p.tag_name, p.target_commitish]))}`,
      );
      const specBody = posts.find((p) => p.tag_name === '@objectstack/spec@1.1.0')?.body ?? '';
      t(
        '...and the truncated spec body links CHANGELOG.md at the version commit',
        specBody.includes(`/blob/${vc}/packages/spec/CHANGELOG.md#`) && !specBody.includes(landing),
        specBody.slice(0, 400),
      );

      const d4Run = readable ? await tryStep(BACKFILL_STEP_NAMES[2], fromAudit) : null;
      const attached = d4Run && existsSync(join(d4Run.temp, 'uploads', SPEC_UPLOAD))
        ? readFileSync(join(d4Run.temp, 'uploads', SPEC_UPLOAD), 'utf8')
        : '';
      const attachedGuide = d4Run && existsSync(join(d4Run.temp, 'uploads', GUIDE_UPLOAD))
        ? readFileSync(join(d4Run.temp, 'uploads', GUIDE_UPLOAD), 'utf8')
        : '';
      t(
        'D4: the generator runs in the version commit\'s tree, and the asset is uploaded from there',
        d4Run !== null && d4Run.status === 0 && ranIn(d4Run, 'generate').join() === real(tree) && ranIn(d4Run, 'upload').join() === real(tree),
        d4Run ? said(d4Run) : 'not run',
      );
      // THE pin: the bytes a repair attaches are the bytes the publish built.
      t(
        'D4: the attached spec-changes.json is byte-identical to the publish job\'s manifest',
        attached !== '' && attached === published.manifest,
        `attached ${attached.length} bytes, publish ${published.manifest.length} bytes; landing-tree build equal: ${attached === fromLanding.manifest}`,
      );
      t(
        'D4: the upgrade guide is generated in the version commit\'s tree and attached byte-identical to the publish job\'s',
        d4Run !== null && ranIn(d4Run, 'guide').join() === real(tree)
          && attachedGuide !== '' && attachedGuide === published.guide,
        `attached guide ${attachedGuide.length} bytes, publish guide ${published.guide.length} bytes; ${d4Run ? said(d4Run) : 'not run'}`,
      );

      // Refusals: no tree named, and a tree that is not the version commit.
      const refuses = async (versionTree) => {
        api.reset();
        const rs = [];
        for (const name of BACKFILL_STEP_NAMES) rs.push(readable ? await tryStep(name, { ...fromAudit, 'steps.audit.outputs.version-tree': versionTree }) : null);
        return {
          ok: rs.every((r) => r !== null && r.status !== 0 && r.log.length === 0) && api.posts.length === 0,
          detail: rs.map((r) => (r ? said(r) : 'not run')).join(' || '),
        };
      };
      const noTree = await refuses('');
      t('an audit that named no tree: every backfill step refuses, and nothing is installed, created or attached', noTree.ok, noTree.detail);
      const wrongTree = await refuses(landingTree);
      t('a tree that is not at the version commit (the landing\'s): every backfill step refuses', wrongTree.ok, wrongTree.detail);

      t('every step\'s env resolved against the values the job sets', envResolved, envProblem);
    } finally {
      await api.close();
      await registry.close();
      rmSync(root, { recursive: true, force: true });
    }
  }

  // ── 14. The 18.0.0 window ─────────────────────────────────────────────────
  battery('14. The 18.0.0 publish window: console readable at +16m22s, past the old 900 s');
  {
    // npm's own `time` field for 18.0.0 (run 39421537775, job 118624531794):
    // the first package of the group, the anchor, the largest tarball, and the
    // package the 900 s budget ran out on, readable 16m22s after the first read.
    const STARTED = Date.parse('2026-10-20T12:41:37Z');
    const LANDED = {
      '@objectstack/sdui-parser': '2026-10-20T12:40:32.440Z',
      '@objectstack/cli': '2026-10-20T12:44:06.409Z',
      '@objectstack/spec': '2026-10-20T12:51:40.837Z',
      '@objectstack/console': '2026-10-20T12:57:59.327Z',
    };
    const CONSOLE = '@objectstack/console';
    const GROUP = Object.keys(LANDED).sort().map((name) => ({ name, version: '18.0.0' }));
    // npm's clock, driven by the stub sleep: a round reads the registry at
    // STARTED plus every wait taken so far. Probing is taken as instant, so
    // each round reads no later than the real step's did — a green here is
    // one the real step would also have seen.
    const replay = (landed) => {
      const waits = [];
      const reads = [];
      let waited = 0;
      return {
        waits,
        reads,
        sleep: async (ms) => { waits.push(ms); waited += ms; },
        probe: async (name) => {
          const now = STARTED + waited;
          reads.push({ name, now });
          return landed[name] !== undefined && now >= Date.parse(landed[name]);
        },
      };
    };
    const consoleReads = (r) => r.reads.filter((x) => x.name === CONSOLE).map((x) => x.now);
    const at = (ms) => new Date(ms).toISOString();

    // OLD BUDGET — 900 s, as a parameter: the run's own red, reproduced.
    const old = replay(LANDED);
    const oldResult = await verifyAllPublished({ targets: GROUP, probe: old.probe, sleep: old.sleep, budgetMs: 15 * 60 * 1000 });
    t('OLD BUDGET (900 s) reds on 18.0.0, a release that WAS complete', oldResult.ok === false, JSON.stringify(oldResult.missing));
    t('...naming @objectstack/console@18.0.0 and nothing else', oldResult.missing.length === 1 && oldResult.missing[0].name === CONSOLE, JSON.stringify(oldResult.missing));
    t('...after 19 rounds over 900 s, as the run\'s annotation reads', oldResult.rounds === 19 && oldResult.waitedMs === 900_000, `rounds=${oldResult.rounds} waited=${oldResult.waitedMs}`);
    t(
      '...its last read of console came BEFORE console landed',
      Math.max(...consoleReads(old)) < Date.parse(LANDED[CONSOLE]),
      `${at(Math.max(...consoleReads(old)))} < ${LANDED[CONSOLE]}`,
    );

    // THIS BUDGET — the production default, never passed in, so restoring the
    // old constant reds the cases below.
    const now = replay(LANDED);
    const result = await verifyAllPublished({ targets: GROUP, probe: now.probe, sleep: now.sleep });
    t('THIS BUDGET sits through the 16m22s spread and goes GREEN', result.ok === true, JSON.stringify(result));
    t('...on a round the old budget never reached', result.waitedMs > 900_000, `waited=${result.waitedMs}`);
    const reads = consoleReads(now);
    t(
      '...the FIRST round after console landed, not by spending the budget',
      reads.length >= 2 && reads[reads.length - 2] < Date.parse(LANDED[CONSOLE]) && reads[reads.length - 1] >= Date.parse(LANDED[CONSOLE])
        && result.waitedMs < RETRY_BUDGET_MS,
      reads.slice(-2).map(at).join(' .. '),
    );
    t('...at +17m15s, the figure the header quotes', result.waitedMs === (17 * 60 + 15) * 1000, `waited=${result.waitedMs}`);

    // main() itself, over a fixture workspace of the same four packages: its
    // exit code and its `::error::` line are what the publish step reads.
    const ws = mkdtempSync(join(tmpdir(), 'release-verify-npm-18-'));
    try {
      writeFileSync(join(ws, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
      for (const { name, version } of GROUP) {
        const dir = join(ws, 'packages', name.split('/')[1]);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ name, version }, null, 2)}\n`);
      }
      const runMain = async (landed) => {
        const r = replay(landed);
        const out = [];
        const err = [];
        const { log, error } = console;
        console.log = (...a) => { out.push(a.join(' ')); };
        console.error = (...a) => { err.push(a.join(' ')); };
        let code;
        try {
          code = await main({ argv: ['--root', ws], env: { RELEASE_VERSION: '18.0.0' }, probe: r.probe, sleep: r.sleep });
        } catch (e) {
          code = `threw: ${e instanceof Error ? e.message : String(e)}`;
        } finally {
          console.log = log;
          console.error = error;
        }
        return { code, out: out.join('\n'), err: err.join('\n'), waits: r.waits };
      };

      const pass = await runMain(LANDED);
      t('main() exits 0 on the 18.0.0 replay, under the production budget', pass.code === 0, `code=${pass.code} ${pass.err.split('\n')[0]}`);
      t('...and its notice says the whole group settled', /::notice::all 4 published package\(s\) are readable on npm/.test(pass.out), pass.out.split('\n').slice(-1)[0]);

      const withoutConsole = Object.fromEntries(Object.entries(LANDED).filter(([name]) => name !== CONSOLE));
      const absent = await runMain(withoutConsole);
      const annotation = absent.err.split('\n')[0];
      t('ABSENT: main() exits NON-ZERO when console never lands', absent.code === 1, `code=${absent.code}`);
      t(
        '...its ::error:: line names @objectstack/console@18.0.0, 1 of 4',
        annotation.startsWith('::error::') && annotation.includes(`${CONSOLE}@18.0.0`) && annotation.includes('1 of 4'),
        annotation.slice(0, 160),
      );
      t(
        '...and names none of the three that landed',
        !['@objectstack/cli@', '@objectstack/spec@', '@objectstack/sdui-parser@'].some((n) => absent.err.includes(n)),
        absent.err.split('\n').filter((l) => l.includes('@objectstack/')).join(' | '),
      );
      t(
        '...concluded only after the WHOLE budget was spent',
        absent.waits.reduce((a, b) => a + b, 0) === RETRY_BUDGET_MS,
        `${absent.waits.reduce((a, b) => a + b, 0)} of ${RETRY_BUDGET_MS}`,
      );
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  }

  // ── 15. npm's own answer ──────────────────────────────────────────────────
  battery('15. Lag or loss: npm\'s own answer per package, parsed from its real log');
  {
    // npm 10's debug-log lines, in the shape a publish writes them (battery
    // 15's real-npm cases below pin that this IS the shape).
    const logOf = ({ tarball, put, exit = put && put < 300 ? 0 : 1, code, summary, argv0 = 'publish' }) => [
      '0 verbose cli /usr/bin/node /usr/lib/node_modules/npm/bin/npm-cli.js',
      `8 verbose argv "${argv0}" "--ignore-scripts" "${tarball}" "--json" "--access" "public" "--tag" "latest"`,
      '16 notice Publishing to https://registry.npmjs.org/ with tag latest and public access',
      ...(put ? [`17 http fetch PUT ${put} https://registry.npmjs.org/@object-ui%2fconsole 41873ms`] : []),
      ...(code ? [`19 error code ${code}`] : []),
      ...(summary ? [`20 error ${summary}`] : []),
      `26 verbose exit ${exit}`,
      '28 error A complete log of this run can be found in: /tmp/x-debug-0.log',
    ].join('\n');
    const CONSOLE_UI = { name: '@object-ui/console', version: '18.2.0' };
    const TGZ = tarballName(CONSOLE_UI.name, CONSOLE_UI.version);
    t('the tarball name is the one pnpm and npm pack', TGZ === 'object-ui-console-18.2.0.tgz', TGZ);

    const ok = parseNpmPublishLog(logOf({ tarball: TGZ, put: 200 }));
    t('a PUT 200 reads as ACCEPTED, with its status and time', ok && ok.state === 'accepted' && ok.status === 200 && ok.ms === 41873, JSON.stringify(ok));
    const no = parseNpmPublishLog(logOf({ tarball: TGZ, put: 403, code: 'E403', summary: '403 Forbidden - PUT https://registry.npmjs.org/@object-ui%2fconsole - You do not have permission' }));
    t('a PUT 403 reads as REFUSED, with npm\'s code and summary', no && no.state === 'refused' && no.code === 'E403' && no.summary.startsWith('403 Forbidden'), JSON.stringify(no));
    const unsent = parseNpmPublishLog(logOf({ tarball: TGZ, code: 'ENEEDAUTH', summary: 'This command requires you to be logged in' }));
    t('no PUT and a non-zero exit reads as NOT SENT', unsent && unsent.state === 'not-sent' && unsent.exit === 1 && unsent.code === 'ENEEDAUTH', JSON.stringify(unsent));
    t('an npm run that is not a publish is not an answer', parseNpmPublishLog(logOf({ tarball: TGZ, put: 200, argv0: 'view' })) === null);
    const twoRuns = parseNpmPublishLog(`${logOf({ tarball: TGZ, put: 200 })}\n${logOf({ tarball: 'objectstack-cli-18.2.0.tgz', put: 200 })}`);
    t('two npm runs in one file are AMBIGUOUS for both tarballs, never one of them', twoRuns && twoRuns.state === 'ambiguous' && twoRuns.tarballs.length === 2, JSON.stringify(twoRuns));
    const leaky = parseNpmPublishLog(logOf({ tarball: TGZ, put: 401, code: 'E401', summary: 'Unauthorized //bot:hunter2@registry.example _authToken=abc123' }));
    t('a credential-shaped text in npm\'s summary is redacted before it is printed', leaky && !leaky.summary.includes('hunter2') && !leaky.summary.includes('abc123'), leaky && leaky.summary);

    const files = {
      '2026-10-27T06_16_20_123Z-debug-0.log': logOf({ tarball: TGZ, put: 200 }),
      '2026-10-27T06_40_00_000Z-debug-0.log': logOf({ tarball: TGZ, put: 403, code: 'E403', summary: 'cannot publish over the previously published versions' }),
      '2026-10-27T06_16_01_000Z-debug-0.log': logOf({ tarball: 'objectstack-spec-18.2.0.tgz', put: 403, code: 'E403', summary: '403 Forbidden' }),
      'not-a-log.txt': 'x',
    };
    const io = { readDir: () => Object.keys(files), readFile: (f) => files[f.split('/').pop()] };
    const GROUP = [CONSOLE_UI, { name: '@objectstack/spec', version: '18.2.0' }, { name: '@objectstack/cli', version: '18.2.0' }];
    const record = readNpmRecord('/record', GROUP, io);
    const a = record.answers.get('@object-ui/console@18.2.0');
    t('an acceptance wins over a later refusal of the same tarball', a.state === 'accepted' && a.startedAt === '2026-10-27T06:16:20.123Z', JSON.stringify(a));
    t('a package with no publish run in the record reads "no upload"', record.answers.get('@objectstack/cli@18.2.0').state === 'no-upload', JSON.stringify([...record.answers]));
    t('a refused package reads refused', record.answers.get('@objectstack/spec@18.2.0').state === 'refused', JSON.stringify(record.answers.get('@objectstack/spec@18.2.0')));
    const enoent = Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
    const none = readNpmRecord('/nowhere', GROUP, { readDir: () => { throw enoent; } });
    t('an absent record is reported as not recorded, and says where it looked', none.recorded === false && none.why.includes('/nowhere'), none.why);
    const report = formatNpmAnswers(record, GROUP);
    t(
      'the publish-log report has one line per package and a count line',
      report.includes('::group::') && report.includes('@object-ui/console@18.2.0 — npm ACCEPTED the upload: PUT 200')
        && /1 of 3 package\(s\) accepted .*1 refused, 0 never sent, 1 not uploaded in this run/.test(report),
      report.split('\n').slice(-1)[0],
    );

    // main(), on the 18.2.0 shape: every package readable but @object-ui/console.
    const ws = mkdtempSync(join(tmpdir(), 'release-verify-npm-record-'));
    const runMain = async ({ record: recordFiles, never }) => {
      const runnerTemp = mkdtempSync(join(ws, 'runner-temp-'));
      if (recordFiles) {
        mkdirSync(npmRecordDir({ RUNNER_TEMP: runnerTemp }), { recursive: true });
        for (const [f, text] of Object.entries(recordFiles)) writeFileSync(join(npmRecordDir({ RUNNER_TEMP: runnerTemp }), f), text);
      }
      const summary = join(runnerTemp, 'summary.md');
      const reg = stubRegistry({ never });
      const err = [];
      const { log, error } = console;
      console.log = () => {};
      console.error = (...x) => { err.push(x.join(' ')); };
      let code;
      try {
        code = await main({
          argv: ['--root', join(ws, 'tree')],
          env: { RELEASE_VERSION: '18.2.0', RUNNER_TEMP: runnerTemp, GITHUB_STEP_SUMMARY: summary },
          probe: reg.probe,
          sleep: stubSleep().sleep,
        });
      } catch (e) {
        code = `threw: ${e instanceof Error ? e.message : String(e)}`;
      } finally {
        console.log = log;
        console.error = error;
      }
      return { code, err: err.join('\n'), summary: existsSync(summary) ? readFileSync(summary, 'utf8') : '' };
    };
    try {
      writeFileSync(join(ws, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
      mkdirSync(join(ws, 'tree'), { recursive: true });
      writeFileSync(join(ws, 'tree', 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
      for (const { name, version } of [CONSOLE_UI, { name: '@objectstack/cli', version: '18.2.0' }]) {
        const dir = join(ws, 'tree', 'packages', name.split('/')[1] + (name.startsWith('@object-ui') ? '-ui' : ''));
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ name, version }, null, 2)}\n`);
      }

      const lag = await runMain({ record: { '2026-10-27T06_16_20_123Z-debug-0.log': logOf({ tarball: TGZ, put: 200 }) }, never: [CONSOLE_UI.name] });
      const lagNote = lag.err.split('\n')[0];
      t('LAG: npm accepted it and it never became readable: main() still exits 1 — fail closed', lag.code === 1, `code=${lag.code}`);
      t('LAG: the ::error:: line names it and says registry lag', lagNote.startsWith('::error::') && lagNote.includes('@object-ui/console@18.2.0 (npm accepted it: registry lag)'), lagNote.slice(0, 200));
      t(
        'LAG: the text says nothing needs republishing and gives the --probe re-read, then the backfill',
        lag.err.includes('Registry lag, not loss') && lag.err.includes('RELEASE_VERSION=18.2.0 node scripts/release-verify-npm.mjs --probe')
          && lag.err.includes('force: true'),
        lag.err.split('\n').filter((l) => l.startsWith('Next') || l.startsWith('Registry')).join(' | ').slice(0, 200),
      );
      t('LAG: it does not offer the republish repair for an accepted upload', !lag.err.includes('Repair:'), 'no Repair: line');
      t('LAG: the job summary carries npm\'s answer', lag.summary.includes('npm ACCEPTED the upload: PUT 200'), lag.summary.split('\n').slice(-2).join(' | '));

      const refused = await runMain({
        record: { '2026-10-27T06_16_20_123Z-debug-0.log': logOf({ tarball: TGZ, put: 403, code: 'E403', summary: '403 Forbidden - PUT https://registry.npmjs.org/@object-ui%2fconsole' }) },
        never: [CONSOLE_UI.name],
      });
      t('LOSS: npm refused it: main() exits 1', refused.code === 1, `code=${refused.code}`);
      t(
        'LOSS: the ::error:: line says refused with npm\'s code, and the text keeps the force repair',
        refused.err.split('\n')[0].includes('(npm refused it: E403)') && refused.err.includes('Repair: re-run Release via workflow_dispatch with `force: true`')
          && !refused.err.includes('Registry lag'),
        refused.err.split('\n')[0].slice(0, 200),
      );

      const unrecorded = await runMain({ record: null, never: [CONSOLE_UI.name] });
      t(
        'NO RECORD: exit 1, and the text says this log cannot tell lag from loss',
        unrecorded.code === 1 && unrecorded.err.includes('cannot tell lag from loss') && unrecorded.err.includes('force: true'),
        unrecorded.err.split('\n').filter((l) => l.includes('lag')).join(' | ').slice(0, 200),
      );
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }

    // npm's REAL log: `pnpm publish` exactly as changesets 3.0.3 calls it, which
    // pnpm 10 hands to `npm publish`, against a registry on 127.0.0.1 that takes
    // one upload and refuses the other. Async spawn, because the stub registry
    // answers from this same event loop.
    const real = mkdtempSync(join(tmpdir(), 'release-verify-npm-real-'));
    const server = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        if (req.method === 'PUT' && String(req.url).includes('refused')) {
          res.writeHead(403, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'You cannot publish over the previously published versions: 1.0.0.' }));
          return;
        }
        res.writeHead(req.method === 'PUT' ? 200 : 404, { 'content-type': 'application/json' });
        res.end(req.method === 'PUT' ? '{"ok":true}' : '{"error":"not found"}');
      });
    });
    try {
      await new Promise((resolve_) => { server.listen(0, '127.0.0.1', resolve_); });
      const url = `http://127.0.0.1:${server.address().port}/`;
      const home = join(real, 'home');
      mkdirSync(home, { recursive: true });
      writeFileSync(join(home, '.npmrc'), `//127.0.0.1:${server.address().port}/:_authToken=stub-not-a-secret\nregistry=${url}\n`);
      const recordDir = npmRecordDir({ RUNNER_TEMP: real });
      mkdirSync(recordDir, { recursive: true });
      // The SAME pnpm the job runs. On a runner `pnpm` is a Corepack shim: it
      // resolves the version from the nearest `packageManager` and reads the
      // materialised store at COREPACK_HOME. A fixture with no pin, in an env
      // without COREPACK_HOME, makes Corepack fetch `pnpm/latest` off the
      // registry (and write it into the job's store), so the publish below
      // never reaches npm. So each fixture carries the repo's own pin, read
      // from the root package.json, and the env keeps the COREPACK_* variables.
      // A pnpm installed WITHOUT Corepack reads the same pin the other way: it
      // switches to that exact build, materialised under its own home's
      // `.tools`, which a fresh HOME would hide (it then downloads it, from
      // the stub registry, and fails). So PNPM_HOME is the caller's. Either
      // way the first case below asserts the pnpm that ran IS the pinned one.
      const pin = JSON.parse(readFileSync(resolve(SCRIPTS_DIR, '..', 'package.json'), 'utf8')).packageManager;
      const pnpmHome = process.env.PNPM_HOME
        || (process.platform === 'darwin' ? join(homedir(), 'Library', 'pnpm')
          : process.platform === 'win32' ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'pnpm')
            : join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'pnpm'));
      // A sealed environment otherwise: no inherited registry, token or npm config.
      const sealedEnv = {
        ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('COREPACK_'))),
        PNPM_HOME: pnpmHome,
        PATH: process.env.PATH,
        HOME: home,
        npm_config_logs_dir: recordDir,
        npm_config_logs_max: '100000',
        npm_config_update_notifier: 'false',
      };
      const runPnpm = (name, args) => new Promise((resolve_) => {
        const dir = join(real, name.replace('/', '-'));
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ name, version: '1.0.0', packageManager: pin })}\n`);
        const child = spawn('pnpm', args, { cwd: dir, env: sealedEnv, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { out += d; });
        child.on('error', (e) => resolve_({ status: `spawn failed: ${e.message}`, out }));
        child.on('close', (status) => resolve_({ status, out }));
      });
      const publishOne = (name) => runPnpm(name, ['publish', '--json', '--access', 'public', '--tag', 'latest', '--no-git-checks']);
      const pinned = typeof pin === 'string' ? pin.split('+')[0].replace(/^pnpm@/, '') : null;
      const version = await runPnpm('@stub/version', ['--version']);
      t(
        'REAL npm: the sealed env runs the repo\'s pinned pnpm, the one the publish job runs',
        Boolean(pinned) && version.status === 0 && version.out.trim() === pinned,
        `root packageManager=${pin}; pnpm --version exit ${version.status}: ${version.out.trim().split('\n').slice(0, 4).join(' | ').slice(0, 300)}`
          + ' — if this is red, every REAL npm case below is red for the same reason: pnpm in this env is not the pinned one',
      );
      const took = await publishOne('@stub/accepted');
      const refusedRun = await publishOne('@stub/refused');
      const realRecord = readNpmRecord(recordDir, [{ name: '@stub/accepted', version: '1.0.0' }, { name: '@stub/refused', version: '1.0.0' }]);
      const realOk = realRecord.answers.get('@stub/accepted@1.0.0');
      const realNo = realRecord.answers.get('@stub/refused@1.0.0');
      t('REAL npm: pnpm publish exits 0 on the 200 and non-zero on the 403', took.status === 0 && refusedRun.status !== 0, `${took.status}/${refusedRun.status} ${took.out.slice(0, 120)}`);
      t('REAL npm: the record holds npm\'s answer for the accepted upload, PUT 200', realOk && realOk.state === 'accepted' && realOk.status === 200, JSON.stringify(realOk));
      t('REAL npm: and the refusal, PUT 403 with npm\'s E403', realNo && realNo.state === 'refused' && realNo.status === 403 && realNo.code === 'E403', JSON.stringify(realNo));
      t('REAL npm: the log names the start instant', Boolean(realOk && realOk.startedAt && !Number.isNaN(Date.parse(realOk.startedAt))), realOk && realOk.startedAt);
      t('REAL npm: the stub token never reaches the parsed answer', !JSON.stringify([...realRecord.answers]).includes('stub-not-a-secret'), 'not in the answers');
    } finally {
      await new Promise((resolve_) => { server.close(resolve_); });
      rmSync(real, { recursive: true, force: true });
    }
  }

  // ── 16. release-publish.sh ────────────────────────────────────────────────
  battery('16. release-publish.sh keeps npm\'s record, prints it, and still pushes tags only after a clean publish');
  {
    // The script runs from this repository's root (it calls this file by its
    // repo path), with `changeset`, `git` and `npm` stubbed on PATH. The stub
    // changeset records what npm would see and writes one npm log, for the
    // anchor, into the logs dir it was handed. The stub npm answers the
    // published-dist scan's `npm pack --dry-run --json` for every published
    // @object-ui package: one build-output file, plus a test file under
    // `dist/` when STUB_PACK_TOOLING is set, which is the defect that scan
    // refuses (objectui#4846).
    const box = mkdtempSync(join(tmpdir(), 'release-verify-npm-publish-sh-'));
    try {
      const bin = join(box, 'bin');
      mkdirSync(bin, { recursive: true });
      const cli = resolveVerificationTargets(listWorkspacePackages()).find((x) => x.name === ANCHOR_PACKAGE);
      writeFileSync(join(bin, 'changeset'), [
        '#!/bin/sh',
        'printf \'logs_dir=%s\\nlogs_max=%s\\nglobalconfig=%s\\n\' "$npm_config_logs_dir" "$npm_config_logs_max" "${npm_config_globalconfig-unset}" > "$STUB_SEEN"',
        `printf '%s\\n' '0 verbose cli node npm' '8 verbose argv "publish" "--ignore-scripts" "${tarballName(cli.name, cli.version)}" "--json"' '17 http fetch PUT 200 https://registry.npmjs.org/@objectstack%2fcli 812ms' '26 verbose exit 0' > "$npm_config_logs_dir/2026-10-27T06_16_20_123Z-debug-0.log"`,
        'echo changeset >> "$STUB_LOG"',
        'exit "${STUB_CHANGESET_EXIT:-0}"',
      ].join('\n'));
      writeFileSync(join(bin, 'git'), '#!/bin/sh\necho "git $*" >> "$STUB_LOG"\n');
      writeFileSync(join(bin, 'npm'), [
        '#!/bin/sh',
        'echo "npm $1" >> "$STUB_LOG"',
        // Real npm writes a debug log of every run into its logs dir; so does
        // this stub, so a scan moved inside npm's record would be counted.
        '[ -z "$npm_config_logs_dir" ] || echo "0 verbose cli node npm" > "$npm_config_logs_dir/stub-npm-$$-debug-0.log"',
        'if [ -n "$STUB_PACK_TOOLING" ]; then',
        '  echo \'[{"files":[{"path":"package.json"},{"path":"dist/index.js"},{"path":"dist/__tests__/index.test.js"}]}]\'',
        'else',
        '  echo \'[{"files":[{"path":"package.json"},{"path":"dist/index.js"}]}]\'',
        'fi',
      ].join('\n'));
      chmodSync(join(bin, 'changeset'), 0o755);
      chmodSync(join(bin, 'git'), 0o755);
      chmodSync(join(bin, 'npm'), 0o755);

      const run = (exitCode, { packTooling = false } = {}) => {
        const runnerTemp = mkdtempSync(join(box, 'runner-'));
        const recordDir = npmRecordDir({ RUNNER_TEMP: runnerTemp });
        mkdirSync(recordDir, { recursive: true });
        writeFileSync(join(recordDir, '2026-01-01T00_00_00_000Z-debug-0.log'), 'a stale record from another run');
        const seen = join(runnerTemp, 'seen');
        const stubLog = join(runnerTemp, 'log');
        const r = spawnSync('bash', [join(SCRIPTS_DIR, 'release-publish.sh')], {
          cwd: resolve(SCRIPTS_DIR, '..'),
          env: {
            PATH: `${bin}:${process.env.PATH}`,
            HOME: box,
            RUNNER_TEMP: runnerTemp,
            STUB_SEEN: seen,
            STUB_LOG: stubLog,
            STUB_CHANGESET_EXIT: String(exitCode),
            ...(packTooling ? { STUB_PACK_TOOLING: '1' } : {}),
            npm_config_globalconfig: '/home/runner/.config/pnpm/rc',
          },
          encoding: 'utf8',
        });
        return {
          status: r.status,
          out: `${r.stdout}${r.stderr}`,
          seen: existsSync(seen) ? readFileSync(seen, 'utf8') : '',
          calls: existsSync(stubLog) ? readFileSync(stubLog, 'utf8').trim().split('\n') : [],
          stale: existsSync(join(recordDir, '2026-01-01T00_00_00_000Z-debug-0.log')),
          recordLogs: readdirSync(recordDir),
          recordDir,
        };
      };

      const good = run(0);
      t('a clean publish exits 0', good.status === 0, `status=${good.status} ${good.out.slice(-200)}`);
      t('npm is handed the record dir this file names, with its 10-file cap lifted', good.seen.includes(`logs_dir=${good.recordDir}\n`) && good.seen.includes('logs_max=100000'), good.seen);
      t('the record is emptied first: a stale log from another run is gone', good.stale === false, 'stale log removed');
      t('the inherited npm_config_globalconfig is still dropped before the publish', good.seen.includes('globalconfig=unset'), good.seen);
      t(
        'the publish log carries npm\'s answer for the package, and the count line',
        good.out.includes(`${ANCHOR_PACKAGE}@${cli.version} — npm ACCEPTED the upload: PUT 200 in 812 ms`) && /npm's answers: 1 of \d+ package\(s\) accepted/.test(good.out),
        good.out.split('\n').filter((l) => l.includes('npm\'s answers')).join(' | '),
      );
      const notPack = (calls) => calls.filter((c) => c !== 'npm pack');
      t('tags are pushed after the publish, in one push', notPack(good.calls).join(' ; ') === 'changeset ; git push origin --tags', good.calls.join(' ; '));
      const packs = good.calls.filter((c) => c === 'npm pack').length;
      t(
        'the published-dist scan packs every published @object-ui package BEFORE the publish',
        packs > 0 && good.calls.lastIndexOf('npm pack') < good.calls.indexOf('changeset') && good.out.includes(`Inspected ${packs} published package(s)`),
        `${packs} npm pack call(s); ${good.out.split('\n').filter((l) => l.startsWith('Inspected ')).join(' | ')}`,
      );
      t('and its npm runs stay out of npm\'s record: the publish\'s log is the only one in it', good.recordLogs.length === 1 && !good.recordLogs.some((f) => f.startsWith('stub-npm-')), good.recordLogs.join(', '));

      const bad = run(1);
      t('a failed publish still fails the script, with npm\'s answers printed first', bad.status === 1 && bad.out.includes('npm\'s answer per package'), `status=${bad.status}`);
      t('and pushes no tag', !bad.calls.some((c) => c.startsWith('git')), bad.calls.join(' ; '));

      // The defect the scan exists for: a test file inside a published `dist/`.
      const tooling = run(0, { packTooling: true });
      t('a tarball carrying tooling material fails the script, naming the scan', tooling.status === 1 && tooling.out.includes('tooling-in-published-output') && tooling.out.includes('Refusing to publish'), `status=${tooling.status} ${tooling.out.slice(-300)}`);
      t('and changeset publish never runs, so nothing reaches npm and no tag is pushed', notPack(tooling.calls).length === 0, tooling.calls.join(' ; '));
    } finally {
      rmSync(box, { recursive: true, force: true });
    }
  }

  // The floor runs BEFORE the verdict below, so a success line can only be
  // printed by a run in which every declared battery registered its cases.
  for (const message of batteryFloorFailures()) cases.push({ name: message, ok: false });

  const failed = cases.filter((c) => !c.ok);
  for (const c of failed) console.error(`  x ${c.name}${c.detail ? ` -- ${c.detail}` : ''}`);
  if (failed.length) {
    console.error(`x release-verify-npm self-test: ${failed.length} of ${cases.length} case(s) failed.`);
    return 1;
  }
  console.log(
    `OK release-verify-npm self-test: ${cases.length} cases pass across `
      + `${Object.keys(SELF_TEST_BATTERIES).length} batteries (the #15321 false red reproduced and absorbed, the 18.0.0 `
      + '16m22s spread red under the old 900 s and green under the production budget, '
      + 'the masked partial publish caught, absence still fatal, the release audit backfilling '
      + 'only a version whose whole group is on npm and whose publish and image build are not in flight, and that backfill built '
      + 'from the version commit\'s tree, and npm\'s own answer per package telling registry lag from a refused upload).',
  );
  selfTestReachedVerdict = true;
  return 0;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    const code = await selfTest();
    if (!selfTestReachedVerdict) {
      console.error(
        '\nx release-verify-npm self-test: selfTest() returned without reaching its verdict,\n'
          + 'so no success line was printed. Exiting 0 here would report a self-test\n'
          + 'that never finished as a self-test that passed.\n',
      );
      process.exit(1);
    }
    process.exit(code);
  } else {
    process.exit(await main());
  }
}
