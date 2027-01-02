#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// snapshot-next -- the guard and the debut rule of release.yml's `next`
// snapshot lane (ADR-0125, amendment of 2026-11-05; ruling record 6663894403).
//
//   node scripts/ci/snapshot-next.mjs preflight [--main-ref REF] [--commit SHA] [--record FILE] [--quiet-skip]
//       before any deployment is queued, and again after the approval: refuses
//       while `.changeset/pre.json` says `mode: pre` -- read TWICE, in the
//       selected commit's tree and at REF (default `refs/remotes/origin/main`,
//       main as this job's checkout fetched it), so a cycle entered on main
//       after the selected commit, or during the approval wait, is seen -- when
//       the publishable set
//       is not the Changesets fixed group, when any member of that group has
//       no version on npm (the debut rule), and -- with `--commit` -- when SHA
//       is the commit the current `next` was published from (a snapshot's is
//       read back from npm as its `gitHead`, a stable version's from git; the
//       same-commit check) or is from before the version commit of the stable
//       version `next` names. `--record`
//       writes every member's dist-tags as read, which `verify` compares
//       against after the publish. `--quiet-skip` is the schedule's verdict
//       (header, "The quiet skip"): an EXPECTED refusal exits 0.
//   node scripts/ci/snapshot-next.mjs stable-lane --workflow release.yml [--quiet-skip]
//       before any deployment is queued: refuses while a stable release prompt
//       (`Publish <version> to npm (awaiting approval)`) is waiting at the
//       `release` environment, a stable publish is running, or another run's
//       `next` snapshot job is running -- read the way the stable sweep reads
//       release.yml's runs (release-pending-publish.mjs
//       `collectWaitingRuns` and `collectPublishRuns`). Reads only; a read it
//       cannot complete is NOT MEASURED, never "clear".
//   node scripts/ci/snapshot-next.mjs name-version
//       right before `changeset version --snapshot next`: reads every member's
//       versions on npm, names the day's next free number, and writes the
//       `snapshot` block that makes the version step write
//       `X.Y.Z-next.YYYYMMDD.N` (header, "The version"). Workspace only; the
//       lane commits none of it.
//   node scripts/ci/snapshot-next.mjs record-commit --commit SHA
//       after `changeset version --snapshot next`, before the guard: writes
//       `gitHead: SHA` into every publishable manifest, the way TypeScript's
//       nightly records the commit it was cut from, so the next preflight can
//       read back from npm which commit `next` carries. Workspace only; the
//       lane commits none of it.
//   node scripts/ci/snapshot-next.mjs guard [--pack-dir DIR] [--commit SHA] [--json-out FILE]
//       after `changeset version --snapshot next`, before the publish: fails
//       when any package would publish under a dist-tag other than `next`, when
//       the versions are not one snapshot of the whole group, and -- reading the
//       packed manifests, since pnpm substitutes `workspace:*` at pack time --
//       when a packed manifest still carries a `workspace:` range or a range on
//       a group member that the snapshot version does not satisfy, or (with
//       `--commit`) records a `gitHead` other than SHA. It also asks npm once
//       more, and fails when any member already has the snapshot version there.
//   node scripts/ci/snapshot-next.mjs verify --record FILE --version V
//       after the publish: every member's `next` is V and `latest` did not move.
//   node scripts/ci/snapshot-next.mjs dry-run [--main-ref REF] [--keep] [--workflow release.yml] [--quiet-skip]
//       the rehearsal: the registry reading of `preflight` (reported, not
//       stopped on), then `name-version`, the bare `changeset version --snapshot next`,
//       `guard` with the pack, then the tree put back. Publishes nothing and
//       needs no npm token. Run locally or by the lane before the approval.
//       It refuses a dirty tree and owns the tree while it runs: the restore
//       puts every tracked path back to HEAD, so an edit made meanwhile is lost.
//       With `--workflow`, a guard that finds the version on npm already asks
//       once whether another run's snapshot job is running (header, check 7).
//   node scripts/ci/snapshot-next.mjs supersede --workflow release.yml [--dry-run]
//       the daily supersede (ADR-0125, amendment of 2026-11-06; ruling record
//       6677910954, line 3: "the next day's run supersedes it"). Run by the
//       scheduled start once today's preflight has passed: cancels YESTERDAY's
//       scheduled snapshot prompt still waiting at the `release` environment --
//       an OLDER `schedule` run of the workflow whose snapshot job is `waiting`.
//       Never a dispatch run (a human's own act), never a job that has started
//       (a cancel there is the half-published group), never a stable `Publish`
//       prompt (that is `stale-prompts`' question, and the ruling leaves it
//       untouched), never the calling run. A read the API would not answer
//       after the retries defers to tomorrow's run: nothing judged, nothing
//       cancelled, a warning. `--dry-run` prints the verdict and sends no POST.
//   node scripts/ci/snapshot-next.mjs publish-mode
//       the preflight's last step: answers `automatic` or `approval` (header,
//       "The publish mode"). Reads AUTOPUBLISH_SWITCH, GITHUB_EVENT_NAME and
//       GITHUB_RUN_ATTEMPT, and
//       -- on the schedule with the switch on -- both environments' protection.
//   node scripts/ci/snapshot-next.mjs --self-test
//
//   SNAPSHOT_NEXT_ROOT=DIR  the tree every mode reads and versions, when this
//       file does not sit in it (header, "Where the tooling runs from"). Unset,
//       the tree is the repository this file sits in.
//
// ## Why each check exists
//
// The ruling binds one dist-tag: a snapshot is published under `next` alone and
// ⛔ never moves `latest`. A package can reach `latest` from this lane four ways,
// and each has its check here:
//
//   1. the publish command's own tag. The lane runs exactly PUBLISH_COMMAND, and
//      `changeset publish --tag T` gives every release in its plan tag T (v3's
//      `getReleaseTag` returns the given tag before anything else). The self-test
//      pins release.yml's snapshot job to one call of
//      scripts/release-snapshot-publish.sh, that script to that one publish line,
//      and both to no other publishing command; `guard` refuses a
//      `@changesets/cli` major other than the one whose rule was read.
//   2. pre mode, where changesets publishes under the pre state's tag instead.
//      Refused before any deployment is queued (changesets itself refuses both
//      `version --snapshot` and `publish --tag` in pre mode, so an approval then
//      would fail after the click). The selected commit's own tree is not
//      enough: it is older than main's tip by construction, and the approval
//      can wait a day, so a cycle entered on main since then would not show
//      there -- and a snapshot published under it would overwrite the cycle's
//      `next`. `preflight` therefore also reads main's tip as fetched
//      (MAIN_REF) and refuses on `mode: pre` at either; a MAIN_REF that does
//      not resolve is NOT MEASURED, never a pass.
//   3. a `publishConfig.tag`, an `.npmrc` `tag` or an `npm_config_tag` that a
//      package or the environment carries. Refused by `guard`.
//   4. a package's FIRST publish, which takes `latest` whatever tag the client
//      sends -- the one case a tag check cannot see, because that publish DOES
//      carry `next`. Hence the debut rule: a fixed-group member with no version
//      on npm refuses the snapshot until a person has put its name there
//      (scripts/ci/npm-debut.mjs).
//
// Two more checks hold the daily proposal to "something new, and not beside a
// stable release" (ADR-0125, amendment of 2026-11-06, the ruled skip rules):
//
//   5. the same-commit check. Every snapshot the lane publishes records the
//      commit it was cut from as `gitHead` in every manifest (`record-commit`,
//      pinned by `guard` on the packed manifests), and `preflight --commit`
//      reads the anchor package's `next` version document back from npm: a
//      candidate equal to that commit proposes nothing new. A stable publish
//      moves `next` up to its own version and records no `gitHead`, so for a
//      stable `next` the commit is read from git: the publish job checks out
//      the version commit, and the candidate is compared with that one
//      (`stableCommitFor`). Where npm let that publish move no dist-tag
//      (scripts/release-dist-tags.mjs, "Credentials"), `next` still names a
//      snapshot below `latest`, and `latest` is judged in its place
//      (`releaseToJudge`). The version commit has no changeset left, so a version step there
//      would only fail. A git read that fails is NOT MEASURED, never a skip,
//      and a LATER candidate passes the check, with or without a changeset.
//      A candidate from BEFORE that version commit still carries an older stable
//      version, so its snapshot would sort below `next` and move it backwards:
//      refused as `behind-stable`, an expected kind: it clears when a commit
//      from that version commit on has the full battery green. An RC cycle's `X.Y.Z-next.N` passes through; a `next` snapshot that
//      records NO commit was not cut by this lane and is refused as the
//      incident it is -- not one of the expected kinds.
//   6. the stable lane. A stable `Publish <version> to npm (awaiting approval)`
//      prompt waiting at the environment, or a stable publish running, refuses
//      the proposal for the day (`stable-lane`): the maintainer is shown one
//      prompt at a time, and no snapshot is cut beside a stable publish.
//   7. another run's snapshot (ADR-0125, amendment of 2027-01-02, #47890). A
//      `next` snapshot job of another run that has started and has not
//      completed refuses the proposal (`snapshot-running`): that run publishes
//      the day's snapshot. One that has not started -- waiting for its
//      approval, or behind another in the concurrency group -- does not. Read
//      with check 6, and read once more when the dry run's guard finds the
//      version on npm already, since a snapshot approved after the first
//      reading publishes meanwhile. The guard still refuses; only the kind
//      differs. With no snapshot job running, a version that npm has in part
//      stays an unexpected refusal.
//
// `verify` is the after-the-fact reading of the same promise: every member's
// `next` names the snapshot and its `latest` is what it was before the publish.
// A `latest` that moved to the snapshot is an incident for the maintainer, never
// repaired with a counter-publish (AGENTS.md Prime Directive 15).
//
// ## The two starts, and the two clocks (ADR-0125, amendment of 2026-11-06)
//
// The preflight starts two ways and is the same preflight on either: a
// `workflow_dispatch` carrying `snapshot_next` (the proposal by hand, D4), and a
// daily `schedule` (ruling 6677910954, line 1). release.yml already carried a
// `schedule:` for the 6-hourly bookkeeping refresh, so the file now fires TWO
// crons on one `schedule:`, told apart the way fleet-patrols.yml tells its four
// apart: a `schedule` event carries the cron that fired it (`github.event.schedule`),
// and every scheduled job's `if:` names its own. That makes a cron under
// `schedule:` and the same string in a job's `if:` ONE fact spelled several times,
// and `snapshotWiring` holds them together: a cron no job names (a run that does
// nothing), a job naming a cron the schedule never fires (a job that never runs),
// the snapshot jobs disagreeing with each other, `version-pr` on the snapshot
// cron, and a `!=` (a third cron would then start the lane by default) are each
// refused. The hour itself is release.yml's to argue, at its `schedule:` block;
// nothing here spells it.
//
// ## The version (ADR-0125, amendment of 2026-12-28, #46435)
//
// `X.Y.Z-next.YYYYMMDD.N`, say `19.1.0-next.20261228.1`: the stable version the
// pending changesets add up to (the number the Version Packages PR shows), the
// UTC date `name-version` reads, and the day's number, from 1. Changesets has no
// date-only placeholder, so `name-version` writes the date and the number into
// the `snapshot` block of the runner's `.changeset/config.json`.
//
// N is one more than the highest N ANY member has on npm for that date, over
// every X.Y.Z. A publish that stopped half way has therefore used its number,
// and the snapshot that repairs it gets a new one. That matters because
// `changeset publish` skips a version npm already has: a second build under a
// used number would complete the first one's group with other code. A read can
// be minutes old, and the build runs in between, so `guard` asks npm again and
// refuses a version any member already has.
//
// `X.Y.Z-next.N`, a release-candidate cycle's version, has one number after
// `next` and never matches SNAPSHOT_VERSION. ⚠️ Semver puts a snapshot of a
// version ABOVE that version's candidates (20261228 > 0), so a caret range on
// a candidate can resolve to an older snapshot. Some of ours are carets: 27
// published members name others as `workspace:^`, packed as `^<version>`. The
// same carets let a snapshot's dependencies move to later snapshots and then to
// stable releases. Both are accepted costs of the amendment; the guard asks
// that a range admits THIS snapshot, not that it admits nothing else.
//
// ## Where the tooling runs from
//
// The preflight selects a commit OLDER than main's tip by construction (the
// newest with the full battery green ON it) and moves the tree to it, and the
// snapshot job checks that commit out. That tree's copy of this file need not
// know the modes the workflow calls -- the day after a change to this file
// lands, the selected commit still predates it, and an older script printing
// its usage on `stable-lane` or ignoring `--quiet-skip` would be a red run and
// a false card. So both jobs run the lane's own tooling from the WORKFLOW's
// commit: before the tree moves, `scripts/` is taken off `GITHUB_SHA` with
// `git archive` into LANE_TOOLING_DIR (the runner's temp dir, outside the
// tree, so the dry run's clean-tree check is untouched), the tree's
// `node_modules` is linked beside it (this file imports `semver`; a dangling
// link until the install, read by nothing before), and every snapshot-next.mjs
// call is LANE_TOOLING_CALL with ROOT_ENV (job env, ROOT_ENV_LINE) naming the
// tree it reads and versions. The build, the publish script and the registry
// read-back stay the selected tree's own, as they are what it ships. The
// supersede job reads main's own checkout and takes nothing. `snapshotWiring`
// pins the take before the detach, the link, the env and that no call runs
// off the selected tree.
//
// ## The quiet skip (schedule), the loud refusal (dispatch), and the card
//
// Seven refusals are EXPECTED of a daily proposal and say nothing is wrong
// (`SNAPSHOT_EXPECTED_REFUSALS`, one spelling shared with the card's module):
// the candidate already on `next` (`same-commit`), an RC cycle (`rc-cycle`), a
// member not yet on npm (`debut` -- daily until a person runs
// scripts/ci/npm-debut.mjs for it), no fully green commit on main
// (`no-green-commit`, the select step's; the red battery already has its own
// scheduled-full-run card), a stable prompt waiting or a stable publish running
// (`stable-lane`), another run's snapshot running (`snapshot-running`) and a
// candidate from before the stable release it is judged by (`behind-stable`; the
// last two by the amendment of 2027-01-02). On the SCHEDULE each is a QUIET SKIP: the step exits
// 0, prints a `::notice::`, writes the reason to the step summary, records
// `refusal=<kind>` and `reason=` in `$GITHUB_OUTPUT`, and the job's later steps
// and the snapshot job read that output and do nothing -- a green run, nothing
// queued, no card. On a DISPATCH the same reading is today's LOUD refusal: a
// red run with the reason, since a human asked and is watching -- and
// `refusal=<kind>` is recorded on BOTH starts, so the card, which files on a
// failed preflight with NO `refusal`, never files for an expected refusal (the
// select step's shell records `no-green-commit` the same way on both of its
// branches; `snapshotWiring` pins each branch on its own). The switch is
// `--quiet-skip`, which release.yml spells on the preflight job's refusing
// steps as the schedule-only expression QUIET_SKIP_EXPRESSION and never on the
// post-approval preflight. `proposalVerdict` is the one place the seven kinds,
// the flag and the exit code meet.
//
// Everything else that stops the preflight -- a NOT MEASURED read, a group that
// is not the publishable set, a dry run that fails, a step that died -- is an
// UNEXPECTED refusal: red on either start, with `reason=` recorded and no
// `refusal=`, and release.yml's `snapshot-next-card` job then files or
// refreshes ONE fixed-title card (scripts/ci/scheduled-full-run.mjs
// `snapshotCardIdentity`, the full-run card's own filer and de-dup -- no second
// filer). The same card files on a publish that fails AFTER the approval, a
// half-finished publish included: the fix is a fresh complete snapshot with a
// new number, never a republish into it and never a touch of `latest`. A
// success files nothing; a quiet skip files nothing; GitHub mails a scheduled
// run's failure to the cron's author alone, so nothing here relies on that mail.
//
// ## The publish mode (ADR-0125, amendment of 2026-12-28)
//
// `approval` holds the snapshot job at `release`, as the lines above describe.
// `automatic` runs it in NEXT_ENVIRONMENT, which has no reviewer. In neither does
// it hold an npm token: the job proves to npm who it is (below). `judgePublishMode` answers `automatic` only for the
// FIRST attempt of a SCHEDULED run (a re-run is a person's act, and an old run
// could put older code on `next`) with the switch exactly `true`, once the settings were read and
// hold:
//   - NEXT_ENVIRONMENT exists and admits the branch `main` alone. A job that
//     names an environment that does not exist CREATES it, with no protection,
//     so "missing" must be found here and not by the job;
//   - `release` still has a required reviewer (ADR-0125 D3). The two are read
//     together because the settings are edited together: reviewers taken off
//     the wrong environment would release stable versions by themselves.
// A setting that does not hold, and one that could not be read, is an UNEXPECTED
// refusal: nothing is published, by either mode, and the card files. It never
// falls back to `approval` in silence, which would read as a lane that works.
//
// The snapshot job's guard step asks for the event, the attempt and the switch
// again (AUTOMATIC_GUARD): "Re-run failed jobs" carries the mode of the
// first attempt, and a job can queue while somebody turns the switch off.
//
// `releaseGateWiring` holds the other half in CI, over every workflow of the
// repository: `publish` stays at the literal `environment: release`, nothing
// but the snapshot job names NEXT_ENVIRONMENT or picks its environment by an
// expression (one could evaluate to NEXT_ENVIRONMENT), nothing but those two jobs
// may ask GitHub for an identity (`id-token: write`), and no job reads an npm
// token. npm cannot hold a trusted publisher to one
// dist-tag, so this is what stands between the unattended publish and `latest`,
// with `guard` and the review of workflow changes.
//
// ## Publishing without a token (ADR-0125, the amendments for #46481 and #48232)
//
// npm's own command exchanges GitHub's identity of the job for a credential that
// is good for one package, where npm has the job registered for it (npm's
// "trusted publishing"; scripts/ci/npm-trust-next.mjs registers). The stable
// `publish` and the snapshot job both publish this way, each from its
// environment, and no workflow of this repository reads an npm token. When npm
// refuses the exchange its command says nothing and goes on with whatever token
// it finds, so two things are checked in the job BEFORE anything is built for
// the publish, by `trusted-publishing --environment NAME`:
//   - nothing else could publish: no npm token in the environment or in an
//     `.npmrc`; and the tools and manifests are what npm asks for (its version,
//     Node's, a runner of GitHub's own, `repository.url`);
//   - npm grants a credential for EVERY member of the group. One that is not
//     registered, whose registration has lapsed, or that npm does not know yet,
//     would be found half way through the publish otherwise. All refused members
//     are named at once, each kind with what puts it right.
// It publishes nothing, and it never prints an identity or a credential.
//
// ⛔ Nothing here publishes, tags, pushes or writes a dist-tag. `dry-run` runs the
// version step, `record-commit` and `changeset pack` in the working tree and puts
// the tree back; `supersede` cancels one kind of waiting run and writes nothing
// else; `stable-lane` reads and cannot write (its client refuses every non-GET).

import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import semver from 'semver';
import YAML from 'yaml';
import { boardReadBudget } from '../board-read.mjs';
import { EXIT_FINDINGS, EXIT_PREREQUISITE_NOT_MET } from '../import-prerequisite.mjs';
import { isEntrypoint } from '../invoked-as.mjs';
import { listWorkspacePackages } from '../release-github-releases.mjs';
import { collectPublishRuns, collectWaitingRuns, findVersionCommit, PUBLISH_JOB_NAME, PUBLISH_SETTLED_JOB_STATUSES, retryingReads, TransientReadFailure, versionCommitsOf } from '../release-pending-publish.mjs';
// The anchor package whose `next` version document the same-commit check reads
// (one group, one version: one read answers for every member).
import { ANCHOR_PACKAGE } from '../release-verify-npm.mjs';
// The seven expected refusals, spelled ONCE, where the card's case judgement
// reads them too (header, "The quiet skip").
import { SNAPSHOT_EXPECTED_REFUSALS } from './scheduled-full-run.mjs';
import { atLeast, environmentProblems, hasRequiredReviewer, isOurTrust, main as trustMain, membersToRegister, NEXT_ENVIRONMENT, parseTrustList, STABLE_ENVIRONMENT, TRUST, TRUST_ENVIRONMENTS, TRUST_NPM_MIN, TRUST_SCRIPT, trustArgs } from './npm-trust-next.mjs';
import { DEBUT_SCRIPT, main as debutMain, PLACEHOLDER_VERSION, placeholderFiles } from './npm-debut.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// The tree this script reads and versions (header, "Where the tooling runs
// from"): ROOT_ENV when the lane set it -- the workflow's checkout, while this
// file runs from the workflow commit's copy in the runner's temp dir -- else the
// repository this file sits in.
export const ROOT_ENV = 'SNAPSHOT_NEXT_ROOT';
export function laneRoot(env = process.env) {
  return env[ROOT_ENV] ? resolve(env[ROOT_ENV]) : resolve(HERE, '../..');
}
const REPO_ROOT = laneRoot();
const WORKFLOWS_DIR = resolve(HERE, '../../.github/workflows');
const RELEASE_WORKFLOW = join(WORKFLOWS_DIR, 'release.yml');
const PUBLISH_SCRIPT = resolve(HERE, '../release-snapshot-publish.sh');

// The one dist-tag this lane writes, and the one command that writes it -- the
// ruling's own words. release.yml's snapshot job runs it through PUBLISH_SCRIPT_CALL,
// that script carries this line and no other publishing command, and neither
// carries a tag push, a Release or a dist-tag write (pinned by the self-test).
export const SNAPSHOT_TAG = 'next';
export const PUBLISH_COMMAND = 'changeset publish --tag next --no-git-tag';
export const PUBLISH_SCRIPT_CALL = 'bash scripts/release-snapshot-publish.sh';
// The publish line as the script spells it: the ruling's command, its exit kept
// so npm's answers print before the script exits with it (release-publish.sh's
// shape).
export const PUBLISH_LINE = `${PUBLISH_COMMAND} || publish_status=$?`;
export const VERSION_COMMAND = 'changeset version --snapshot next';

// The version the version step writes once `name-version` has run (header, "The
// version"). A snapshot sits below the stable version it leads up to, so the
// stable lane's dist-tag step (scripts/release-dist-tags.mjs) moves `next` up
// when that version ships, and leaves alone a `next` that is already ahead of it.
export const SNAPSHOT_VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)-next\.(\d{8})\.([1-9]\d*)$/;
// A stable version, which `next` carries from a stable publish to the next snapshot.
export const STABLE_VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

// The @changesets/cli major whose publish rule (point 1 of the header) was read.
export const CHANGESETS_CLI_MAJOR = 3;

// release.yml's names for this lane: the dispatch input and the three job ids.
export const SNAPSHOT_INPUT = 'snapshot_next';
export const PREFLIGHT_JOB = 'snapshot-next-preflight';
export const SNAPSHOT_JOB = 'snapshot-next';
// The daily supersede (header): the job, and the one call it makes.
export const SUPERSEDE_JOB = 'snapshot-next-supersede';
export const SUPERSEDE_CALL = 'node scripts/ci/snapshot-next.mjs supersede --workflow release.yml';
// The card job (header, "The quiet skip"): files through the full-run card's
// own step module, never a second filer.
export const CARD_JOB = 'snapshot-next-card';
export const CARD_STEP_MODULE = 'scripts/ci/scheduled-full-run-card.mjs';
export const CARD_STEP = 'snapshotCardStep';
// Where the lane's tooling runs from (header, "Where the tooling runs from"):
// the preflight and snapshot jobs take `scripts/` off the WORKFLOW's commit
// into the runner's temp dir before the tree moves to the selected commit, link
// the tree's node_modules beside it (this file imports `semver`), and run every
// snapshot-next.mjs call from there with ROOT_ENV naming the tree.
export const LANE_TOOLING_DIR = '${RUNNER_TEMP}/lane-tooling';
export const LANE_TOOLING_TAKE = `git archive --format=tar "\${GITHUB_SHA}" scripts | tar -x -C "${LANE_TOOLING_DIR}"`;
export const LANE_TOOLING_LINK = `ln -s "\${GITHUB_WORKSPACE}/node_modules" "${LANE_TOOLING_DIR}/node_modules"`;
export const LANE_TOOLING_CALL = `node "${LANE_TOOLING_DIR}/scripts/ci/snapshot-next.mjs"`;
export const ROOT_ENV_LINE = `${ROOT_ENV}: \${{ github.workspace }}`;
// The preflight job's other two refusing calls, and the recorded commit.
export const STABLE_LANE_CALL = `${LANE_TOOLING_CALL} stable-lane --workflow release.yml`;
export const NAME_VERSION_CALL = `${LANE_TOOLING_CALL} name-version`;
export const RECORD_COMMIT_CALL = `${LANE_TOOLING_CALL} record-commit --commit "$COMMIT"`;
// The quiet skip's switch, and how release.yml spells it on the preflight job's
// refusing steps: present on the schedule, absent on a dispatch, by one
// expression the runner evaluates before the shell sees the line.
export const QUIET_SKIP_FLAG = '--quiet-skip';
export const QUIET_SKIP_EXPRESSION = "${{ github.event_name == 'schedule' && ' --quiet-skip' || '' }}";
// The refusal kinds this script records that are NOT expected of a daily
// proposal (header, check 5): refused on either start, and the card files.
export const UNEXPECTED_REFUSALS = Object.freeze(['group', 'same-commit-unrecorded']);
// The bookkeeping job the OTHER cron starts (#11233), which the snapshot cron never starts.
export const BOOKKEEPING_JOB = 'version-pr';
// One daily tick, `M H * * *` -- the ruling binds once a day, never a repeat.
export const DAILY_CRON = /^\d{1,2} \d{1,2} \* \* \*$/;
// The approval screen's shape as the jobs API names it, read by `supersede` to
// find a waiting snapshot prompt; the self-test holds release.yml's `name:` to
// render inside it and outside PUBLISH_JOB_NAME.
export const SNAPSHOT_JOB_NAME = /^Snapshot next of main ([0-9a-f]{12}) \(awaiting approval\)$/;
// The publish mode (header): the two environments, the approved mode's token,
// the switch, and how release.yml spells each on the snapshot job. ⛔ Only the
// exact word `automatic` leaves `release`, so an empty mode is held.
export const AUTOPUBLISH_VARIABLE = 'OS_RELEASE_NEXT_AUTOPUBLISH_ENABLED';
export const PUBLISH_JOB = 'publish';
// The snapshot job in either mode, which check 7 looks for in other runs, and
// the statuses of one that has not started.
export const SNAPSHOT_ANY_JOB_NAME = /^Snapshot next of main ([0-9a-f]{12}) \((?:awaiting approval|automatic)\)$/;
const JOB_NOT_STARTED = Object.freeze(['waiting', 'pending', 'queued', 'requested']);
const MODE_OUTPUT = `needs.${PREFLIGHT_JOB}.outputs.publish-mode`;
const ENVIRONMENT_EXPRESSION = `\${{ ${MODE_OUTPUT} == 'automatic' && '${NEXT_ENVIRONMENT}' || '${STABLE_ENVIRONMENT}' }}`;
export const ENVIRONMENT_LINE = `environment: ${ENVIRONMENT_EXPRESSION}`;
export const SNAPSHOT_NAME_LINE = `name: Snapshot next of main \${{ needs.${PREFLIGHT_JOB}.outputs.commit-short }} \${{ ${MODE_OUTPUT} == 'automatic' && '(automatic)' || '(awaiting approval)' }}`;
// The guard step's condition, and the step env it reads.
export const AUTOMATIC_GUARD = Object.freeze([
  `if [ "\${PUBLISH_MODE}" = 'automatic' ]; then`,
  `if [ "\${EVENT_NAME}" != 'schedule' ] || [ "\${RUN_ATTEMPT}" != '1' ]; then`,
  'echo "refusal=automatic-withheld" >> "$GITHUB_OUTPUT"',
  '<error>',
  'exit 1',
  'fi',
  `if [ "\${AUTOPUBLISH_SWITCH}" != 'true' ]; then`,
  '<error>',
  'exit 1',
  'fi',
  'fi',
]);
export const AUTOMATIC_GUARD_ENV = Object.freeze([
  `PUBLISH_MODE: \${{ ${MODE_OUTPUT} }}`,
  `AUTOPUBLISH_SWITCH: \${{ vars.${AUTOPUBLISH_VARIABLE} }}`,
  'RUN_ATTEMPT: ${{ github.run_attempt }}',
  'EVENT_NAME: ${{ github.event_name }}',
]);
export const PUBLISH_MODE_CALL = `${LANE_TOOLING_CALL} publish-mode`;
// Publishing without a token (header): how each job asks npm, and the one line
// with which a step gives up the job's identity.
export const TRUSTED_CALL = `${LANE_TOOLING_CALL} trusted-publishing --environment "$PUBLISH_ENVIRONMENT"`;
export const STABLE_TRUSTED_CALL = `node scripts/ci/snapshot-next.mjs trusted-publishing --environment ${STABLE_ENVIRONMENT}`;
export const DROP_IDENTITY = 'unset ACTIONS_ID_TOKEN_REQUEST_URL ACTIONS_ID_TOKEN_REQUEST_TOKEN';
// npm's documented floors for trusted publishing (docs.npmjs.com/trusted-publishers).
export const TRUSTED_NPM_MIN = '11.5.1';
export const TRUSTED_NODE_MIN = '22.14.0';
// The stable lane's jobs that a snapshot dispatch must not start.
export const STABLE_JOBS = Object.freeze(['release-integrity', 'full-battery', 'publish', 'docker']);
// Every job the daily snapshot cron must leave skipped: the stable lane, the
// stable prompt sweep (ruling line 3 leaves it untouched) and the bookkeeping job.
export const NEVER_ON_SNAPSHOT_SCHEDULE = Object.freeze([...STABLE_JOBS, 'stale-prompts', BOOKKEEPING_JOB]);
// Main's tip as the job's `fetch-depth: 0` checkout fetched it: the second
// place `preflight` reads the RC cycle (header, check 2). Both jobs pass it.
export const MAIN_REF = 'refs/remotes/origin/main';
const PRE_JSON = '.changeset/pre.json';

const DEFAULT_REGISTRY = 'https://registry.npmjs.org';
const REQUEST_TIMEOUT_MS = 15_000;
const REGISTRY_ATTEMPTS = 3;
const DEP_FIELDS = Object.freeze(['dependencies', 'peerDependencies', 'optionalDependencies']);
const ALL_DEP_FIELDS = Object.freeze([...DEP_FIELDS, 'devDependencies']);

/** A registry read that produced no answer. */
export class RegistryUnreadable extends Error {}

// Set by `selfTest()` only after its verdict prints, and read at the dispatch.
let selfTestReachedVerdict = false;

// ---------------------------------------------------------------------------
// The rules -- pure
// ---------------------------------------------------------------------------

/** The RC-cycle refusal: `.changeset/pre.json` text (or null when absent). */
export function preModeRefusal(preJsonText) {
  if (preJsonText === null || preJsonText === undefined) return null;
  let mode;
  try {
    mode = JSON.parse(preJsonText)?.mode;
  } catch (err) {
    return `.changeset/pre.json is not JSON (${err.message}), so whether a release-candidate cycle owns \`next\` is unknown. Refusing rather than guessing.`;
  }
  if (mode === 'pre') {
    return '.changeset/pre.json says `mode: pre`: a release-candidate cycle owns the `next` channel (ADR-0087), and changesets refuses both `version --snapshot` and `publish --tag` in pre mode. No snapshot is cut until the cycle exits.';
  }
  if (mode !== 'exit') {
    return `.changeset/pre.json carries mode ${JSON.stringify(mode)}, which is neither \`pre\` nor \`exit\`. Refusing rather than guessing what it means for \`next\`.`;
  }
  return null;
}

/**
 * The RC-cycle refusals from BOTH readings: `.changeset/pre.json` in the
 * selected commit's tree and at MAIN_REF (each text, or null when absent).
 * Either one in `mode: pre` refuses; each refusal names where it was read.
 */
export function preCycleRefusals({ atCommit, atMain, mainRef = MAIN_REF }) {
  const out = [];
  const commit = preModeRefusal(atCommit);
  if (commit) out.push(`at the selected commit: ${commit}`);
  const main = preModeRefusal(atMain);
  if (main) out.push(`at ${mainRef} (main's tip as this job fetched it, newer than the selected commit): ${main}`);
  return out;
}

/** The fixed group's member names, or a refusal when the config is not one group. */
export function fixedGroup(config) {
  const fixed = config?.fixed;
  if (!Array.isArray(fixed) || fixed.length !== 1 || !Array.isArray(fixed[0]) || fixed[0].length === 0) {
    return { names: [], problem: `.changeset/config.json must carry exactly one non-empty \`fixed\` group (found ${JSON.stringify(fixed)?.slice(0, 80)}); the snapshot is one version of that group.` };
  }
  return { names: [...fixed[0]].sort(), problem: null };
}

/** The publishable workspace and the fixed group must be the same set. */
export function groupProblems(fixedNames, publishableNames) {
  const fixed = new Set(fixedNames);
  const publishable = new Set(publishableNames);
  const problems = [];
  for (const name of [...publishable].sort()) {
    if (!fixed.has(name)) problems.push(`${name} is publishable but not in the fixed group, so the snapshot would not version it and \`changeset publish\` could ship it at its own version`);
  }
  for (const name of [...fixed].sort()) {
    if (!publishable.has(name)) problems.push(`${name} is in the fixed group but is not a publishable workspace package`);
  }
  return problems;
}

/**
 * The debut rule over one registry reading per member: `null` = never
 * published (404). A member with versions but no `latest` is refused too: npm
 * gives `latest` to a publish when the package has none, so that publish would
 * write it.
 */
export function debutRefusals(states) {
  const refusals = [];
  for (const [name, state] of Object.entries(states).sort(([a], [b]) => a.localeCompare(b))) {
    if (state === null) {
      refusals.push(`${name} has no version on npm: its first publish would take \`latest\` whatever tag it carries. No snapshot is cut, and no stable release goes out, until the person who holds the npm account has run \`node ${DEBUT_SCRIPT} --run\`.`);
    } else if (!state.distTags?.latest) {
      refusals.push(`${name} is on npm with no \`latest\` dist-tag, so a publish would set it. Refusing.`);
    }
  }
  return refusals;
}

/**
 * The same-commit check (header, check 5) -- pure. `nextVersion` is the anchor
 * package's `next` dist-tag as read, `publishedCommit` the commit it was
 * published from: a snapshot's `gitHead` on npm (null when it records none), a
 * stable version's version commit (null when the candidate does not carry that
 * version, so it cannot be that commit).
 *   - `next` carries neither (an RC cycle's `X.Y.Z-next.N`, or unset): nothing
 *     to compare, passes through;
 *   - the same commit: the EXPECTED refusal `same-commit`;
 *   - a snapshot recording no commit: not cut by this lane -- refused, and not
 *     one of the expected kinds.
 */
export function sameCommitRefusal({ commit, nextVersion, publishedCommit }) {
  if (!commit || !nextVersion) return null;
  if (STABLE_VERSION.test(String(nextVersion))) {
    if (publishedCommit !== commit) return null;
    return {
      kind: 'same-commit',
      text: `the candidate ${commit} is the version commit the stable ${nextVersion} was published from, and \`next\` carries nothing newer: nothing new to propose until main gains a newer fully green commit.`,
    };
  }
  if (!SNAPSHOT_VERSION.test(String(nextVersion))) return null;
  if (!publishedCommit) {
    return {
      kind: 'same-commit-unrecorded',
      text: `the current \`next\` snapshot ${nextVersion} records no commit on npm (no \`gitHead\`), so whether the candidate ${commit} equals it cannot be read. Every snapshot this lane cuts records its commit; one that does not was not cut here -- an incident for the maintainer (ADR-0125), never repaired with a counter-publish.`,
    };
  }
  if (publishedCommit === commit) {
    return {
      kind: 'same-commit',
      text: `the candidate ${commit} is the commit the current \`next\` snapshot ${nextVersion} was published from (its recorded \`gitHead\`): nothing new to propose until main gains a newer fully green commit.`,
    };
  }
  return null;
}

/**
 * The version a candidate is compared with: what `next` names, or the stable
 * `latest` where that is newer, because the stable publish could not move `next`
 * up to it. `null` when `next` is unset.
 */
export function releaseToJudge({ next = null, latest = null } = {}) {
  return semver.valid(next) && STABLE_VERSION.test(String(latest)) && semver.gt(latest, next) ? latest : next;
}

/**
 * A candidate from before the version commit of the stable version it is judged by
 * (header, check 5) -- pure. `carries` is the version the candidate's own
 * tree is at: only the version commit moves it, and the lane cuts from main
 * alone, so an older one means the candidate comes before that commit. Its
 * snapshot (19.1.0-next.20261231.1) would sort below `next` (19.1.0). Refused
 * as an expected kind: it clears by itself. Any other `next` has no version commit to
 * be behind, and passes through.
 */
export function behindStableRefusal({ commit, nextVersion, carries }) {
  if (!commit || !STABLE_VERSION.test(String(nextVersion))) return null;
  if (!semver.lt(carries, nextVersion)) return null;
  return {
    kind: 'behind-stable',
    text: `the candidate ${commit} is at ${carries}, from before the version commit of the stable ${nextVersion}, and \`next\` carries nothing newer: its snapshot would sort below ${nextVersion}, so \`next\` would be older than \`latest\`. It clears when a commit from that version commit on has the full battery green.`,
  };
}

/**
 * The stable lane's state, and another run's snapshot (header, checks 6 and 7), judged over release.yml's runs as
 * the stable sweep reads them -- pure. Each run is `{ id, event, status, jobs:
 * [{ name, status }] | null }`. A stable `Publish <version> to npm (awaiting
 * approval)` job `waiting` is a prompt the maintainer has not answered; one in
 * any status but `waiting` or `completed` is a stable publish running. Either
 * is the EXPECTED refusal `stable-lane`. A snapshot job `in_progress`, in either
 * publish mode, is the EXPECTED refusal `snapshot-running`; one that has not
 * started refuses nothing, and a status GitHub does not document is unread. The
 * calling run and a completed run (its jobs are not read) are passed over.
 */
export function judgeStableLane({ runs, currentRunId }) {
  const refusals = [];
  const unread = [];
  for (const run of runs) {
    const id = String(run.id);
    if (id === String(currentRunId) || run.status === 'completed') continue;
    if (!Array.isArray(run.jobs)) {
      // The stable sweep's own reading (`judgePublishInFlight`): a run still
      // in flight whose jobs were not read is unread, never "clear".
      unread.push(`run ${id} is ${run.status} and its jobs were not read`);
      continue;
    }
    for (const job of run.jobs) {
      const snapshot = SNAPSHOT_ANY_JOB_NAME.exec(job.name);
      if (snapshot) {
        if (job.status === 'in_progress') {
          refusals.push({ kind: 'snapshot-running', text: `another run is publishing a \`next\` snapshot: "${job.name}" is ${job.status} in run ${id} (${run.event}). That run publishes the day's snapshot.` });
        } else if (job.status !== 'completed' && !JOB_NOT_STARTED.includes(job.status)) {
          unread.push(`whether "${job.name}" in run ${id} is running: its status is ${job.status}, which this lane does not know`);
        }
        continue;
      }
      const m = PUBLISH_JOB_NAME.exec(job.name);
      if (!m) continue;
      if (job.status === 'waiting') {
        refusals.push({ kind: 'stable-lane', text: `a stable release prompt is waiting at approval: "Publish ${m[1]} to npm" in run ${id} (${run.event}). The maintainer is shown one prompt at a time; the snapshot proposes again tomorrow.` });
      } else if (!PUBLISH_SETTLED_JOB_STATUSES.includes(job.status)) {
        refusals.push({ kind: 'stable-lane', text: `a stable publish is running: "Publish ${m[1]} to npm" is ${job.status} in run ${id} (${run.event}). No snapshot is cut beside a stable publish; it proposes again tomorrow.` });
      }
    }
  }
  return { refusals, unread };
}

/**
 * The verdict of one reading, as the preflight job acts on it (header, "The
 * quiet skip") -- pure. `refusals` are `{ kind, text }`, `unread` the NOT
 * MEASURED lines, `quietSkip` the schedule's switch.
 *
 *   pass              exit 0, no outputs.
 *   skipped           exit 0, `refusal=<kind>` + `reason`: the QUIET SKIP --
 *                     every refusal one of the seven expected kinds, nothing
 *                     unread, on the schedule. Green, nothing queued.
 *   refused-expected  exit EXIT_FINDINGS, the same outputs: that reading on a
 *                     dispatch -- today's loud refusal, which files no card.
 *   refused           exit EXIT_FINDINGS, `reason` alone: an UNEXPECTED refusal,
 *                     or an expected one beside something unread -- red on
 *                     either start, and the card files on it.
 *   not-measured      exit EXIT_PREREQUISITE_NOT_MET, `reason` alone: nothing
 *                     refused but something unread -- red on either start.
 */
export function proposalVerdict({ refusals, unread = [], quietSkip = false }) {
  const reason = [...refusals.map((r) => r.text), ...unread.map((u) => `NOT MEASURED -- ${u}`)].join(' | ').replace(/\s*\r?\n\s*/g, ' ');
  if (refusals.length === 0 && unread.length === 0) return { verdict: 'pass', exit: 0, outputs: {} };
  if (refusals.length === 0) return { verdict: 'not-measured', exit: EXIT_PREREQUISITE_NOT_MET, outputs: { reason } };
  const expected = unread.length === 0 && refusals.every((r) => SNAPSHOT_EXPECTED_REFUSALS.includes(r.kind));
  if (!expected) return { verdict: 'refused', exit: EXIT_FINDINGS, outputs: { reason } };
  const outputs = { refusal: refusals[0].kind, reason };
  return quietSkip ? { verdict: 'skipped', exit: 0, outputs } : { verdict: 'refused-expected', exit: EXIT_FINDINGS, outputs };
}

/** `$GITHUB_OUTPUT`: one `key=value` line each, in ONE append; false when the runner names no file. */
export function writeStepOutputs(outputs, env = process.env) {
  const entries = Object.entries(outputs ?? {});
  if (!env.GITHUB_OUTPUT || entries.length === 0) return false;
  appendFileSync(env.GITHUB_OUTPUT, `${entries.map(([k, v]) => `${k}=${String(v).replace(/\r?\n/g, ' ')}`).join('\n')}\n`);
  return true;
}

/** The UTC date a snapshot carries: `YYYYMMDD`. */
export function snapshotDate(now) {
  return new Date(now).toISOString().slice(0, 10).replaceAll('-', '');
}

/**
 * The day's next free number (header, "The version") -- pure. `states` is the
 * group as read from npm, a member never published being `null`.
 */
export function nextSnapshotNumber(states, date) {
  let highest = 0;
  for (const state of Object.values(states)) {
    for (const version of state?.versionList ?? []) {
      const m = SNAPSHOT_VERSION.exec(version);
      if (m && m[1] === date) highest = Math.max(highest, Number(m[2]));
    }
  }
  return highest + 1;
}

/** The members that already have `version` on npm: publishing it again would mix two builds. */
export function takenVersionProblems(states, version) {
  const taken = Object.keys(states).filter((name) => states[name]?.versionList?.includes(version)).sort();
  if (taken.length === 0) return [];
  return [`${version} is already on npm for ${taken.length} of ${Object.keys(states).length} member(s) (${taken.slice(0, 3).join(', ')}${taken.length > 3 ? ', ...' : ''}). \`changeset publish\` would skip those and add this build's packages beside them. Start a new snapshot; it takes the next number.`];
}

/** The versions the snapshot step wrote, judged as ONE snapshot of the whole group. */
export function versionProblems(packages) {
  const problems = [];
  const versions = new Set();
  for (const { name, version } of packages) {
    versions.add(version);
    if (!SNAPSHOT_VERSION.test(String(version))) {
      problems.push(`${name}@${version} is not a \`next\` snapshot version (expected X.Y.Z-next.YYYYMMDD.N). Either the version step did not run, it ran without \`name-version\`, or it found no changeset to version.`);
    }
  }
  if (packages.length === 0) problems.push('no publishable package was found, so there is nothing to judge -- refusing to pass over nothing');
  if (versions.size > 1) problems.push(`the publishable packages carry ${versions.size} versions (${[...versions].slice(0, 4).join(', ')}); a snapshot of the fixed group is one version`);
  return { problems, version: versions.size === 1 ? [...versions][0] : null };
}

/** A tag a manifest, an `.npmrc` or the environment would hand the publish. */
export function tagOverrideProblems({ manifests = [], npmrcs = [], env = {} }) {
  const problems = [];
  for (const { name, manifest } of manifests) {
    const tag = manifest?.publishConfig?.tag;
    if (tag !== undefined && tag !== SNAPSHOT_TAG) problems.push(`${name} declares publishConfig.tag ${JSON.stringify(tag)}, which could publish it under a dist-tag other than \`next\``);
  }
  for (const { path, text } of npmrcs) {
    for (const line of String(text).split('\n')) {
      const m = /^\s*tag\s*=\s*(.*?)\s*$/.exec(line);
      if (m && m[1] !== SNAPSHOT_TAG) problems.push(`${path} sets \`tag\` to ${JSON.stringify(m[1])}, which could publish under a dist-tag other than \`next\``);
    }
  }
  for (const key of ['npm_config_tag', 'NPM_CONFIG_TAG']) {
    if (Object.hasOwn(env, key) && env[key] !== SNAPSHOT_TAG) problems.push(`the environment sets ${key} (value not printed), which could publish under a dist-tag other than \`next\``);
  }
  return problems;
}

/**
 * Changesets' own publish plan (`changeset publish-plan -o`), judged: it must
 * publish exactly the group, each member at the snapshot version, and tag
 * nothing. The plan's `tag` field is NOT the tag that ships -- `publish-plan`
 * takes no `--tag`, and `changeset publish --tag next` overrides every
 * release's tag (header, point 1) -- so it is not read.
 */
export function planProblems(plan, { fixedNames, version }) {
  const problems = [];
  const entries = Array.isArray(plan) ? plan.flat() : [];
  const published = new Map();
  for (const entry of entries) {
    if (entry?.kind === 'tag-only') {
      problems.push(`the plan would create a git tag for ${entry.name}; the snapshot lane creates none`);
      continue;
    }
    if (entry?.kind !== 'publish') {
      problems.push(`the plan carries an entry of kind ${JSON.stringify(entry?.kind)} this guard does not know`);
      continue;
    }
    published.set(entry.name, entry.version);
  }
  for (const name of fixedNames) {
    if (!published.has(name)) problems.push(`${name} is not in the publish plan: the snapshot would ship the group without it`);
    else if (published.get(name) !== version) problems.push(`the plan publishes ${name}@${published.get(name)}, not the snapshot ${version}`);
  }
  for (const name of published.keys()) {
    if (!fixedNames.includes(name)) problems.push(`the plan publishes ${name}, which is not in the fixed group`);
  }
  return { problems, count: published.size };
}

/** One packed manifest, as `pnpm pack` substituted it, judged against the snapshot (and, with `commit`, the recorded commit). */
export function packedManifestProblems(manifest, { name, version, fixedNames, commit = null }) {
  const problems = [];
  const fixed = new Set(fixedNames);
  if (manifest?.name !== name) problems.push(`the tarball packed for ${name} carries the name ${JSON.stringify(manifest?.name)}`);
  if (manifest?.version !== version) problems.push(`${name}: the packed version is ${JSON.stringify(manifest?.version)}, not ${version}`);
  if (commit && manifest?.gitHead !== commit) {
    problems.push(`${name}: the packed manifest records gitHead ${JSON.stringify(manifest?.gitHead ?? null)}, not the selected commit ${commit} -- the next preflight's same-commit check reads this back from npm (run \`record-commit\` after the version step)`);
  }
  const tag = manifest?.publishConfig?.tag;
  if (tag !== undefined && tag !== SNAPSHOT_TAG) problems.push(`${name}: the packed manifest declares publishConfig.tag ${JSON.stringify(tag)}`);
  let internal = 0;
  for (const field of ALL_DEP_FIELDS) {
    for (const [dep, range] of Object.entries(manifest?.[field] ?? {})) {
      if (String(range).startsWith('workspace:')) {
        problems.push(`${name}: ${field}.${dep} is still ${JSON.stringify(range)} in the packed manifest -- the publish would ship a range no registry can resolve`);
        continue;
      }
      if (!DEP_FIELDS.includes(field) || !fixed.has(dep)) continue;
      internal += 1;
      // npm's own reading, so no `includePrerelease`: `^18.0.0` never installs 18.4.0-next.*.
      if (!semver.validRange(range) || !semver.satisfies(version, range)) {
        problems.push(`${name}: ${field}.${dep} is ${JSON.stringify(range)}, which the snapshot ${version} does not satisfy -- an install of ${name}@next would not resolve ${dep}@next`);
      }
    }
  }
  return { problems, internal };
}

// ---------------------------------------------------------------------------
// The reads
// ---------------------------------------------------------------------------

/**
 * One GET of the registry. A request that got no answer at all is sent again,
 * twice at most. The dry run needs it (#46544, the first run of the #46435
 * format): it reads npm, holds the event loop for minutes in the version step,
 * and reads again, and the first request on each pooled connection npm has
 * closed meanwhile fails with `fetch failed`. ⛔ An HTTP status is an answer
 * and is never asked twice; a request that ran out of time is not repeated.
 */
async function registryGet(url, accept, { fetchImpl, timeoutMs, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fetchImpl(url, { headers: { Accept: accept, 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      if (attempt === REGISTRY_ATTEMPTS || err?.name === 'TimeoutError') {
        throw new RegistryUnreadable(`GET ${url} -- ${err.message}${err.cause?.code ? ` (${err.cause.code})` : ''}, attempt ${attempt} of ${REGISTRY_ATTEMPTS}`);
      }
      await sleep(attempt * 500);
    }
  }
}

/**
 * One package's registry state: `{ distTags, versions, versionList }`, `null` when the
 * package has never been published (the abbreviated packument answers 404),
 * and a `RegistryUnreadable` throw when the registry did not answer. The
 * dist-tags endpoint is not used: for a scoped package that was never
 * published it answers 401, which cannot be told from a refusal to read.
 */
export async function readRegistryState(name, { registry = DEFAULT_REGISTRY, fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS, sleep } = {}) {
  const url = `${registry.replace(/\/$/, '')}/${name.replace('/', '%2F')}`;
  const res = await registryGet(url, 'application/vnd.npm.install-v1+json', { fetchImpl, timeoutMs, sleep });
  if (res.status === 404) return null;
  if (!res.ok) throw new RegistryUnreadable(`GET ${url} -> HTTP ${res.status}`);
  let body;
  try {
    body = await res.json();
  } catch (err) {
    throw new RegistryUnreadable(`GET ${url} -> not JSON (${err.message})`);
  }
  if (!body || typeof body !== 'object' || typeof body['dist-tags'] !== 'object' || typeof body.versions !== 'object') {
    throw new RegistryUnreadable(`GET ${url} -> no dist-tags / versions in the answer`);
  }
  return { distTags: { ...body['dist-tags'] }, versions: Object.keys(body.versions).length, versionList: Object.keys(body.versions) };
}

/**
 * The commit one published version records (header, check 5): the version
 * document's `gitHead` -- the lane writes it with `record-commit`, and npm's own
 * publish records one when the manifest carries none. `null` when the document
 * records no commit; a `RegistryUnreadable` throw when the registry did not
 * answer, or answered something other than that version's document -- a
 * version the dist-tags name but the registry will not serve is not an answer.
 */
export async function readPublishedCommit(name, version, { registry = DEFAULT_REGISTRY, fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS, sleep } = {}) {
  const url = `${registry.replace(/\/$/, '')}/${name.replace('/', '%2F')}/${encodeURIComponent(String(version))}`;
  const res = await registryGet(url, 'application/json', { fetchImpl, timeoutMs, sleep });
  if (!res.ok) throw new RegistryUnreadable(`GET ${url} -> HTTP ${res.status}`);
  let body;
  try {
    body = await res.json();
  } catch (err) {
    throw new RegistryUnreadable(`GET ${url} -> not JSON (${err.message})`);
  }
  if (!body || typeof body !== 'object' || body.version !== version) throw new RegistryUnreadable(`GET ${url} -> not the version document of ${name}@${version}`);
  return typeof body.gitHead === 'string' && /^[0-9a-f]{40}$/.test(body.gitHead) ? body.gitHead : null;
}

/**
 * The commit the stable VERSION was published from, as far as the candidate
 * COMMIT can be it (header, check 5): the version commit on the candidate's
 * first-parent history, found by the function that picks what the publish job
 * checks out. `commit` is null when the candidate carries another version, and
 * `carries` is the version it does carry. Throws on a shallow clone or a history
 * git cannot read.
 */
export function stableCommitFor({ root = REPO_ROOT, commit, version }) {
  const found = findVersionCommit({ cwd: root, head: commit });
  return { carries: found.version, commit: found.version === version ? found.versionCommit : null };
}

/** Every member's registry state, eight at a time; unreadable ones are listed, never guessed. */
export async function readGroupStates(names, { read = readRegistryState, concurrency = 8 } = {}) {
  const states = {};
  const unread = [];
  const queue = [...names];
  const worker = async () => {
    while (queue.length) {
      const name = queue.shift();
      try {
        states[name] = await read(name);
      } catch (err) {
        unread.push(`${name}: ${err.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker));
  return { states, unread: unread.sort() };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function readOptional(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

/**
 * `.changeset/pre.json` at REF, read from git: the text, or null when REF's
 * tree has no such file. Throws when REF does not resolve or git cannot read
 * it -- whether main is in a cycle is then unknown, which is never a pass.
 */
export function readPreJsonAt(root, ref) {
  if (!/^[A-Za-z0-9._/-]+$/.test(ref)) throw new Error(`${JSON.stringify(ref)} is not a ref spelling this reader accepts`);
  const commit = run('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: root });
  if (commit.status !== 0) throw new Error(`${ref} does not resolve to a commit here, so whether main has entered a release-candidate cycle is unknown (the checkout must fetch main: fetch-depth: 0)`);
  const ls = run('git', ['ls-tree', '--name-only', ref, '--', PRE_JSON], { cwd: root });
  if (ls.status !== 0) throw new Error(`git ls-tree ${ref} -- ${PRE_JSON} failed (exit ${ls.status}): ${ls.stderr.trim()}`);
  if (ls.stdout.trim() === '') return null;
  const show = run('git', ['show', `${ref}:${PRE_JSON}`], { cwd: root });
  if (show.status !== 0) throw new Error(`git show ${ref}:${PRE_JSON} failed (exit ${show.status}): ${show.stderr.trim()}`);
  return show.stdout;
}

function workspaceState(root) {
  const config = readJson(join(root, '.changeset/config.json'));
  const group = fixedGroup(config);
  const publishable = [...listWorkspacePackages(root).values()].sort((a, b) => a.name.localeCompare(b.name));
  return { group, publishable };
}

// ---------------------------------------------------------------------------
// The modes
// ---------------------------------------------------------------------------

/**
 * The refusals that hold before any deployment is queued, each `{ kind, text }`
 * (the kinds: `rc-cycle`, `group`, `debut`, `same-commit`,
 * `same-commit-unrecorded`, `behind-stable`). With `commit`, the same-commit
 * check reads the anchor's `next` version document, or for a stable `next` the
 * candidate's history (header, check 5). Returns the report.
 */
export async function preflight({
  root = REPO_ROOT,
  read = readRegistryState,
  readCommit = readPublishedCommit,
  readStableCommit = stableCommitFor,
  mainRef = MAIN_REF,
  commit = null,
  anchor = ANCHOR_PACKAGE,
  readPre = () => ({ atCommit: readOptional(join(root, PRE_JSON)), atMain: readPreJsonAt(root, mainRef) }),
} = {}) {
  const refusals = [];
  const { atCommit, atMain } = readPre();
  refusals.push(...preCycleRefusals({ atCommit, atMain, mainRef }).map((text) => ({ kind: 'rc-cycle', text })));
  const { group, publishable } = workspaceState(root);
  if (group.problem) refusals.push({ kind: 'group', text: group.problem });
  refusals.push(...groupProblems(group.names, publishable.map((p) => p.name)).map((text) => ({ kind: 'group', text })));
  const { states, unread } = await readGroupStates(group.names, { read });
  refusals.push(...debutRefusals(states).map((text) => ({ kind: 'debut', text })));
  const nextVersion = states[anchor]?.distTags?.next ?? null;
  let publishedCommit = null;
  const judged = releaseToJudge(states[anchor]?.distTags);
  const stable = STABLE_VERSION.test(String(judged));
  if (commit && (stable || SNAPSHOT_VERSION.test(String(judged)))) {
    try {
      let behind = null;
      if (stable) {
        const read = await readStableCommit({ root, commit, version: judged });
        publishedCommit = read.commit;
        behind = behindStableRefusal({ commit, nextVersion: judged, carries: read.carries });
      } else {
        publishedCommit = await readCommit(anchor, judged);
      }
      const refusal = sameCommitRefusal({ commit, nextVersion: judged, publishedCommit }) ?? behind;
      if (refusal) refusals.push(refusal);
    } catch (err) {
      unread.push(`${anchor}@${judged} (the commit it was published from): ${err.message}`);
    }
  }
  return {
    ok: refusals.length === 0 && unread.length === 0,
    members: group.names.length,
    refusals,
    unread,
    mainRef,
    commit,
    next: { anchor, version: nextVersion, judged, commit: publishedCommit },
    packages: group.names.map((name) => ({ name, latest: states[name]?.distTags?.latest ?? null, next: states[name]?.distTags?.next ?? null, published: Object.hasOwn(states, name) ? states[name] !== null : null })),
  };
}

/**
 * `name-version` (header, "The version"): the `snapshot` block the version step
 * reads, written into the tree's `.changeset/config.json`. A workspace edit the
 * lane never commits. A member npm did not answer for throws: its number could
 * be a used one.
 */
export async function nameVersion({ root = REPO_ROOT, read = readRegistryState, now = Date.now() } = {}) {
  const path = join(root, '.changeset/config.json');
  const config = readJson(path);
  const group = fixedGroup(config);
  if (group.problem) throw new Error(group.problem);
  const { states, unread } = await readGroupStates(group.names, { read });
  if (unread.length > 0) throw new RegistryUnreadable(`the versions of ${unread.length} member(s) were not read, so which number is free today is unknown: ${unread.slice(0, 3).join('; ')}`);
  const date = snapshotDate(now);
  const number = nextSnapshotNumber(states, date);
  config.snapshot = { useCalculatedVersion: true, prereleaseTemplate: `{tag}.${date}.${number}` };
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
  return { date, number, members: group.names.length };
}

/**
 * `record-commit` (header, check 5): `gitHead` -- the commit the snapshot is
 * cut from -- written into every publishable manifest after the version step,
 * the way TypeScript's nightly records its commit. A workspace edit the lane
 * never commits, like the version step's own. Answers the count written.
 */
export function recordCommit({ root = REPO_ROOT, commit, publishable = workspaceState(root).publishable }) {
  if (!/^[0-9a-f]{40}$/.test(String(commit))) throw new Error(`record-commit needs the selected commit as 40 hex characters (got ${JSON.stringify(commit)})`);
  for (const p of publishable) {
    const path = join(p.dir, 'package.json');
    const manifest = readJson(path);
    manifest.gitHead = commit;
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  return publishable.length;
}

function run(cmd, args, { cwd = REPO_ROOT, env = process.env } = {}) {
  return spawnSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

function changesetBin(root) {
  return join(root, 'node_modules/.bin/changeset');
}

function changesetsCliMajor(root) {
  try {
    return semver.major(readJson(join(root, 'node_modules/@changesets/cli/package.json')).version);
  } catch {
    return null;
  }
}

function npmrcFiles(root, publishable) {
  const out = [];
  for (const dir of [root, ...publishable.map((p) => p.dir)]) {
    const path = join(dir, '.npmrc');
    if (existsSync(path)) out.push({ path: path.slice(root.length + 1) || '.npmrc', text: readFileSync(path, 'utf8') });
  }
  return out;
}

/** After the version step: the static checks, the version still free on npm, the plan, and (with `packDir`) the packed manifests -- their recorded `gitHead` too, with `commit`. */
export async function guard({ root = REPO_ROOT, packDir = null, env = process.env, commit = null, read = readRegistryState } = {}) {
  const problems = [];
  const pre = preModeRefusal(readOptional(join(root, '.changeset/pre.json')));
  if (pre) problems.push(pre);
  const major = changesetsCliMajor(root);
  if (major !== CHANGESETS_CLI_MAJOR) {
    problems.push(`@changesets/cli major ${major ?? 'unreadable'} is installed, but the rule that \`changeset publish --tag next\` tags every release \`next\` was read on major ${CHANGESETS_CLI_MAJOR}. Re-read it before this lane publishes.`);
  }
  const { group, publishable } = workspaceState(root);
  if (group.problem) problems.push(group.problem);
  problems.push(...groupProblems(group.names, publishable.map((p) => p.name)));
  const { problems: vProblems, version } = versionProblems(publishable);
  problems.push(...vProblems);
  const manifests = publishable.map((p) => ({ name: p.name, manifest: readJson(join(p.dir, 'package.json')) }));
  problems.push(...tagOverrideProblems({ manifests, npmrcs: npmrcFiles(root, publishable), env }));

  const report = { ok: false, version, tag: SNAPSHOT_TAG, members: group.names.length, planned: 0, packed: 0, internalRanges: 0, packages: [], problems, taken: false };
  if (problems.length > 0 || !version) return report;

  const { states, unread } = await readGroupStates(group.names, { read });
  if (unread.length > 0) throw new RegistryUnreadable(`whether ${version} is already on npm was not read for ${unread.length} member(s): ${unread.slice(0, 3).join('; ')}`);
  problems.push(...takenVersionProblems(states, version));
  // Nothing else was wrong up to here, and nothing after it is read.
  report.taken = problems.length > 0;
  if (report.taken) return report;

  const scratch = mkdtempSync(join(tmpdir(), 'snapshot-next-plan-'));
  try {
    const planFile = join(scratch, 'publish-plan.json');
    const planRun = run(changesetBin(root), ['publish-plan', '-o', planFile], { cwd: root });
    if (planRun.status !== 0 || !existsSync(planFile)) {
      problems.push(`\`changeset publish-plan\` failed (exit ${planRun.status}): ${(planRun.stderr || planRun.stdout).trim().split('\n').slice(-3).join(' / ')}`);
      return report;
    }
    const plan = readJson(planFile).plan;
    const judged = planProblems(plan, { fixedNames: group.names, version });
    problems.push(...judged.problems);
    report.planned = judged.count;
    if (packDir) {
      rmSync(packDir, { recursive: true, force: true });
      mkdirSync(packDir, { recursive: true });
      const packRun = run(changesetBin(root), ['pack', '--from-publish-plan', planFile, '--out-dir', packDir], { cwd: root });
      if (packRun.status !== 0) {
        problems.push(`\`changeset pack\` failed (exit ${packRun.status}): ${(packRun.stderr || packRun.stdout).trim().split('\n').slice(-3).join(' / ')}`);
        return report;
      }
      const packedPlan = readJson(join(packDir, 'publish-plan.json')).plan.flat().filter((e) => e.kind === 'publish');
      for (const entry of packedPlan.sort((a, b) => a.name.localeCompare(b.name))) {
        const tarball = join(packDir, entry.tarball?.path ?? '');
        const untar = run('tar', ['-xzOf', tarball, 'package/package.json'], { cwd: root });
        if (untar.status !== 0) {
          problems.push(`${entry.name}: could not read package/package.json out of ${entry.tarball?.path}`);
          continue;
        }
        const manifest = JSON.parse(untar.stdout);
        const { problems: p, internal } = packedManifestProblems(manifest, { name: entry.name, version, fixedNames: group.names, commit });
        problems.push(...p);
        report.internalRanges += internal;
        report.packed += 1;
        report.packages.push({ name: entry.name, version: manifest.version, tag: SNAPSHOT_TAG, internalRanges: internal });
      }
      if (report.packed !== group.names.length) problems.push(`${report.packed} of ${group.names.length} group members were packed`);
    } else {
      report.packages = group.names.map((name) => ({ name, version, tag: SNAPSHOT_TAG, internalRanges: null }));
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  report.ok = problems.length === 0;
  return report;
}

/** After the publish: `next` names the snapshot and `latest` did not move. */
export function verifyTags({ before, after, version }) {
  const incidents = [];
  const pending = [];
  const notes = [];
  for (const { name, latest } of before.packages) {
    const now = after[name];
    if (!now) {
      pending.push(`${name}: not readable yet`);
      continue;
    }
    if (now.distTags.latest !== latest) {
      if (now.distTags.latest === version) incidents.push(`${name}: \`latest\` moved from ${latest} to the snapshot ${version}`);
      else notes.push(`${name}: \`latest\` moved from ${latest} to ${now.distTags.latest} -- not to the snapshot, so a stable publish ran meanwhile`);
    }
    if (now.distTags.next !== version) pending.push(`${name}: \`next\` is ${now.distTags.next ?? 'unset'}, not ${version}`);
  }
  return { incidents, pending, notes };
}

async function verify({ recordFile, version, read = readRegistryState, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), delays = [10_000, 20_000, 30_000, 60_000, 60_000, 60_000, 120_000, 120_000] }) {
  const before = readJson(recordFile);
  const names = before.packages.map((p) => p.name);
  let last = null;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    const { states } = await readGroupStates(names, { read });
    const after = Object.fromEntries(Object.entries(states).filter(([, s]) => s !== null));
    last = verifyTags({ before, after, version });
    if (last.incidents.length > 0 || last.pending.length === 0) break;
    if (attempt < delays.length) await sleep(delays[attempt]);
  }
  return last;
}

// The tree as `git status` sees it: tracked changes and untracked files.
function treeState(root) {
  const res = run('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root });
  if (res.status !== 0) throw new Error(`git status failed: ${res.stderr.trim()}`);
  return res.stdout.split('\n').filter(Boolean);
}

function untracked(root) {
  const res = run('git', ['ls-files', '--others', '--exclude-standard'], { cwd: root });
  if (res.status !== 0) throw new Error(`git ls-files failed: ${res.stderr.trim()}`);
  return new Set(res.stdout.split('\n').filter(Boolean));
}

/** Put back what the version step moved: tracked paths from HEAD, and only the untracked files it created. */
function restoreTree(root, untrackedBefore) {
  const restore = run('git', ['restore', '--source=HEAD', '--staged', '--worktree', '--', '.'], { cwd: root });
  if (restore.status !== 0) throw new Error(`git restore failed: ${restore.stderr.trim()}`);
  for (const path of untracked(root)) {
    if (!untrackedBefore.has(path)) rmSync(join(root, path), { force: true });
  }
  const left = treeState(root);
  if (left.length > 0) throw new Error(`the tree was not restored: ${left.slice(0, 5).join(', ')}`);
}

/**
 * A guard's problems as refusals (header, check 7). They are of the kind `guard`,
 * never expected, but for one: the version is on npm already (`taken`) and
 * `readLane`, read now, finds another run's snapshot job running. Then that job is
 * the reason, and the kind is `snapshot-running`. A reading that fails leaves the
 * guard's refusal as it is and is reported beside it as unread.
 */
export async function guardRefusals({ report, readLane = null }) {
  const guarded = report.problems.map((text) => ({ kind: 'guard', text }));
  if (!report.taken || !readLane) return { refusals: guarded, unread: [] };
  let lane;
  try {
    lane = await readLane();
  } catch (err) {
    return { refusals: guarded, unread: [`whether another run's snapshot is running: ${err.message}`] };
  }
  const running = lane.refusals.find((r) => r.kind === 'snapshot-running');
  if (!running) return { refusals: guarded, unread: lane.unread };
  return { refusals: [{ kind: running.kind, text: [running.text, ...report.problems].join(' ') }], unread: [] };
}

/**
 * The dry run's early returns -- a reason recorded for every one, as the catch
 * path records it, so the card never says "no reason was recorded by the run".
 * `pre`, `tree`, `hasChangeset`, `name` and `env` are injectable for the self-test;
 * `readLane` is the live job's second reading of check 7, absent on a local run.
 */
export async function dryRun({ root = REPO_ROOT, keep = false, read = readRegistryState, mainRef = MAIN_REF, quietSkip = false, env = process.env, pre: runPreflight = preflight, tree = treeState, hasChangeset = (r) => existsSync(changesetBin(r)), name = nameVersion, readLane = null } = {}) {
  console.log(`snapshot-next dry-run: nothing is published, tagged or pushed; no npm token is read.`);
  const head = run('git', ['rev-parse', 'HEAD'], { cwd: root }).stdout.trim();
  console.log(`tree: ${root} at ${head}`);
  const pre = await runPreflight({ root, read, mainRef, commit: head });
  console.log(`preflight: RC cycle read at the tree and at ${mainRef}; ${pre.members} fixed-group member(s) read on npm; \`next\` on ${pre.next.anchor} is ${pre.next.version ?? 'unset'}${pre.next.judged === pre.next.version ? '' : `, below the stable ${pre.next.judged}, which is judged in its place`}${pre.next.commit ? ` (recorded commit ${pre.next.commit})` : ''}; ${pre.refusals.length} refusal(s), ${pre.unread.length} unread.`);
  for (const r of pre.refusals) console.log(`  REFUSED  [${r.kind}] ${r.text}`);
  for (const u of pre.unread) console.log(`  UNREAD   ${u}`);

  const stop = (reason, exit) => {
    console.error(`::error::${reason}`);
    writeStepOutputs({ reason }, env);
    return exit;
  };
  const dirty = tree(root);
  if (dirty.length > 0) {
    return stop(`snapshot dry run NOT MEASURED -- the working tree is not clean (${dirty.length} path(s): ${dirty.slice(0, 3).map((l) => l.trim()).join(', ')}${dirty.length > 3 ? ', ...' : ''}); the dry run reads everything the version step moves as its output, so it runs on a clean tree only.`, EXIT_PREREQUISITE_NOT_MET);
  }
  if (!hasChangeset(root)) {
    return stop('snapshot dry run NOT MEASURED -- node_modules/.bin/changeset is missing; run `pnpm install --frozen-lockfile` first.', EXIT_PREREQUISITE_NOT_MET);
  }
  const before = untracked(root);
  const packDir = mkdtempSync(join(tmpdir(), 'snapshot-next-pack-'));
  let report;
  try {
    const named = await name({ root, read });
    console.log(`name-version: number ${named.number} of ${named.date} (UTC) is free on every member.`);
    console.log(`version: ${VERSION_COMMAND} (bare; never \`pnpm run version\`)`);
    const v = run(changesetBin(root), ['version', '--snapshot', SNAPSHOT_TAG], { cwd: root });
    if (v.status !== 0) {
      return stop(`snapshot dry run refused -- \`${VERSION_COMMAND}\` failed (exit ${v.status ?? v.error?.code ?? 'none'}): ${(v.stderr || v.stdout || v.error?.message || '').trim().split('\n').slice(-5).join(' / ')}`, EXIT_FINDINGS);
    }
    const recorded = recordCommit({ root, commit: head });
    const moved = treeState(root);
    const kinds = { manifest: 0, changelog: 0, changeset: 0, other: [] };
    for (const line of moved) {
      const path = line.slice(3);
      if (/(^|\/)package\.json$/.test(path)) kinds.manifest += 1;
      else if (/(^|\/)CHANGELOG\.md$/.test(path)) kinds.changelog += 1;
      else if (path.startsWith('.changeset/')) kinds.changeset += 1;
      else kinds.other.push(path);
    }
    console.log(`version step moved ${moved.length} path(s): ${kinds.manifest} package.json, ${kinds.changelog} CHANGELOG.md, ${kinds.changeset} .changeset/ file(s), ${kinds.other.length} other${kinds.other.length ? ` (${kinds.other.slice(0, 5).join(', ')})` : ''} -- none of it is ever committed.`);
    console.log(`record-commit: gitHead ${head} written into ${recorded} manifest(s) (never committed); the guard reads it back from every packed manifest.`);
    report = await guard({ root, packDir, commit: head, read });
  } finally {
    if (!keep) restoreTree(root, before);
    rmSync(packDir, { recursive: true, force: true });
  }
  console.log(`guard: ${report.members} member(s) · version ${report.version ?? 'none'} · tag ${report.tag} · planned ${report.planned} · packed ${report.packed} · ${report.internalRanges} intra-group range(s) in the packed manifests, all checked against the snapshot`);
  console.log('would publish (name · version · dist-tag · intra-group ranges in the packed manifest):');
  for (const p of report.packages) console.log(`  ${p.name} · ${p.version} · ${p.tag} · ${p.internalRanges}`);
  for (const p of report.problems) console.log(`  GUARD    ${p}`);
  console.log(keep ? 'tree: left versioned (--keep)' : 'tree: restored to HEAD');
  const guarded = await guardRefusals({ report, readLane });
  const refusals = [...pre.refusals, ...guarded.refusals];
  const unread = [...pre.unread, ...guarded.unread];
  const verdict = proposalVerdict({ refusals, unread, quietSkip });
  console.log(
    verdict.verdict === 'pass'
      ? `VERDICT: a snapshot of ${head.slice(0, 10)} would publish ${report.packed} package(s) at ${report.version} under \`${SNAPSHOT_TAG}\` alone.`
      : `VERDICT: ${verdict.verdict === 'skipped' ? 'QUIET SKIP' : 'REFUSED'} -- ${pre.refusals.length} preflight refusal(s), ${unread.length} unread, ${report.problems.length} guard problem(s). The lane would publish nothing.`,
  );
  return concludeProposal('dry run', { verdict, refusals, unread });
}

// ---------------------------------------------------------------------------
// release.yml, read as text: the lane's wiring
// ---------------------------------------------------------------------------

/** Each job's lines under `jobs:`, keyed by id. */
export function jobBlocks(yamlText) {
  const lines = String(yamlText).split('\n');
  const start = lines.findIndex((line) => line === 'jobs:');
  const blocks = new Map();
  if (start === -1) return blocks;
  let current = null;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (m) {
      current = m[1];
      blocks.set(current, []);
      continue;
    }
    if (current) blocks.get(current).push(line);
  }
  return blocks;
}

const codeLines = (block) => (block ?? []).filter((line) => !/^\s*#/.test(line));
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A job's `needs:` list, from its code lines. */
const needsOf = (lines) => (lines.find((line) => /^ {4}needs:/.test(line)) ?? '').replace(/^ {4}needs:\s*/, '').replace(/[[\]]/g, '').split(',').map((s) => s.trim()).filter(Boolean);

// A publishing or tag-writing act the snapshot jobs must never carry.
const FORBIDDEN_IN_SNAPSHOT = Object.freeze([
  [/\bgit\s+push\b/, 'a `git push`'],
  [/\bgh\s+release\b/, 'a `gh release` call'],
  [/\bnpm\s+dist-tag\b/, 'an `npm dist-tag` write'],
  [/\b(npm|pnpm|yarn)\s+publish\b/, 'a direct `npm publish` / `pnpm publish`'],
  [/\bpnpm\s+run\s+(release|version)\b/, '`pnpm run release` / `pnpm run version`'],
  [/release-publish\.sh|release-dist-tags\.mjs|release-github-releases\.mjs/, 'a stable post-publish script'],
  [/release-spec-changes\.sh\s+--(prepare|attach)\b/, 'the stable lane\'s spec-changes `--prepare` / `--attach`'],
  [/docker-publish\.yml/, 'the runtime image'],
]);

/** The snapshot lane's wiring in release.yml and its publish script; empty means it holds. */
export function snapshotWiring(yamlText, publishScriptText) {
  const findings = [];
  const blocks = jobBlocks(yamlText);
  const preflightJob = blocks.get(PREFLIGHT_JOB);
  const snapshotJob = blocks.get(SNAPSHOT_JOB);
  if (!preflightJob) findings.push(`release.yml has no \`${PREFLIGHT_JOB}\` job`);
  if (!snapshotJob) findings.push(`release.yml has no \`${SNAPSHOT_JOB}\` job`);
  if (!preflightJob || !snapshotJob) return findings;
  const pre = codeLines(preflightJob);
  const snap = codeLines(snapshotJob);
  const has = (lines, re) => lines.some((line) => re.test(line));
  // A call of this script's MODE as the lane spells it: from the workflow
  // commit's copy (header, "Where the tooling runs from"), never off the tree.
  const tooling = (mode) => new RegExp(`${escapeRe(LANE_TOOLING_CALL)} ${mode}\\b`);
  const OFF_TREE_CALL = /\bnode scripts\/ci\/snapshot-next\.mjs\b/;

  // The approval screen.
  const nameLine = snap.find((line) => /^ {4}name:/.test(line)) ?? '';
  const name = nameLine.replace(/^ {4}name:\s*/, '').replace(/^['"]|['"]$/g, '');
  const rendered = name.replace(/\$\{\{[^}]*\}\}/g, '0123456789ab');
  if (!/^Snapshot next of main /.test(name) || !/needs\.snapshot-next-preflight\.outputs\.commit/.test(name)) {
    findings.push(`\`${SNAPSHOT_JOB}\`'s name must say it is a \`next\` snapshot and name the main commit from the preflight (got ${JSON.stringify(name)})`);
  }
  if (PUBLISH_JOB_NAME.test(rendered)) findings.push(`\`${SNAPSHOT_JOB}\`'s name matches the stable prompt shape PUBLISH_JOB_NAME, so it would be read as a stable prompt`);
  if (snap.filter((line) => /^ {4}environment:/.test(line)).join('\n') !== `    ${ENVIRONMENT_LINE}`) findings.push(`\`${SNAPSHOT_JOB}\` is not held at \`environment: release\` outside the automatic mode: its environment must be spelled \`${ENVIRONMENT_LINE}\``);
  if (nameLine !== `    ${SNAPSHOT_NAME_LINE}`) findings.push(`\`${SNAPSHOT_JOB}\`'s name must say whether it waits for an approval, spelled \`${SNAPSHOT_NAME_LINE}\``);
  // The guard step, from its name to the next step: the condition, then `exit 1`.
  const guardStepAt = snap.findIndex((line) => /^ {6}- name: Guard the approved snapshot\b/.test(line));
  const guardStepEnd = snap.findIndex((line, i) => i > guardStepAt && /^ {6}- /.test(line));
  const guardStep = guardStepAt === -1 ? [] : snap.slice(guardStepAt, guardStepEnd === -1 ? undefined : guardStepEnd).map((line) => line.trim());
  const conditionAt = guardStep.indexOf(AUTOMATIC_GUARD[0]);
  const spelled = guardStep.slice(conditionAt, conditionAt + AUTOMATIC_GUARD.length).map((line) => (/^echo "::error::/.test(line) ? '<error>' : line));
  if (conditionAt === -1 || spelled.join('\n') !== AUTOMATIC_GUARD.join('\n') || AUTOMATIC_GUARD_ENV.some((line) => !guardStep.includes(line)) || guardStepEnd > snap.findIndex((line) => /setup-workspace\b/.test(line))) findings.push(`\`${SNAPSHOT_JOB}\`'s guard step must refuse an automatic run that is not the first attempt of the schedule with the switch on, before anything is built, spelled as AUTOMATIC_GUARD over ${AUTOMATIC_GUARD_ENV.join(', ')}`);
  if (!guardStep.includes('id: guard') || !has(snap, /^ {6}refusal: \$\{\{ steps\.guard\.outputs\.refusal \}\}$/)) findings.push(`\`${SNAPSHOT_JOB}\` does not hand on the guard step's \`refusal\`: the card would be rewritten by a run that was withheld`);
  const modeCalls = pre.map((line, i) => (line.includes(PUBLISH_MODE_CALL) ? i : -1)).filter((i) => i !== -1);
  if (modeCalls.length !== 1 || modeCalls[0] < pre.findIndex((line) => tooling('dry-run').test(line))) findings.push(`\`${PREFLIGHT_JOB}\` must run \`${PUBLISH_MODE_CALL}\` exactly once, after the dry run`);
  if (!has(pre, /^ {6}publish-mode: \$\{\{ steps\.publish-mode\.outputs\.publish-mode \}\}$/)) findings.push(`\`${PREFLIGHT_JOB}\` does not hand on the \`publish-mode\` output as its step named it`);
  if (!has(pre, new RegExp(`^ {10}AUTOPUBLISH_SWITCH: \\$\\{\\{ vars\\.${AUTOPUBLISH_VARIABLE} \\}\\}$`))) findings.push(`\`${PREFLIGHT_JOB}\` does not read the switch from the repository variable \`${AUTOPUBLISH_VARIABLE}\``);
  if (has(pre, /^ {4}environment:/)) findings.push(`\`${PREFLIGHT_JOB}\` carries an environment: its refusals must land before any deployment is queued`);

  // Publishing without a token (header): judged on the parsed job, as GitHub reads it.
  let job = null;
  try {
    job = YAML.parse(String(yamlText)).jobs[SNAPSHOT_JOB];
  } catch {
    findings.push('release.yml does not parse, so the steps of the snapshot job are not known');
  }
  const steps = job?.steps ?? [];
  const runOf = (step) => String(step?.run ?? '');
  const publishStep = steps.find((step) => runOf(step).includes(PUBLISH_SCRIPT_CALL));
  if (JSON.stringify(Object.entries(job?.permissions ?? {}).sort()) !== JSON.stringify([['contents', 'read'], ['id-token', 'write']])) findings.push(`\`${SNAPSHOT_JOB}\` must hold \`contents: read\` and \`id-token: write\`, and nothing else: without the second it cannot publish`);
  const secretsRead = stringsOf(job).filter((text) => /\$\{\{[\s\S]*\bsecrets\b/i.test(text));
  if (secretsRead.length) findings.push(`\`${SNAPSHOT_JOB}\` must read no secret (it reads ${secretsRead.join(', ')}): it publishes with the job's identity, and npm would fall back to a token without a word`);
  const trustedAt = steps.findIndex((step) => runOf(step).trim() === TRUSTED_CALL);
  const versionStepAt = steps.findIndex((step) => /\bchangeset version --snapshot next\b/.test(runOf(step)));
  const installAt = steps.findIndex((step) => /setup-workspace\b/.test(step.uses ?? ''));
  const trustedStep = steps[trustedAt];
  if (steps.filter((step) => runOf(step).includes('trusted-publishing')).length !== 1 || trustedAt === -1 || trustedStep.if !== undefined || trustedStep.env?.PUBLISH_ENVIRONMENT !== ENVIRONMENT_EXPRESSION || !(installAt < trustedAt && trustedAt < versionStepAt)) findings.push(`\`${SNAPSHOT_JOB}\` must run \`${TRUSTED_CALL}\` once, in both modes, over the job's own environment, after the install and before the version step: npm is asked for every package before anything is published`);
  if (runOf(publishStep).trim() !== PUBLISH_SCRIPT_CALL) findings.push(`\`${SNAPSHOT_JOB}\`'s publish step must run \`${PUBLISH_SCRIPT_CALL}\` and nothing else: it keeps the job's identity and writes no token`);

  // Needs, the status function, the group, the permissions.
  const needs = needsOf(snap);
  if (needs.join() !== PREFLIGHT_JOB) findings.push(`\`${SNAPSHOT_JOB}\` must need \`${PREFLIGHT_JOB}\` alone (needs: ${needs.join(', ') || 'none'})`);
  const ifAt = snap.findIndex((line) => /^ {4}if:/.test(line));
  const ifText = ifAt === -1 ? '' : snap.slice(ifAt + 1).filter((l) => /^ {6}/.test(l)).join(' ').trim() || snap[ifAt].replace(/^ {4}if:\s*/, '');
  if (!ifText.startsWith('success() &&')) findings.push(`\`${SNAPSHOT_JOB}\`'s \`if:\` does not open with \`success() &&\`, so a refused preflight would not stop it`);
  for (const [job, lines] of [[PREFLIGHT_JOB, pre], [SNAPSHOT_JOB, snap]]) {
    if (has(lines, /\binputs\.force\b/)) findings.push(`\`${job}\` reads \`inputs.force\`: the snapshot lane never reads the repair lane's input`);
    if (has(lines, /^\s*continue-on-error:\s*true\b/)) findings.push(`\`${job}\` sets continue-on-error, so a refusal there cannot conclude failure`);
  }
  const group = (snap.find((line) => /^ {6}group:/.test(line)) ?? '').replace(/^ {6}group:\s*/, '');
  if (!group || /^release-publish-/.test(group)) findings.push(`\`${SNAPSHOT_JOB}\` needs a concurrency group of its own, never the stable \`release-publish-\` group (got ${JSON.stringify(group)})`);
  if (!has(snap, /^ {6}contents:\s*read\s*$/) || has(snap, /^ {6}contents:\s*write\b/)) findings.push(`\`${SNAPSHOT_JOB}\` must hold \`contents: read\` and nothing more for contents: it pushes no tag and cuts no Release`);

  // The publish: one call of the publish script from the job, and in that
  // script exactly one publish line, spelled as the ruling spells it.
  const script = String(publishScriptText ?? '').split('\n').filter((line) => !/^\s*#/.test(line));
  if (has(snap, /\bchangeset\s+publish\b/)) findings.push(`\`${SNAPSHOT_JOB}\` runs \`changeset publish\` itself; the publish lives in \`${PUBLISH_SCRIPT_CALL}\` alone`);
  const calls = snap.filter((line) => line.includes(PUBLISH_SCRIPT_CALL));
  if (calls.length !== 1) findings.push(`\`${SNAPSHOT_JOB}\` must call \`${PUBLISH_SCRIPT_CALL}\` exactly once (found ${calls.length})`);
  const publishLines = script.filter((line) => /\bchangeset\s+publish\b/.test(line));
  if (publishLines.length !== 1 || publishLines[0].trim() !== PUBLISH_LINE) {
    findings.push(`the publish script must run exactly one publish, \`${PUBLISH_LINE}\` (found ${publishLines.length}: ${publishLines.map((l) => l.trim()).join(' | ') || 'none'})`);
  }
  // npm's answer record, in release-publish.sh's order: the scan, then the
  // record started and handed to npm, then the publish, then the answers, then
  // the publish's own exit.
  const lineAt = (re) => script.findIndex((line) => re.test(line));
  const scanAt = lineAt(/node ui\/scripts\/check-published-dist-tooling\.mjs --no-build\b/);
  const recordAt = lineAt(/^NPM_RECORD_DIR="\$\(node scripts\/release-verify-npm\.mjs --start-npm-record\)"$/);
  const logsDirAt = lineAt(/^export npm_config_logs_dir="\$NPM_RECORD_DIR"$/);
  const logsMaxAt = lineAt(/^export npm_config_logs_max=100000$/);
  const scriptPublishAt = lineAt(/\bchangeset\s+publish\b/);
  const answersAt = lineAt(/^node scripts\/release-verify-npm\.mjs --npm-answers\b/);
  const exitAt = lineAt(/^exit "\$publish_status"$/);
  if (scanAt === -1 || scriptPublishAt === -1 || scanAt > scriptPublishAt) findings.push('the publish script must run `check-published-dist-tooling.mjs --no-build` before the publish');
  if ([recordAt, logsDirAt, logsMaxAt].some((i) => i === -1)) {
    findings.push('the publish script must start npm\'s answer record as release-publish.sh does: `release-verify-npm.mjs --start-npm-record`, then export `npm_config_logs_dir` and `npm_config_logs_max`');
  } else if (!(scanAt < recordAt && recordAt < logsDirAt && logsDirAt < scriptPublishAt && logsMaxAt < scriptPublishAt)) {
    findings.push('the publish script must start npm\'s answer record after the dist-tooling scan (its npm runs stay out of the record) and before the publish');
  }
  if (answersAt === -1 || answersAt < scriptPublishAt || exitAt === -1 || exitAt < answersAt) findings.push('the publish script must print `release-verify-npm.mjs --npm-answers` after the publish, whatever its exit, then exit with the publish\'s status');
  for (const [re, what] of FORBIDDEN_IN_SNAPSHOT) {
    if (script.some((line) => re.test(line))) findings.push(`the publish script carries ${what}: the snapshot lane pushes no tag, cuts no Release, moves no dist-tag and builds no image`);
  }
  const at = (lines, re) => lines.findIndex((line) => re.test(line));
  const guardAt = at(snap, tooling('guard'));
  const publishAt = at(snap, /bash scripts\/release-snapshot-publish\.sh\b/);
  const versionAt = at(snap, /\bchangeset version --snapshot next\s*$/);
  if (versionAt === -1) findings.push(`\`${SNAPSHOT_JOB}\` never runs the bare \`${VERSION_COMMAND}\``);
  if (guardAt === -1 || publishAt === -1 || guardAt > publishAt || versionAt > guardAt) findings.push(`\`${SNAPSHOT_JOB}\` must run the version step, then \`snapshot-next.mjs guard\`, then the publish`);
  for (const [job, lines] of [[PREFLIGHT_JOB, pre], [SNAPSHOT_JOB, snap]]) {
    const runs = lines.filter((line) => tooling('(preflight|dry-run)').test(line));
    const unmain = runs.filter((line) => !line.includes(` --main-ref ${MAIN_REF}`));
    if (unmain.length) findings.push(`\`${job}\` reads the RC cycle without \`--main-ref ${MAIN_REF}\` (${unmain.map((l) => l.trim()).join(' | ')}): a cycle entered on main after the selected commit would not be seen`);
  }
  if (at(snap, tooling('preflight')) === -1 || at(snap, tooling('preflight')) > versionAt) findings.push(`\`${SNAPSHOT_JOB}\` must re-run \`snapshot-next.mjs preflight\` after the approval, before the version step`);
  if (at(snap, tooling('verify')) < publishAt) findings.push(`\`${SNAPSHOT_JOB}\` must run \`snapshot-next.mjs verify\` after the publish`);
  if (at(pre, /scheduled-full-run\.mjs --snapshot-commit\b/) === -1) findings.push(`\`${PREFLIGHT_JOB}\` never selects the commit with \`scheduled-full-run.mjs --snapshot-commit\``);
  if (at(pre, /scheduled-full-run\.mjs --release-gate\b.*--require-distance-zero\b/) === -1) findings.push(`\`${PREFLIGHT_JOB}\` never runs \`scheduled-full-run.mjs --release-gate\` with \`--require-distance-zero\``);
  if (at(pre, tooling('preflight')) === -1) findings.push(`\`${PREFLIGHT_JOB}\` never runs \`snapshot-next.mjs preflight\``);
  if (at(pre, tooling('dry-run')) === -1) findings.push(`\`${PREFLIGHT_JOB}\` never runs the dry run`);

  // Where the tooling runs from (header): both jobs take `scripts/` off the
  // workflow's commit before the tree moves, link the tree's node_modules
  // beside it, name the tree in the job env, and call this script from the
  // copy alone -- the selected commit's copy need not know today's modes.
  const detachAt = at(pre, /\bgit checkout --quiet --detach\b/);
  if (detachAt === -1) findings.push(`\`${PREFLIGHT_JOB}\`'s select step never moves the tree to the selected commit (\`git checkout --quiet --detach\`)`);
  for (const [job, lines, firstUse] of [[PREFLIGHT_JOB, pre, detachAt], [SNAPSHOT_JOB, snap, at(snap, /\buses: \.\/\.github\/actions\/setup-workspace\b/)]]) {
    const takes = lines.filter((line) => line.includes(LANE_TOOLING_TAKE));
    const takeAt = at(lines, new RegExp(escapeRe(LANE_TOOLING_TAKE)));
    if (takes.length !== 1) findings.push(`\`${job}\` must take the lane's tooling off the workflow's commit exactly once, \`${LANE_TOOLING_TAKE}\` (found ${takes.length}): the selected commit's own scripts/ci/snapshot-next.mjs need not know today's modes, and an older copy would be a red run and a false card`);
    else if (firstUse !== -1 && takeAt > firstUse) findings.push(`\`${job}\` takes the lane's tooling after ${job === PREFLIGHT_JOB ? 'the detach to the selected commit' : 'the workspace install'}: \`GITHUB_SHA\`'s scripts must be taken before the tree is anything but the workflow's commit`);
    if (!has(lines, new RegExp(escapeRe(LANE_TOOLING_LINK)))) findings.push(`\`${job}\` never links the tree's node_modules beside the lane's tooling (\`${LANE_TOOLING_LINK}\`): snapshot-next.mjs imports \`semver\` and would not load from the copy`);
    if (!has(lines, new RegExp(`^ {6}${escapeRe(ROOT_ENV_LINE)}\\s*$`))) findings.push(`\`${job}\` does not name the tree in its job env (\`${ROOT_ENV_LINE}\`): the lane's tooling, run from the runner's temp dir, would read and version the copy's own directory instead of the checkout`);
    const offTree = lines.filter((line) => OFF_TREE_CALL.test(line));
    if (offTree.length) findings.push(`\`${job}\` runs snapshot-next.mjs off the selected commit's tree (${offTree.map((l) => l.trim()).join(' | ')}): every call is \`${LANE_TOOLING_CALL} <mode>\`, the workflow commit's copy`);
    const uses = lines.filter((line) => line.includes(LANE_TOOLING_CALL));
    if (takeAt !== -1 && uses.some((line) => lines.indexOf(line) < takeAt)) findings.push(`\`${job}\` calls the lane's tooling before taking it`);
  }
  for (const [job, lines] of [[PREFLIGHT_JOB, pre], [SNAPSHOT_JOB, snap]]) {
    for (const [re, what] of FORBIDDEN_IN_SNAPSHOT) {
      if (has(lines, re)) findings.push(`\`${job}\` carries ${what}: the snapshot lane pushes no tag, cuts no Release, moves no dist-tag and builds no image`);
    }
  }

  // The clocks (header: "The two starts, and the two clocks"). Two crons on one
  // `schedule:`, each named by the jobs it starts and by no other.
  const crons = declaredCrons(yamlText);
  const bookkeeping = blocks.get(BOOKKEEPING_JOB);
  const cardJob = blocks.get(CARD_JOB);
  if (crons.length !== 2) findings.push(`release.yml must declare exactly two crons under \`schedule:\` -- the 6-hourly bookkeeping refresh and the daily snapshot proposal (found ${JSON.stringify(crons)})`);
  if (!bookkeeping) findings.push(`release.yml has no \`${BOOKKEEPING_JOB}\` job, so the bookkeeping cron has no reader`);
  const clocks = {
    [PREFLIGHT_JOB]: guardClock(preflightJob),
    [SNAPSHOT_JOB]: guardClock(snapshotJob),
    ...(bookkeeping ? { [BOOKKEEPING_JOB]: guardClock(bookkeeping) } : {}),
    ...(cardJob ? { [CARD_JOB]: guardClock(cardJob) } : {}),
  };
  for (const [job, clock] of Object.entries(clocks)) {
    if (clock.unequal.length) findings.push(`\`${job}\`'s \`if:\` compares github.event.schedule with \`!=\` (${clock.unequal.join(', ')}): a third cron would start it by default. Name the cron it runs on.`);
    if (clock.equal.length !== 1) findings.push(`\`${job}\`'s \`if:\` must name exactly one cron it runs on (found ${clock.equal.length}: ${clock.equal.join(', ') || 'none'})`);
    for (const cron of clock.equal) {
      if (!crons.includes(cron)) findings.push(`\`${job}\`'s \`if:\` names cron '${cron}', which \`schedule:\` does not declare: a job whose if: names a cron the schedule never fires never runs`);
    }
    if (clock.equal.length && !/github\.event_name == 'schedule'/.test(clock.text)) findings.push(`\`${job}\`'s \`if:\` reads github.event.schedule without saying it is on the \`schedule\` event`);
  }
  const snapshotCron = clocks[PREFLIGHT_JOB].equal.length === 1 ? clocks[PREFLIGHT_JOB].equal[0] : null;
  if (snapshotCron !== null) {
    if (clocks[SNAPSHOT_JOB].equal[0] !== snapshotCron) findings.push(`\`${SNAPSHOT_JOB}\` names cron '${clocks[SNAPSHOT_JOB].equal[0] ?? ''}' while \`${PREFLIGHT_JOB}\` names '${snapshotCron}': one clock spelled two ways`);
    if (clocks[BOOKKEEPING_JOB]?.equal[0] === snapshotCron) findings.push(`\`${BOOKKEEPING_JOB}\` runs on the snapshot cron '${snapshotCron}': the bookkeeping refresh keeps its own clock, and the daily proposal starts no other job`);
    if (cardJob && clocks[CARD_JOB].equal[0] !== snapshotCron) findings.push(`\`${CARD_JOB}\` names cron '${clocks[CARD_JOB].equal[0] ?? ''}' while \`${PREFLIGHT_JOB}\` names '${snapshotCron}': the card runs on the snapshot cron and the snapshot dispatch alone`);
    if (!DAILY_CRON.test(snapshotCron)) findings.push(`the snapshot cron '${snapshotCron}' is not one daily tick (\`M H * * *\`): the ruling binds once a day`);
  }
  const named = new Set(Object.values(clocks).flatMap((clock) => clock.equal));
  for (const cron of crons) {
    if (!named.has(cron)) findings.push(`cron '${cron}' is declared under \`schedule:\` but no scheduled job's \`if:\` names it: a run that does nothing`);
  }
  for (const job of [PREFLIGHT_JOB, SNAPSHOT_JOB, ...(cardJob ? [CARD_JOB] : [])]) {
    if (!/inputs\.snapshot_next/.test(clocks[job].text)) findings.push(`\`${job}\`'s \`if:\` lost its dispatch arm (\`inputs.snapshot_next\`): the daily cron proposes, and a dispatch is the same proposal by hand`);
  }

  // The daily supersede (header; ruling line 3).
  const supersedeJob = blocks.get(SUPERSEDE_JOB);
  if (!supersedeJob) {
    findings.push(`release.yml has no \`${SUPERSEDE_JOB}\` job: yesterday's unapproved scheduled prompt would hold the group, and today's would pend behind it unseen`);
  } else {
    const sup = codeLines(supersedeJob);
    const clock = guardClock(supersedeJob);
    if (!clock.text.startsWith('success() &&')) findings.push(`\`${SUPERSEDE_JOB}\`'s \`if:\` does not open with \`success() &&\`: a refused preflight must leave yesterday's prompt standing`);
    if (!/github\.event_name == 'schedule'/.test(clock.text) || clock.equal.length !== 1 || (snapshotCron !== null && clock.equal[0] !== snapshotCron)) findings.push(`\`${SUPERSEDE_JOB}\` must run on the snapshot cron alone (if: ${clock.text || 'none'})`);
    if (/\binputs\./.test(clock.text)) findings.push(`\`${SUPERSEDE_JOB}\` reads a dispatch input: a dispatch is a human's own act and supersedes nothing`);
    const supNeeds = needsOf(sup);
    if (supNeeds.join() !== PREFLIGHT_JOB) findings.push(`\`${SUPERSEDE_JOB}\` must need \`${PREFLIGHT_JOB}\` alone (needs: ${supNeeds.join(', ') || 'none'}): it supersedes only once today's proposal has passed`);
    if (has(sup, /^ {4}environment:/)) findings.push(`\`${SUPERSEDE_JOB}\` carries an environment: a cancel is never held for an approval`);
    if (!has(sup, /^ {6}actions:\s*write\s*$/)) findings.push(`\`${SUPERSEDE_JOB}\` must hold \`actions: write\`: the cancel is POST .../runs/{id}/cancel`);
    if (!has(sup, /^ {6}contents:\s*read\s*$/) || has(sup, /^ {6}contents:\s*write\b/)) findings.push(`\`${SUPERSEDE_JOB}\` must hold \`contents: read\` and nothing more for contents`);
    const supCalls = sup.filter((line) => line.includes(SUPERSEDE_CALL));
    if (supCalls.length !== 1) findings.push(`\`${SUPERSEDE_JOB}\` must run \`${SUPERSEDE_CALL}\` exactly once (found ${supCalls.length})`);
    if (has(sup, /\binputs\.force\b/)) findings.push(`\`${SUPERSEDE_JOB}\` reads \`inputs.force\`: the snapshot lane never reads the repair lane's input`);
    if (has(sup, /^\s*continue-on-error:\s*true\b/)) findings.push(`\`${SUPERSEDE_JOB}\` sets continue-on-error, so a cancel that did not land cannot conclude failure`);
    for (const [re, what] of FORBIDDEN_IN_SNAPSHOT) {
      if (has(sup, re)) findings.push(`\`${SUPERSEDE_JOB}\` carries ${what}: it cancels one kind of waiting run and writes nothing else`);
    }
  }

  // The quiet skip (header: "The quiet skip, the loud refusal, and the card").
  // The preflight job records its verdict, every job behind it reads it.
  for (const key of ['refusal', 'reason']) {
    const line = pre.find((l) => new RegExp(`^ {6}${key}:`).test(l));
    if (!line) {
      findings.push(`\`${PREFLIGHT_JOB}\` has no \`${key}\` output: the snapshot job, the supersede and the card cannot tell a quiet skip from a pass or a failure`);
    } else if (['commit', 'stable-lane', 'preflight', 'dry-run', ...(key === 'reason' ? ['publish-mode'] : [])].some((step) => !line.includes(`steps.${step}.outputs.${key}`))) {
      findings.push(`\`${PREFLIGHT_JOB}\`'s \`${key}\` output must read every refusing step (commit, stable-lane, preflight, dry-run): ${line.trim()}`);
    }
  }
  const stableCalls = pre.filter((line) => line.includes(STABLE_LANE_CALL));
  if (stableCalls.length !== 1) findings.push(`\`${PREFLIGHT_JOB}\` must run \`${STABLE_LANE_CALL}\` exactly once, before any deployment is queued (found ${stableCalls.length})`);
  if (has(snap, /snapshot-next\.mjs"? stable-lane\b/)) findings.push(`\`${SNAPSHOT_JOB}\` runs \`stable-lane\` after the approval: the stable lane is a pre-queue question, and the approval is the maintainer's answer`);
  for (const line of pre.filter((l) => tooling('dry-run').test(l))) {
    if (!/ --workflow release\.yml\b/.test(line)) findings.push(`\`${PREFLIGHT_JOB}\`'s dry run does not name \`--workflow release.yml\`: a snapshot approved while it runs would be refused as an unexpected one, and the card would file`);
  }
  for (const line of pre.filter((l) => tooling('(preflight|dry-run|stable-lane)').test(l))) {
    if (!line.includes(QUIET_SKIP_EXPRESSION)) findings.push(`\`${PREFLIGHT_JOB}\`'s call \`${line.trim()}\` lacks the schedule-only quiet-skip expression \`${QUIET_SKIP_EXPRESSION}\`: the schedule skips quietly and a dispatch refuses loudly, by ONE spelling`);
  }
  if (pre.some((line) => line.includes(QUIET_SKIP_FLAG) && !line.includes(QUIET_SKIP_EXPRESSION))) findings.push(`\`${PREFLIGHT_JOB}\` spells \`${QUIET_SKIP_FLAG}\` outside the schedule-only expression: a dispatch would skip quietly`);
  if (has(snap, /quiet-skip/)) findings.push(`\`${SNAPSHOT_JOB}\` carries \`${QUIET_SKIP_FLAG}\`: after the approval every refusal is loud`);
  // The select step's own refusal, `no-green-commit`, classified in the shell
  // and so outside `proposalVerdict`: each BRANCH records `refusal=` on its own
  // -- the schedule branch (exit 0, the quiet skip) and the dispatch branch
  // (exit 1, the loud refusal) -- since a failed preflight with NO `refusal` is
  // the card's first case, and an expected refusal must never file it.
  const RECORDS_NO_GREEN = /echo "refusal=no-green-commit" >> "\$GITHUB_OUTPUT"/;
  const classifyAt = at(pre, /jq -e '\.ok == false and \.commit == null'/);
  const branchAt = classifyAt === -1 ? -1 : pre.findIndex((line, i) => i > classifyAt && /^\s*if \[ "\$\{EVENT_NAME\}" = 'schedule' \]; then\s*$/.test(line));
  const fiAt = branchAt === -1 ? -1 : pre.findIndex((line, i) => i > branchAt && /^\s*fi\s*$/.test(line));
  const loudExitAt = fiAt === -1 ? -1 : pre.findIndex((line, i) => i > fiAt && /^\s*exit 1\s*$/.test(line));
  if (classifyAt === -1 || branchAt === -1 || fiAt === -1 || loudExitAt === -1) {
    findings.push(`\`${PREFLIGHT_JOB}\`'s select step does not classify \`--snapshot-commit\`'s no-green-commit record by event (\`jq -e '.ok == false and .commit == null'\`, then \`if [ "\${EVENT_NAME}" = 'schedule' ]; then ... fi\` and the dispatch branch's \`exit 1\`)`);
  } else {
    if (!pre.slice(branchAt + 1, fiAt).some((line) => RECORDS_NO_GREEN.test(line))) findings.push(`\`${PREFLIGHT_JOB}\`'s select step does not record \`refusal=no-green-commit\` on the SCHEDULE branch: a main with no fully green commit would be a red run, not the ruled quiet skip (the red battery has its own scheduled-full-run card)`);
    if (!pre.slice(fiAt + 1, loudExitAt).some((line) => RECORDS_NO_GREEN.test(line))) findings.push(`\`${PREFLIGHT_JOB}\`'s select step does not record \`refusal=no-green-commit\` on the DISPATCH branch: the loud refusal would read as UNEXPECTED (a failed preflight with an empty \`refusal\`), and the card would file for an expected refusal`);
  }
  // The same-commit check: `--commit` on both preflights, the commit recorded
  // between the version step and the guard, and the guard reading it back.
  for (const [job, lines] of [[PREFLIGHT_JOB, pre], [SNAPSHOT_JOB, snap]]) {
    for (const call of lines.filter((line) => tooling('preflight').test(line))) {
      if (!/ --commit /.test(call)) findings.push(`\`${job}\` runs the preflight without \`--commit\` (\`${call.trim()}\`): the same-commit check would not be read`);
    }
  }
  const nameCalls = snap.filter((line) => line.includes(NAME_VERSION_CALL));
  const nameAt = at(snap, new RegExp(escapeRe(NAME_VERSION_CALL)));
  if (nameCalls.length !== 1 || nameAt > versionAt || nameAt < at(snap, tooling('preflight'))) findings.push(`\`${SNAPSHOT_JOB}\` must run \`${NAME_VERSION_CALL}\` exactly once, after its preflight and before the version step (found ${nameCalls.length}): without it the version step writes \`0.0.0-next-<datetime>\``);
  const recordCommitAt = at(snap, new RegExp(escapeRe(RECORD_COMMIT_CALL)));
  if (recordCommitAt === -1) findings.push(`\`${SNAPSHOT_JOB}\` never runs \`${RECORD_COMMIT_CALL}\`: the snapshot would record no commit, and tomorrow's same-commit check could not read it back`);
  else if (!(versionAt < recordCommitAt && recordCommitAt < guardAt)) findings.push(`\`${SNAPSHOT_JOB}\` must run \`record-commit\` after the version step and before the guard`);
  if (guardAt !== -1 && !/ --commit /.test(snap[guardAt])) findings.push(`\`${SNAPSHOT_JOB}\`'s guard does not read the recorded commit back (\`--commit\`)`);
  // Nothing queued and nothing cancelled on a quiet skip.
  const readsRefusal = (text) => /needs\.snapshot-next-preflight\.outputs\.refusal == ''/.test(text);
  if (!readsRefusal(ifText)) findings.push(`\`${SNAPSHOT_JOB}\`'s \`if:\` does not require \`needs.${PREFLIGHT_JOB}.outputs.refusal == ''\`: a quiet skip is a GREEN preflight, and it would queue a prompt`);
  if (supersedeJob && !readsRefusal(guardClock(supersedeJob).text)) findings.push(`\`${SUPERSEDE_JOB}\`'s \`if:\` does not require \`needs.${PREFLIGHT_JOB}.outputs.refusal == ''\`: a quiet skip would cancel yesterday's prompt with nothing to replace it`);

  // The card (header; ruled item 4): one job, three cases, the full-run card's filer.
  if (!cardJob) {
    findings.push(`release.yml has no \`${CARD_JOB}\` job: an unexpected refusal, or a publish that fails after the approval, would reach nobody (GitHub mails a scheduled run's failure to the cron's author alone)`);
  } else {
    const card = codeLines(cardJob);
    const clock = clocks[CARD_JOB];
    if (!/^(always\(\)|!cancelled\(\)) &&/.test(clock.text)) findings.push(`\`${CARD_JOB}\`'s \`if:\` must open with \`always() &&\` (or \`!cancelled() &&\`): it files on a FAILED preflight or snapshot job, which \`success()\` never reaches`);
    if (!/needs\.snapshot-next-preflight\.result == 'failure'/.test(clock.text) || !readsRefusal(clock.text) || !/needs\.snapshot-next\.result == 'failure' && needs\.snapshot-next\.outputs\.refusal == ''/.test(clock.text) || !/needs\.snapshot-next\.result == 'cancelled' && needs\.snapshot-next\.outputs\.version != ''/.test(clock.text)) {
      findings.push(`\`${CARD_JOB}\`'s \`if:\` must name its three cases -- a failed preflight whose \`refusal\` output is empty (unexpected), or a failed snapshot job whose \`refusal\` output is empty (a publish failure), or one cancelled after its \`version\` output was set -- and no other (if: ${clock.text || 'none'})`);
    }
    const cardNeeds = needsOf(card);
    if ([...cardNeeds].sort().join() !== [PREFLIGHT_JOB, SNAPSHOT_JOB].sort().join()) findings.push(`\`${CARD_JOB}\` must need \`${PREFLIGHT_JOB}\` and \`${SNAPSHOT_JOB}\`, nothing else (needs: ${cardNeeds.join(', ') || 'none'})`);
    if (has(card, /^ {4}environment:/)) findings.push(`\`${CARD_JOB}\` carries an environment: a card is never held for an approval`);
    if (!has(card, /^ {6}issues:\s*write\s*$/)) findings.push(`\`${CARD_JOB}\` must hold \`issues: write\`: it files and refreshes the card`);
    if (!has(card, /^ {6}contents:\s*read\s*$/) || has(card, /^ {6}contents:\s*write\b/)) findings.push(`\`${CARD_JOB}\` must hold \`contents: read\` and nothing more for contents`);
    if (has(card, /^ {6}actions:\s*write\b/)) findings.push(`\`${CARD_JOB}\` holds \`actions: write\`: a card filer cancels nothing`);
    if (!has(card, new RegExp(escapeRe(CARD_STEP_MODULE))) || !has(card, new RegExp(`\\b${CARD_STEP}\\b`))) findings.push(`\`${CARD_JOB}\` must file through \`${CARD_STEP}\` of \`${CARD_STEP_MODULE}\` -- the full-run card's own filer and de-dup, never a second filer`);
    for (const key of ['SNAPSHOT_CARD_PREFLIGHT_RESULT', 'SNAPSHOT_CARD_PREFLIGHT_REFUSAL', 'SNAPSHOT_CARD_SNAPSHOT_RESULT', 'SNAPSHOT_CARD_SNAPSHOT_REFUSAL', 'SNAPSHOT_CARD_REASON', 'SNAPSHOT_CARD_COMMIT', 'SNAPSHOT_CARD_VERSION']) {
      if (!has(card, new RegExp(`^ {10}${key}:`))) findings.push(`\`${CARD_JOB}\` hands the filer no \`${key}\`: the card could not judge its case, or could not give the reason, the run and the candidate commit`);
    }
    if (has(card, /^\s*continue-on-error:\s*true\b/)) findings.push(`\`${CARD_JOB}\` sets continue-on-error, so a card that did not file cannot conclude failure`);
    for (const [re, what] of FORBIDDEN_IN_SNAPSHOT) {
      if (has(card, re)) findings.push(`\`${CARD_JOB}\` carries ${what}: it files one card and writes nothing else`);
    }
  }
  return findings;
}

/** Every workflow of the repository, by file name. */
function readWorkflows(dir = WORKFLOWS_DIR) {
  return new Map(readdirSync(dir).filter((name) => /\.ya?ml$/.test(name)).map((name) => [name, readFileSync(join(dir, name), 'utf8')]));
}

/** A command that publishes to npm, in a workflow's `run:` text. */
const PUBLISHING_COMMAND = /\brelease-(snapshot-)?publish\.sh\b|(\bchangeset|@changesets\/cli(@[^\s"']+)?)["']?\s+publish\b|\b(npm|pnpm|yarn|bun)(\s+(run|exec|--?[\w-]+(=\S+|\s+[^\s-]\S*)?))*\s+(publish|release)(?=\s|$|['\";)&|])/m;
/** Every string under a parsed node, keys left out. */
const stringsOf = (node) => (typeof node === 'string' ? [node] : node && typeof node === 'object' ? Object.values(node).flatMap(stringsOf) : []);
/** A `run:` text without its whole-line shell comments and the lines that only print. */
const commandsOf = (run) => String(run).split('\n').filter((line) => !/^\s*(#|echo\b[^;&|]*$)/.test(line)).join('\n');

/**
 * What stops the stable `publish` job from publishing with its identity alone,
 * judged on the parsed job (header, "Publishing without a token").
 */
function stablePublishProblems(job) {
  const findings = [];
  const steps = job.steps ?? [];
  const runOf = (step) => String(step?.run ?? '');
  if (JSON.stringify(Object.entries(job.permissions ?? {}).sort()) !== JSON.stringify([['contents', 'write'], ['id-token', 'write']])) findings.push(`\`${PUBLISH_JOB}\` must hold \`contents: write\` and \`id-token: write\`, and nothing else: without the second npm takes nothing from it`);
  const other = stringsOf(job).filter((s) => /\$\{\{[\s\S]*\bsecrets\b/i.test(s) && !/^\$\{\{\s*secrets\.GITHUB_TOKEN\s*\}\}$/.test(s));
  if (other.length) findings.push(`\`${PUBLISH_JOB}\` must read no secret but \`GITHUB_TOKEN\` (it reads ${other.join(', ')}): it publishes with the job's identity, and npm would fall back to a token without a word`);
  const asks = steps.filter((step) => runOf(step).includes('trusted-publishing'));
  const askAt = steps.findIndex((step) => runOf(step).trim() === STABLE_TRUSTED_CALL && step.if === undefined && !step['continue-on-error']);
  const installAt = steps.findIndex((step) => /setup-workspace\b/.test(step.uses ?? ''));
  const buildAt = steps.findIndex((step) => /\bpnpm run (build|release)\b/.test(runOf(step)));
  if (asks.length !== 1 || askAt === -1 || !(installAt < askAt && askAt < buildAt)) findings.push(`\`${PUBLISH_JOB}\` must run \`${STABLE_TRUSTED_CALL}\` once, with no condition, after the install and before the build: npm is asked for every package before anything is published`);
  return findings;
}

/**
 * The stable gate, over every workflow (header, "The publish mode"): the stable
 * publish at the literal `environment: release`, the unattended environment held
 * by the snapshot job alone, GitHub's identity by those two jobs alone, and an
 * npm token by none. Empty means it holds. Judged
 * on the PARSED documents, so no spelling of a key or a value (a block scalar,
 * a quoted or escaped name, another indentation, an alias) reads differently
 * here than it does to GitHub. Environment and secret names are matched without
 * case, as GitHub matches them. A workflow of another repository is refused
 * whole: its jobs can name this repository's environments and are not read here.
 */
export function releaseGateWiring(workflows) {
  const findings = [];
  const parsed = new Map();
  for (const [file, text] of workflows) {
    try {
      const doc = YAML.parse(String(text));
      if (!doc || typeof doc.jobs !== 'object' || doc.jobs === null) throw new Error('no jobs');
      parsed.set(file, doc);
    } catch (err) {
      findings.push(`${file} could not be read as a workflow, so its environments are not known: ${String(err.message).split('\n')[0]}`);
    }
  }
  const publish = parsed.get('release.yml')?.jobs?.[PUBLISH_JOB];
  if (!publish) findings.push(`release.yml has no \`${PUBLISH_JOB}\` job`);
  else if (publish.environment !== STABLE_ENVIRONMENT) findings.push(`\`${PUBLISH_JOB}\` must be held at the literal \`environment: ${STABLE_ENVIRONMENT}\`: it is the stable publish, and no expression may choose its gate`);
  if (publish) findings.push(...stablePublishProblems(publish));
  for (const [file, doc] of parsed) {
    const { jobs, ...outside } = doc;
    const secretsIn = (node, where) => {
      const texts = stringsOf(node).filter((s) => /\$\{\{[\s\S]*\bsecrets\b/i.test(s));
      if (texts.some((s) => /\bNPM_\w*TOKEN\b/i.test(s))) findings.push(`${where} reads an npm token: nothing here publishes with one, and npm would fall back to it without a word`);
      if (stringsOf(node).some((s) => /_authToken\s*=/i.test(s))) findings.push(`${where} writes an npm token into an \`.npmrc\`: nothing here publishes with one`);
      if (texts.some((s) => /\btojson\s*\(\s*secrets\s*\)|\bsecrets\s*\.\s*\*|\bsecrets\s*\[(?!\s*'[^']*'\s*\])/i.test(s))) findings.push(`${where} reads its secrets without naming them, so an npm token could be among them`);
    };
    // `write-all` holds `id-token: write` too.
    const identityIn = (permissions, where) => {
      if (/^write-all$/i.test(String(permissions)) || Object.entries(permissions && typeof permissions === 'object' ? permissions : {}).some(([scope, access]) => /^id-token$/i.test(scope) && !/^(read|none)$/i.test(String(access)))) findings.push(`${where} may ask GitHub for an identity (\`id-token: write\`): only \`${PUBLISH_JOB}\` and \`${SNAPSHOT_JOB}\` may, whose identity npm publishes with`);
    };
    secretsIn(outside, file);
    identityIn(doc.permissions, `${file}, the whole workflow,`);
    for (const [job, body] of Object.entries(jobs)) {
      const where = `${file}, job \`${job}\``;
      const isSnapshot = file === 'release.yml' && job === SNAPSHOT_JOB;
      const isStable = file === 'release.yml' && job === PUBLISH_JOB;
      secretsIn(body, where);
      if (!isSnapshot && !isStable) identityIn(body?.permissions, where);
      if (isSnapshot || isStable) {
        // Their environments and permissions are pinned word for word elsewhere;
        // here: the snapshot job runs no publish but its own.
        if (isSnapshot && (body.steps ?? []).some((step) => PUBLISHING_COMMAND.test(commandsOf(step.run ?? '').replaceAll(PUBLISH_SCRIPT_CALL, '')))) findings.push(`${where} runs a publish other than \`${PUBLISH_SCRIPT_CALL}\``);
        continue;
      }
      const environment = body?.environment && typeof body.environment === 'object' ? body.environment.name : body?.environment;
      if (environment !== undefined && environment !== null && (typeof environment !== 'string' || environment.includes('${{') || environment.trim().toLowerCase() === NEXT_ENVIRONMENT)) findings.push(`${where} picks its environment as ${JSON.stringify(environment)}: outside \`${SNAPSHOT_JOB}\` an environment is a literal, and never \`${NEXT_ENVIRONMENT}\`, which has no reviewer`);
      if (body?.uses !== undefined && !/^\.\/\.github\/workflows\/[^/]+$/.test(String(body.uses))) findings.push(`${where} calls the workflow ${JSON.stringify(body.uses)} of another repository, whose jobs could name \`${NEXT_ENVIRONMENT}\` unread`);
      if ((body?.steps ?? []).some((step) => PUBLISHING_COMMAND.test(commandsOf(step?.run ?? '')))) findings.push(`${where} runs a publishing command: npm is published by \`${PUBLISH_JOB}\`, held at \`${STABLE_ENVIRONMENT}\`, and by \`${SNAPSHOT_JOB}\` alone`);
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------
// The publish mode: held for an approval, or automatic through `npm-next`
// ---------------------------------------------------------------------------

/**
 * The mode, from the event, the switch and the settings as read -- pure.
 * `next` and `release` are GitHub's environment documents (`null`: no such
 * environment), `policies` the branch policies of `next`; one without a `type`
 * is read as a branch, since GitHub's documented answer may leave it out. Unread settings never
 * reach here: `publishMode` throws on them.
 */
export function judgePublishMode({ event, attempt, switchValue, next = null, policies = [], release = null }) {
  if (switchValue !== 'true') return { mode: 'approval', why: `the switch \`${AUTOPUBLISH_VARIABLE}\` is ${switchValue ? JSON.stringify(switchValue) : 'unset'}, not \`true\``, problems: [] };
  if (event !== 'schedule') return { mode: 'approval', why: `started by \`${event}\`: only the daily schedule publishes by itself`, problems: [] };
  if (attempt !== '1') return { mode: 'approval', why: `attempt ${attempt || 'unknown'} of a scheduled run: a re-run is a person's act and waits for the approval`, problems: [] };
  const problems = environmentProblems(next, policies);
  if (!hasRequiredReviewer(release)) problems.push(`the environment \`${STABLE_ENVIRONMENT}\` has no required reviewer, so a stable release would publish by itself (ADR-0125 D3)`);
  return problems.length ? { mode: null, why: '', problems } : { mode: 'automatic', why: `the switch is on, \`${NEXT_ENVIRONMENT}\` admits \`main\` alone and \`${STABLE_ENVIRONMENT}\` has a required reviewer`, problems };
}

/** `publish-mode`: read what the mode depends on, then judge. Reads only; throws on a read that did not answer. */
export async function publishMode({ env = process.env, http = null, sleep } = {}) {
  const event = env.GITHUB_EVENT_NAME ?? '';
  const attempt = env.GITHUB_RUN_ATTEMPT ?? '';
  const switchValue = env.AUTOPUBLISH_SWITCH ?? '';
  const early = judgePublishMode({ event, attempt, switchValue });
  if (early.mode === 'approval') return early;
  const repo = env.GITHUB_REPOSITORY;
  if (!repo) throw new Error('GITHUB_REPOSITORY is required');
  if (!http && !env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is required');
  const reads = retryingReads(http ?? githubHttp({ apiUrl: env.GITHUB_API_URL || 'https://api.github.com', token: env.GITHUB_TOKEN, dryRun: true }), boardReadBudget({ sleep }));
  const environment = async (name) => {
    const res = await reads('GET', `/repos/${repo}/environments/${name}`);
    return res.status === 404 ? null : expectOk(res, `reading the environment ${name}`);
  };
  const next = await environment(NEXT_ENVIRONMENT);
  const release = await environment(STABLE_ENVIRONMENT);
  let policies = [];
  if (next?.deployment_branch_policy?.custom_branch_policies === true) {
    const listed = expectOk(await reads('GET', `/repos/${repo}/environments/${NEXT_ENVIRONMENT}/deployment-branch-policies?per_page=100`), `listing the branch rules of ${NEXT_ENVIRONMENT}`);
    if (!Array.isArray(listed?.branch_policies)) throw new Error(`the branch rules of ${NEXT_ENVIRONMENT} answered no list`);
    policies = listed.branch_policies;
  }
  return judgePublishMode({ event, attempt, switchValue, next, policies, release });
}

// ---------------------------------------------------------------------------
// Publishing without a token (header): can this job publish every package?
// ---------------------------------------------------------------------------

/** What in the job itself stops a publish without a token -- pure. `npmrcs` are `{ path, text }`. */
export function trustedSetupProblems({ env, node, npm, manifests, npmrcs }) {
  const problems = [];
  if (!atLeast(node, TRUSTED_NODE_MIN)) problems.push(`Node ${node || '(no version)'} is too old: publishing without a token needs ${TRUSTED_NODE_MIN} or later (.nvmrc)`);
  if (!atLeast(npm, TRUSTED_NPM_MIN)) problems.push(`npm ${npm || '(no version)'} is too old: publishing without a token needs ${TRUSTED_NPM_MIN} or later, and an older one would not say so`);
  if (env.RUNNER_ENVIRONMENT !== 'github-hosted') problems.push(`the runner is ${JSON.stringify(env.RUNNER_ENVIRONMENT ?? '')}, not \`github-hosted\`: npm accepts no other`);
  if (!env.ACTIONS_ID_TOKEN_REQUEST_URL || !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) problems.push('GitHub offers this job no identity: it needs `id-token: write`');
  const named = Object.keys(env).filter((key) => env[key] && (/^(NPM_\w*TOKEN|NODE_AUTH_TOKEN)$/i.test(key) || /^p?npm_config_.*_(authToken|auth|password)$/i.test(key)));
  if (named.length) problems.push(`an npm token is set in the environment (${named.join(', ')}): npm would publish with it where it refuses the job's identity`);
  const files = npmrcs.filter(({ text }) => /^\s*(?![;#])[^=\n]*_(authToken|auth|password)\s*=/im.test(text)).map(({ path }) => path);
  if (files.length) problems.push(`an npm token is configured in ${files.join(', ')}: npm would publish with it where it refuses the job's identity`);
  const home = `https://github.com/${env.GITHUB_REPOSITORY}`;
  const elsewhere = manifests.filter(({ repository }) => String(repository?.url ?? repository ?? '').replace(/^git\+/, '').replace(/\.git$/, '') !== home);
  if (elsewhere.length) problems.push(`\`repository.url\` is not ${home} in ${elsewhere.map((m) => m.name).join(', ')}: npm refuses the publish`);
  return problems;
}

/** One HTTP answer, asked again when it did not come or was a 429 or a 5xx; throws `RegistryUnreadable` when it never came. */
async function askTwiceMore(what, ask, sleep) {
  let last = '';
  for (const pause of [0, 2_000, 8_000]) {
    if (pause) await sleep(pause);
    try {
      const res = await ask();
      if (res.status !== 429 && res.status < 500) return res;
      last = `HTTP ${res.status}`;
    } catch (err) {
      last = err.message;
    }
  }
  throw new RegistryUnreadable(`${what} -- ${last}`);
}

/**
 * Ask npm for the credential its own `publish` would ask for, for one package:
 * a fresh identity from GitHub, exchanged at npm (npm's lib/utils/oidc.js).
 * `null` when npm grants it, else npm's answer in words. The credential is
 * dropped, and neither it nor the identity is in what this returns or throws.
 */
export async function askForCredential(name, { env, fetchImpl = fetch, sleep, registry = DEFAULT_REGISTRY }) {
  const signal = () => AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const url = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  url.searchParams.set('audience', `npm:${new URL(registry).hostname}`);
  const given = await askTwiceMore('GitHub gave no identity', () => fetchImpl(url.href, { headers: { Accept: 'application/json', Authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` }, signal: signal() }), sleep);
  const identity = given.ok ? (await given.json().catch(() => null))?.value : null;
  if (!identity) throw new RegistryUnreadable(`GitHub gave no identity -- HTTP ${given.status}`);
  const res = await askTwiceMore('npm did not answer', () => fetchImpl(`${registry}/-/npm/v1/oidc/token/exchange/package/${name.replace('/', '%2f')}`, { method: 'POST', headers: { Accept: 'application/json', Authorization: `Bearer ${identity}` }, signal: signal() }), sleep);
  const body = await res.json().catch(() => null);
  if (res.ok && typeof body?.token === 'string' && body.token) return null;
  const said = typeof body?.message === 'string' ? body.message.replaceAll(identity, '***').replace(/\s+/g, ' ').slice(0, 160) : '';
  return `HTTP ${res.status}${said ? `, ${said}` : ''}`;
}

/** `trusted-publishing`: the setup, then every member of the group, for the job's ENVIRONMENT. Returns `{ members, problems, unread }`. */
export async function trustedPublishing({ environment, root = REPO_ROOT, env = process.env, state = null, versions = null, npmrcs = null, fetchImpl = fetch, sleep = (ms) => new Promise((done) => setTimeout(done, ms)) } = {}) {
  if (!TRUST_ENVIRONMENTS.includes(environment)) return { members: 0, problems: [`no publish runs in the environment ${JSON.stringify(environment ?? '')}: --environment takes ${TRUST_ENVIRONMENTS.join(' or ')}`], unread: [] };
  const { group, publishable } = state ?? workspaceState(root);
  if (group.problem) return { members: 0, problems: [group.problem], unread: [] };
  const npmSays = (...args) => run('npm', args, { cwd: root, env }).stdout.trim();
  const { node, npm } = versions ?? { node: process.versions.node, npm: npmSays('--version') };
  const outside = () => [env.NPM_CONFIG_USERCONFIG || env.npm_config_userconfig || join(homedir(), '.npmrc'), npmSays('config', 'get', 'globalconfig')].filter((path) => path && existsSync(path)).map((path) => ({ path, text: readFileSync(path, 'utf8') }));
  const manifests = publishable.map((p) => p.manifest ?? readJson(join(p.dir, 'package.json')));
  const problems = trustedSetupProblems({ env, node, npm, manifests, npmrcs: npmrcs ?? [...npmrcFiles(root, publishable), ...outside()] });
  if (problems.length) return { members: group.names.length, problems, unread: [] };
  const { states, unread } = await readGroupStates(group.names, { read: (name) => askForCredential(name, { env, fetchImpl, sleep }) });
  const refused = group.names.filter((name) => states[name]);
  if (refused.length) {
    // A package npm has never had cannot be registered, so it needs another act.
    // A registry that does not answer here leaves the refusal as it is.
    const { states: onNpm } = await readGroupStates(refused, { read: (name) => readRegistryState(name, { fetchImpl, sleep }) });
    const missing = refused.filter((name) => onNpm[name] === null);
    const known = refused.filter((name) => onNpm[name] !== null);
    const named = (names) => names.map((name) => `${name} (${states[name]})`).join('; ');
    const which = (names) => (names.length === group.names.length ? '' : ` ${names.join(' ')}`);
    const command = (flags, names) => `\`node ${TRUST_SCRIPT}${environment === NEXT_ENVIRONMENT ? '' : ` --environment ${environment}`} ${flags}${which(names)}\``;
    if (known.length) problems.push(`npm gives this job no credential for ${known.length} of ${group.names.length} package(s): ${named(known)}. Each needs this workflow and \`${environment}\` registered as its trusted publisher, and a registration lapses when the first publish through it does not follow within two days. The person who holds the npm account registers them, or replaces what has lapsed, with ${command('--run --renew', known)}`);
    if (missing.length) problems.push(`npm has never had ${missing.length} of ${group.names.length} package(s): ${missing.join(', ')}. A new package is put on npm by the person who holds the npm account, with \`node ${DEBUT_SCRIPT} --run${which(missing)}\`, and then registered with ${command('--run', missing)}`);
  }
  return { members: group.names.length, problems, unread };
}

// ---------------------------------------------------------------------------
// The clocks: release.yml's `schedule:` crons, and the cron a job's `if:` names
// ---------------------------------------------------------------------------

/**
 * The cron strings release.yml declares under `on: schedule:`, in order -- a
 * text reading of the file's own two-space YAML, as `jobBlocks` is.
 */
export function declaredCrons(yamlText) {
  const lines = String(yamlText).split('\n');
  const on = lines.findIndex((line) => /^on:\s*$/.test(line));
  if (on === -1) return [];
  const crons = [];
  let inSchedule = false;
  for (const line of lines.slice(on + 1)) {
    if (/^\S/.test(line)) break;
    if (/^\s*(#.*)?$/.test(line)) continue;
    if (/^ {2}\S/.test(line)) {
      inSchedule = /^ {2}schedule:\s*$/.test(line);
      continue;
    }
    if (!inSchedule) continue;
    const m = /^ {4}- cron: '([^']+)'\s*(#.*)?$/.exec(line);
    if (m) crons.push(m[1]);
  }
  return crons;
}

/**
 * A job's `if:` as one line (a `>-` block folded), and the crons it compares
 * `github.event.schedule` against, by operator. Comment lines are skipped.
 */
export function guardClock(jobLines) {
  const code = codeLines(jobLines);
  const ifAt = code.findIndex((line) => /^ {4}if:/.test(line));
  if (ifAt === -1) return { text: '', equal: [], unequal: [] };
  const folded = [];
  for (const line of code.slice(ifAt + 1)) {
    if (!/^ {6,}\S/.test(line)) break;
    folded.push(line.trim());
  }
  const text = (folded.length ? folded.join(' ') : code[ifAt].replace(/^ {4}if:\s*(>-|\|)?\s*/, '')).replace(/\s+/g, ' ').trim();
  return {
    text,
    equal: [...text.matchAll(/github\.event\.schedule\s*==\s*'([^']+)'/g)].map((m) => m[1]),
    unequal: [...text.matchAll(/github\.event\.schedule\s*!=\s*'([^']+)'/g)].map((m) => m[1]),
  };
}

// ---------------------------------------------------------------------------
// The daily supersede: yesterday's scheduled prompt, and nothing else
// ---------------------------------------------------------------------------

/**
 * The supersede's judgment -- pure. Each run is `{ id, event, status, createdAt,
 * jobs: [{ name, status }], environments: [name] }`. Cancelled: a run OLDER than
 * the calling one, started by `schedule`, still `waiting` as a run, whose
 * snapshot job (SNAPSHOT_JOB_NAME) is `waiting` at the `release` environment and
 * which holds no stable prompt. Every other run is untouched, with its reason.
 */
export function judgeSnapshotPrompts({ runs, currentRunId, currentCreatedAt }) {
  const cancel = [];
  const untouched = [];
  const since = Date.parse(currentCreatedAt);
  for (const run of runs) {
    const id = String(run.id);
    const entry = { id, event: run.event };
    if (id === String(currentRunId)) {
      untouched.push({ ...entry, reason: 'the calling run' });
      continue;
    }
    // ⛔ Never a stable prompt, whatever else the run holds: that is
    // `stale-prompts`' question (release-pending-publish.mjs `sweep`), and the
    // ruling leaves the stable sweep untouched.
    if (run.jobs.some((j) => PUBLISH_JOB_NAME.test(j.name))) {
      untouched.push({ ...entry, reason: 'holds a stable publish prompt, which this job never touches (the stable sweep is stale-prompts\' alone)' });
      continue;
    }
    if (run.event !== 'schedule') {
      untouched.push({ ...entry, reason: `a ${run.event} run: a dispatch is a human's own act, and nothing supersedes it` });
      continue;
    }
    // ⛔ The mid-flight guard: a run whose snapshot job was approved is
    // `in_progress`, and cancelling THAT is the half-published fixed group the
    // job's concurrency comment forbids. Only a job GitHub is still holding at
    // the environment -- no step run -- is ever a candidate.
    if (run.status !== 'waiting') {
      untouched.push({ ...entry, reason: `run status ${run.status}, not waiting: its snapshot job has started or finished, and a cancel there could leave the group half on npm` });
      continue;
    }
    const prompts = run.jobs.filter((j) => j.status === 'waiting' && SNAPSHOT_JOB_NAME.test(j.name));
    if (prompts.length === 0) {
      untouched.push({ ...entry, reason: 'no snapshot job waiting at an environment' });
      continue;
    }
    if (!run.environments.includes('release')) {
      untouched.push({ ...entry, reason: 'not waiting on the release environment' });
      continue;
    }
    if (!(Number.isFinite(since) && Date.parse(run.createdAt) < since)) {
      untouched.push({ ...entry, reason: 'not older than the calling run' });
      continue;
    }
    cancel.push({ ...entry, commit: SNAPSHOT_JOB_NAME.exec(prompts[0].name)[1], createdAt: run.createdAt, reason: 'an earlier proposal nobody approved, superseded by this run' });
  }
  return { cancel, untouched };
}

function githubHttp({ apiUrl, token, dryRun }) {
  return async (method, path) => {
    // Structural, not a flag checked later: a dry run cannot reach a write.
    if (dryRun && method !== 'GET') throw new Error(`--dry-run refuses ${method} ${path}`);
    const res = await fetch(`${apiUrl}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'objectstack-snapshot-next',
      },
    });
    const text = await res.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { status: res.status, body };
  };
}

function expectOk(res, what) {
  if (res.unread) throw new TransientReadFailure(`${what}: ${res.unread.message}`, { cause: res.unread });
  if (res.status !== 200) throw new Error(`${what} answered HTTP ${res.status}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}

/**
 * The runs the supersede judges, in `judgeSnapshotPrompts`' shape. Two listings,
 * because the `?status=waiting` filter was measured answering an empty list for
 * a run another reader saw waiting (release-pending-publish.mjs,
 * `collectWaitingRuns`): the waiting filter, and the workflow's newest
 * `schedule` runs on main. Every run either names, and the calling run, is read
 * directly and only that read's status is judged; a waiting run's jobs and
 * pending deployments are read too.
 */
export async function collectSnapshotRuns({ http, repo, workflow, currentRunId, recent = 50 }) {
  const listPath = `/repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/runs`;
  const waiting = expectOk(await http('GET', `${listPath}?status=waiting&per_page=100`), `listing ${workflow}'s waiting runs`);
  const scheduled = expectOk(await http('GET', `${listPath}?event=schedule&branch=main&per_page=${recent}`), `listing ${workflow}'s scheduled runs`);
  const ids = new Set([...waiting.workflow_runs.map((r) => String(r.id)), ...scheduled.workflow_runs.map((r) => String(r.id)), String(currentRunId)].filter(Boolean));
  const runs = [];
  let current = null;
  for (const id of ids) {
    const r = expectOk(await http('GET', `/repos/${repo}/actions/runs/${id}`), `reading run ${id}`);
    const run = { id: String(r.id), event: r.event, status: r.status, createdAt: r.created_at, jobs: [], environments: [] };
    if (id === String(currentRunId)) current = run;
    runs.push(run);
    if (r.status !== 'waiting') continue;
    const jobs = expectOk(await http('GET', `/repos/${repo}/actions/runs/${id}/jobs?filter=latest&per_page=100`), `listing run ${id}'s jobs`);
    run.jobs = jobs.jobs.map((j) => ({ name: j.name, status: j.status }));
    const pending = expectOk(await http('GET', `/repos/${repo}/actions/runs/${id}/pending_deployments`), `reading run ${id}'s pending deployments`);
    run.environments = pending.map((p) => p.environment && p.environment.name).filter(Boolean);
  }
  return { runs, current, listed: { waiting: waiting.workflow_runs.length, scheduled: scheduled.workflow_runs.length } };
}

/**
 * The supersede: read, judge, cancel yesterday's scheduled prompt. Answers the
 * exit code. `env`, `http`, `sleep`, `log` and `warn` are injectable so the
 * self-test drives the whole path offline -- the defaults are the live job's.
 */
export async function supersede({ workflow, dryRun = false, env = process.env, http = null, sleep, log = console.log, warn = console.error }) {
  const repo = env.GITHUB_REPOSITORY;
  if (!repo) throw new Error('GITHUB_REPOSITORY is required');
  const currentRunId = env.GITHUB_RUN_ID || '';
  if (!currentRunId) throw new Error('GITHUB_RUN_ID is required: the supersede judges runs OLDER than the calling one');
  if (!http && !env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is required');
  const raw = http ?? githubHttp({ apiUrl: env.GITHUB_API_URL || 'https://api.github.com', token: env.GITHUB_TOKEN, dryRun });
  // ONE retry budget for the whole read, as the stable sweep holds one.
  const reads = retryingReads(raw, boardReadBudget({ sleep }));
  const summarise = (lines) => {
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  };

  let read;
  try {
    read = await collectSnapshotRuns({ http: reads, repo, workflow, currentRunId });
  } catch (error) {
    if (!(error instanceof TransientReadFailure)) throw error;
    // ⛔ Exit 0 here, and only here: nothing was judged, so nothing was
    // cancelled, and tomorrow's proposal runs this again from scratch -- the
    // work is deferred, not lost. A 4xx, a body that does not add up and a
    // cancel that did not land still fail the job.
    const why = `${error.message}. Nothing was judged and nothing was cancelled; tomorrow's proposal runs this again and re-reads every waiting run, so the work is deferred, not lost.`;
    warn(`::warning::the daily supersede of ${workflow} could not read the Actions API this run: ${why}`);
    summarise([`### Yesterday's scheduled snapshot prompt: NOT READ this run`, '', `- ${why}`]);
    return 0;
  }
  if (!read.current) throw new Error(`run ${currentRunId} (the calling run) was not readable, so "older than this run" cannot be judged`);
  const verdict = judgeSnapshotPrompts({ runs: read.runs, currentRunId, currentCreatedAt: read.current.createdAt });

  const waiting = read.runs.filter((r) => r.status === 'waiting').length;
  const lines = [
    `### Yesterday's scheduled snapshot prompt (${waiting} waiting run(s) of ${workflow})`,
    '',
    `- readings: \`?status=waiting\` listed ${read.listed.waiting}, newest \`schedule\` runs listed ${read.listed.scheduled}; ${read.runs.length} run(s) read directly`,
  ];
  const failures = [];
  for (const c of verdict.cancel) {
    const url = `${env.GITHUB_SERVER_URL || 'https://github.com'}/${repo}/actions/runs/${c.id}`;
    if (dryRun) {
      log(`would cancel run ${c.id}: Snapshot next of main ${c.commit} -- ${c.reason}`);
      lines.push(`- would cancel [${c.id}](${url}): \`Snapshot next of main ${c.commit}\` (${c.createdAt}), ${c.reason}`);
      continue;
    }
    const res = await reads('POST', `/repos/${repo}/actions/runs/${c.id}/cancel`);
    if (res.status === 202) {
      log(`::notice::cancelled run ${c.id}: its "Snapshot next of main ${c.commit}" prompt (scheduled ${c.createdAt}) was still waiting, and this run's proposal supersedes it. Nothing was published from it; this run's prompt now holds the group.`);
      lines.push(`- cancelled [${c.id}](${url}): \`Snapshot next of main ${c.commit}\` (${c.createdAt}), ${c.reason}`);
    } else if (res.status === 409) {
      log(`run ${c.id} finished before it could be cancelled (HTTP 409) -- nothing waiting there any more.`);
      lines.push(`- [${c.id}](${url}) finished before the cancel landed`);
    } else {
      failures.push(`cancel of run ${c.id} answered HTTP ${res.status}`);
    }
  }
  for (const u of verdict.untouched) lines.push(`- untouched ${u.id}: ${u.reason}`);
  if (verdict.cancel.length === 0) lines.push('- nothing to supersede');
  log(lines.join('\n'));
  summarise(lines);

  if (failures.length > 0) {
    for (const f of failures) log(`::error::${f}`);
    return 1;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// The stable lane and another run's snapshot, read in one listing
// ---------------------------------------------------------------------------

/**
 * release.yml's runs as the stable sweep reads them (header, checks 6 and 7): the
 * waiting runs through `collectWaitingRuns` (the `?status=waiting` filter PLUS
 * each version commit's push run by `head_sha`, since the filter was measured
 * omitting a waiting run) and the in-flight runs through `collectPublishRuns`
 * (`in_progress` and `queued`), merged by id with the jobs each read; a run
 * in flight whose jobs neither reader read has them read here. A status
 * filter whose count stays above its page after the re-reads `budget` allows
 * (the run's one `boardReadBudget`, the one `http` retries on) is resolved by
 * the in-flight reader's walk of the unfiltered runs back to `now` minus 31
 * days (release-pending-publish.mjs, `readWholeRunList`): a run whose row
 * lagged is judged, a count naming no run is recorded with its proof. Throws
 * on anything unread -- a `TransientReadFailure` after the retries, an unread
 * or unbounded walk, or any other failed read -- which the caller reports NOT
 * MEASURED, never "clear".
 */
export async function readStableLane({ http, repo, workflow, currentRunId, versionCommits, budget, now = Date.now() }) {
  // The walk is a generator (one `git show` per version commit): the newest
  // version commit's tips are taken off the front and the rest is handed on
  // unwalked, so the sweep's own bounds (its read-back and cap) still apply.
  const iter = versionCommits[Symbol.iterator]();
  const first = iter.next();
  const rest = function* () {
    if (!first.done) yield first.value;
    yield* iter;
  };
  const waiting = await collectWaitingRuns({ http, repo, workflow, versionCommits: rest(), currentRunId, now });
  const inFlight = await collectPublishRuns({ http, repo, workflow, tips: first.done ? [] : first.value.tips, currentRunId, budget, now });
  const byId = new Map();
  for (const run of [...waiting.runs, ...inFlight.runs]) {
    const id = String(run.id);
    const prev = byId.get(id);
    // A reading that read the jobs speaks for the run: `null` is NOT READ
    // (the waiting reader leaves it on a run it did not read past its status).
    const jobs = prev && Array.isArray(prev.jobs) ? prev.jobs : run.jobs;
    byId.set(id, { id, event: run.event, status: run.status, jobs });
  }
  // A run still in flight that only the waiting reader found -- an older
  // version commit's push run, which the in-flight reader does not probe --
  // has its jobs read here, so a publish running in it is judged, never
  // merged as a run holding no job. The judge passes over the calling run.
  const jobsRead = [];
  for (const run of byId.values()) {
    if (run.id === String(currentRunId) || run.status === 'completed' || Array.isArray(run.jobs)) continue;
    const what = `listing run ${run.id}'s jobs`;
    const jobs = expectOk(await http('GET', `/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`), what);
    if (!jobs || !Array.isArray(jobs.jobs)) throw new Error(`${what} answered no jobs list`);
    run.jobs = jobs.jobs.map((j) => ({ name: j.name, status: j.status }));
    jobsRead.push(run.id);
  }
  const extra = jobsRead.length === 0 ? '' : `; jobs read for the waiting reader's in-flight run(s) ${jobsRead.join(', ')}`;
  return {
    runs: [...byId.values()],
    readings: `\`?status=waiting\` listed ${waiting.filtered.ids.length} run(s), ${waiting.targeted.pushes.length} version-commit push(es) read, ${waiting.targeted.probes} head_sha probe(s); in flight: ${inFlight.readings}${extra}`,
    anomalies: waiting.anomalies,
  };
}

/**
 * `stable-lane`: read, then judge. Reads only -- the client refuses every
 * non-GET structurally (`dryRun: true`), so this mode cannot cancel or write.
 * `env`, `http`, `sleep`, `versionCommits` and `now` are injectable for the
 * self-test; the defaults are the live job's (the version commits walked on
 * main's tip as this checkout fetched it, `fetch-depth: 0`; the clock).
 */
export async function stableLane({ workflow, env = process.env, http = null, sleep, versionCommits = null, root = REPO_ROOT, mainRef = MAIN_REF, now = Date.now() }) {
  const repo = env.GITHUB_REPOSITORY;
  if (!repo) throw new Error('GITHUB_REPOSITORY is required');
  const currentRunId = env.GITHUB_RUN_ID || '';
  if (!http && !env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is required');
  const raw = http ?? githubHttp({ apiUrl: env.GITHUB_API_URL || 'https://api.github.com', token: env.GITHUB_TOKEN, dryRun: true });
  // ONE retry budget for the whole read: the transient retries and the
  // in-flight listing's re-reads spend it alike.
  const budget = boardReadBudget({ sleep });
  const reads = retryingReads(raw, budget);
  const read = await readStableLane({ http: reads, repo, workflow, currentRunId, budget, now, versionCommits: versionCommits ?? versionCommitsOf({ cwd: root, head: mainRef }) });
  return { ...judgeStableLane({ runs: read.runs, currentRunId }), read };
}

// ---------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------

const SELF_TEST_BATTERIES = Object.freeze({
  'the RC cycle: pre mode refuses, exit and absence pass, the unreadable refuses': 5,
  'the RC cycle at both readings: the selected commit and main\'s tip': 8,
  'the fixed group: one group, equal to the publishable set': 5,
  'the debut rule: never published or no latest refuses': 4,
  'the versions: one X.Y.Z-next.YYYYMMDD.N snapshot of the whole group': 5,
  'the day\'s number: free on every member, used by a half-finished publish': 12,
  'the tag overrides: publishConfig, .npmrc and the environment': 6,
  'the plan: exactly the group at the snapshot, no git tag': 5,
  'the packed manifests: no workspace range, every intra-group range satisfied': 7,
  'the registry read: 404 is never published, anything unread is never guessed': 8,
  'verify: next names the snapshot, latest never moves to it': 4,
  'the same-commit check: next records the commit it was cut from, read back from npm': 21,
  'the stable lane: a waiting stable prompt or a running stable publish refuses, read as the sweep reads': 20,
  'the quiet skip: each expected kind skips on the schedule and refuses loudly on a dispatch; the unexpected stay red': 15,
  'record-commit: gitHead into every manifest, read back by the guard': 4,
  'dry-run: every early return records its reason': 3,
  'dry-run: a version npm has already, beside a running snapshot and without one': 4,
  'release.yml: the snapshot wiring': 31,
  'the publish mode: automatic only on the schedule, switched on, with settings that hold': 13,
  'every workflow: the stable gate, and one job alone at npm-next': 18,
  'publishing without a token: the job, then a credential for every package': 13,
  'npm-trust-next: one registration per package and environment, always with the environment': 20,
  'npm-debut: a new name is put on npm by a person, with a placeholder': 5,
  'release.yml: exclusivity, evaluated job by job': 7,
  'release.yml: two clocks on one schedule': 13,
  'release.yml: the daily supersede job': 9,
  'release.yml: the quiet skip and the card': 21,
  'release.yml: the lane\'s tooling runs from the workflow\'s own commit': 6,
  'supersede: yesterday\'s scheduled prompt is cancelled, nothing else is': 12,
  'release-snapshot-publish.sh, run with a stubbed changeset: npm\'s answer record': 7,
});
const SELF_TEST_BATTERY_FLOOR = 29;

export async function selfTest() {
  const seen = new Map();
  let open = null;
  const battery = (name) => {
    open = name;
  };
  const failures = [];
  const t = async (label, fn) => {
    seen.set(open, (seen.get(open) ?? 0) + 1);
    try {
      const ok = await fn();
      if (ok !== true) failures.push(`[${open}] ${label}`);
    } catch (err) {
      failures.push(`[${open}] ${label} -- threw ${err.message}`);
    }
  };
  const V = '18.4.0-next.20261106.1';
  const FIXED = ['@objectstack/cli', '@objectstack/spec', '@objectstack/service-push'];

  battery('the RC cycle: pre mode refuses, exit and absence pass, the unreadable refuses');
  await t('absent pre.json passes', () => preModeRefusal(null) === null);
  await t('mode pre refuses, naming the cycle', () => /mode: pre/.test(preModeRefusal('{"mode":"pre","tag":"next"}') ?? ''));
  await t('mode exit passes', () => preModeRefusal('{"mode":"exit","tag":"next"}') === null);
  await t('an unknown mode refuses', () => preModeRefusal('{"mode":"weird"}') !== null);
  await t('unparseable JSON refuses', () => preModeRefusal('{not json') !== null);

  battery('the RC cycle at both readings: the selected commit and main\'s tip');
  const PRE = '{"mode":"pre","tag":"next","initialVersions":{},"changesets":[]}';
  const EXITED = '{"mode":"exit","tag":"next","initialVersions":{},"changesets":[]}';
  // The whole preflight, on this repository's real fixed group, with every
  // member published (so only the cycle can refuse) and pre.json stubbed at
  // each of the two readings.
  const allPublished = async () => ({ distTags: { latest: '18.3.0' }, versions: 1 });
  const cycle = (atCommit, atMain) => preflight({ read: allPublished, readPre: () => ({ atCommit, atMain }) });
  await t('pre at the selected commit only refuses, naming the commit', async () => {
    const r = await cycle(PRE, null);
    return !r.ok && r.refusals.length === 1 && r.refusals[0].kind === 'rc-cycle' && r.refusals[0].text.startsWith('at the selected commit:');
  });
  await t('⭐ pre at main\'s tip only (entered after the commit, or during the approval wait) refuses, naming main', async () => {
    const r = await cycle(null, PRE);
    return !r.ok && r.refusals.length === 1 && r.refusals[0].kind === 'rc-cycle' && r.refusals[0].text.startsWith(`at ${MAIN_REF}`);
  });
  await t('pre at both refuses once per reading', async () => {
    const r = await cycle(PRE, PRE);
    return !r.ok && r.refusals.length === 2;
  });
  await t('pre at neither (absent, or exited) passes', async () => (await cycle(null, null)).ok && (await cycle(EXITED, null)).ok && (await cycle(null, EXITED)).ok);
  // The git reader, on a scratch repository: main has pre.json, the older commit has not.
  const repo = mkdtempSync(join(tmpdir(), 'snapshot-next-pre-'));
  try {
    const git = (...args) => run('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: repo });
    git('init', '-q', '-b', 'main');
    writeFileSync(join(repo, 'a'), '1\n');
    git('add', 'a');
    git('commit', '-qm', 'c');
    const older = git('rev-parse', 'HEAD').stdout.trim();
    mkdirSync(join(repo, '.changeset'));
    writeFileSync(join(repo, PRE_JSON), PRE);
    git('add', PRE_JSON);
    git('commit', '-qm', 'enter pre');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('checkout', '-q', '--detach', older);
    await t('the git reader sees pre.json at main\'s tip while the detached tree has none', () => readPreJsonAt(repo, MAIN_REF) === PRE && readOptional(join(repo, PRE_JSON)) === null);
    await t('a ref whose tree has no pre.json reads as absent', () => readPreJsonAt(repo, older) === null);
    await t('a main ref that does not resolve throws (NOT MEASURED), never reads as absent', () => {
      try {
        readPreJsonAt(repo, 'refs/remotes/origin/nope');
        return false;
      } catch (err) {
        return /does not resolve/.test(err.message);
      }
    });
    await t('the default preflight reads the tree AND main\'s tip: the detached scratch tree refuses on main\'s cycle', async () => {
      const readPre = () => ({ atCommit: readOptional(join(repo, PRE_JSON)), atMain: readPreJsonAt(repo, MAIN_REF) });
      const r = await preflight({ read: allPublished, readPre });
      return r.refusals.length === 1 && r.refusals[0].text.startsWith(`at ${MAIN_REF}`) && r.mainRef === MAIN_REF;
    });
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }

  battery('the fixed group: one group, equal to the publishable set');
  await t('one group is read, sorted', () => fixedGroup({ fixed: [['b', 'a']] }).names.join() === 'a,b' && fixedGroup({ fixed: [['a']] }).problem === null);
  await t('two groups refuse', () => fixedGroup({ fixed: [['a'], ['b']] }).problem !== null);
  await t('no group refuses', () => fixedGroup({}).problem !== null && fixedGroup({ fixed: [[]] }).problem !== null);
  await t('equal sets pass', () => groupProblems(['a', 'b'], ['b', 'a']).length === 0);
  await t('a publishable package outside the group, and a member that is not publishable, are each named', () => {
    const p = groupProblems(['a', 'c'], ['a', 'b']);
    return p.length === 2 && p[0].startsWith('b is publishable') && p[1].startsWith('c is in the fixed group');
  });

  battery('the debut rule: never published or no latest refuses');
  await t('every member published with latest passes', () => debutRefusals({ a: { distTags: { latest: '18.3.0' } } }).length === 0);
  await t('⭐ a never-published member refuses, naming it (the @objectstack/service-push case)', () => {
    const r = debutRefusals({ '@objectstack/cli': { distTags: { latest: '18.3.0' } }, '@objectstack/service-push': null });
    return r.length === 1 && r[0].startsWith('@objectstack/service-push has no version on npm');
  });
  await t('a member with versions but no latest refuses', () => debutRefusals({ a: { distTags: { next: '1.0.0-next.0' } } }).length === 1);
  await t('every refusal is listed, in name order', () => debutRefusals({ z: null, a: null }).map((r) => r[0]).join() === 'a,z');

  battery('the versions: one X.Y.Z-next.YYYYMMDD.N snapshot of the whole group');
  await t('one snapshot version passes and is returned', () => {
    const r = versionProblems([{ name: 'a', version: V }, { name: 'b', version: V }]);
    return r.problems.length === 0 && r.version === V;
  });
  await t('a stable version refuses (the version step did not run)', () => versionProblems([{ name: 'a', version: '18.3.0' }]).problems.length === 1);
  await t('changesets\' own shapes, a candidate\'s X.Y.Z-next.N and a missing, zero or padded number each refuse', () => ['0.0.0-next-20261106120000', '18.4.0-next-20261106120000', '18.4.0-next.2', '18.4.0-next.20261106', '18.4.0-next.20261106.0', '18.4.0-next.20261106.01', '18.4.0-dev.20261106.1'].every((version) => versionProblems([{ name: 'a', version }]).problems.length === 1));
  await t('two snapshot versions refuse', () => versionProblems([{ name: 'a', version: V }, { name: 'b', version: '18.4.0-next.20261106.2' }]).problems.some((p) => p.includes('2 versions')));
  await t('no package refuses rather than passing over nothing', () => versionProblems([]).problems.length === 1);

  battery('the day\'s number: free on every member, used by a half-finished publish');
  const on = (...versionList) => ({ distTags: { latest: '18.3.0' }, versions: versionList.length, versionList });
  await t('the date is the UTC one, on both sides of midnight', () => snapshotDate('2026-12-28T23:59:59Z') === '20261228' && snapshotDate('2026-12-28T17:00:00-08:00') === '20261229');
  await t('a day with nothing on npm starts at 1; the old shape, a candidate and another day count for nothing', () => nextSnapshotNumber({ a: on('18.3.0', '0.0.0-next-20261106120000', '18.4.0-next.7', '18.4.0-next.20261105.4'), b: null }, '20261106') === 1);
  await t('⭐ a publish that reached ONE member has used its number', () => nextSnapshotNumber({ a: on('18.3.0'), b: on('18.3.0', V), c: on('18.3.0') }, '20261106') === 2);
  await t('the number counts across X.Y.Z, and as a number (10 after 9)', () => nextSnapshotNumber({ a: on('18.4.0-next.20261106.9', '19.0.0-next.20261106.10') }, '20261106') === 11);
  await t('⭐ a version any member already has is refused, naming it; a free one passes', () => {
    const taken = takenVersionProblems({ a: on('18.3.0'), b: on(V), c: null }, V);
    return taken.length === 1 && taken[0].includes('1 of 3') && taken[0].includes('(b)') && takenVersionProblems({ a: on('18.4.0-next.20261106.2'), c: null }, V).length === 0;
  });
  await t('order: a day\'s second above its first, the next day above both, all below the stable they lead up to and above the one before', () => {
    const line = ['18.3.9', V, '18.4.0-next.20261106.2', '18.4.0-next.20261106.10', '18.4.0-next.20261107.1', '18.4.0'];
    return line.slice(1).every((v, i) => semver.gt(v, line[i]));
  });
  await t('⛔ a stable range never resolves to a snapshot', () => ['^18.3.0', '~18.3.0', '18', '>=18.0.0', '*'].every((range) => semver.maxSatisfying(['18.3.0', V], range) === '18.3.0'));
  {
    const box = mkdtempSync(join(tmpdir(), 'snapshot-next-name-'));
    const config = join(box, '.changeset/config.json');
    mkdirSync(dirname(config));
    const write = () => writeFileSync(config, JSON.stringify({ fixed: [FIXED], access: 'public' }));
    const now = Date.parse('2026-11-06T13:40:00Z');
    try {
      await t('name-version writes the calculated version and the literal date and number, and keeps the rest of the config', async () => {
        write();
        const named = await nameVersion({ root: box, now, read: async (n) => (n === FIXED[1] ? on(V) : on('18.3.0')) });
        const c = readJson(config);
        return named.number === 2 && named.date === '20261106' && c.snapshot.useCalculatedVersion === true && c.snapshot.prereleaseTemplate === '{tag}.20261106.2' && c.access === 'public' && c.fixed[0].length === 3;
      });
      await t('one member npm did not answer for stops it, and nothing is written', async () => {
        write();
        try {
          await nameVersion({ root: box, now, read: async (n) => { if (n === FIXED[2]) throw new RegistryUnreadable('boom'); return on('18.3.0'); } });
          return false;
        } catch (err) {
          return err instanceof RegistryUnreadable && !Object.hasOwn(readJson(config), 'snapshot');
        }
      });
      await t('⭐ the installed changesets writes that version from the block: a pending minor on 18.3.0 is 18.4.0-next.20261106.2', async () => {
        const put = (path, text) => { mkdirSync(dirname(join(box, path)), { recursive: true }); writeFileSync(join(box, path), text); };
        put('package.json', '{"name":"root","private":true,"version":"0.0.0"}');
        put('pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
        put('pnpm-lock.yaml', "lockfileVersion: '9.0'\n");
        const names = FIXED.map((name) => [name, `packages/${name.split('/')[1]}/package.json`]);
        for (const [name, path] of names) put(path, JSON.stringify({ name, version: '18.3.0', ...(name === FIXED[0] ? { dependencies: { [FIXED[1]]: 'workspace:*' } } : {}) }));
        put('.changeset/one.md', `---\n"${FIXED[1]}": minor\n---\n\nOne.\n`);
        put('.changeset/config.json', JSON.stringify({ changelog: false, commit: false, fixed: [FIXED], access: 'public', baseBranch: 'main' }));
        const git = (...args) => run('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: box });
        git('init', '-q', '-b', 'main');
        git('add', '-A');
        git('commit', '-qm', 'c');
        await nameVersion({ root: box, now, read: async () => on('18.3.0', V) });
        const res = run(changesetBin(REPO_ROOT), ['version', '--snapshot', SNAPSHOT_TAG], { cwd: box });
        if (res.status !== 0) throw new Error(`changeset version exited ${res.status}: ${(res.stderr || res.stdout).trim().slice(-300)}`);
        const judged = versionProblems(names.map(([name, path]) => ({ name, version: readJson(join(box, path)).version })));
        return judged.problems.length === 0 && judged.version === '18.4.0-next.20261106.2';
      });
      // The same tree, versioned: `guard`'s own second read of npm.
      symlinkSync(join(REPO_ROOT, 'node_modules'), join(box, 'node_modules'));
      const guarded = (read) => guard({ root: box, env: {}, read });
      await t('⭐ the guard refuses when ONE member got the version on npm since it was named, before it plans anything', async () => {
        const r = await guarded(async (n) => (n === FIXED[2] ? on('18.3.0', '18.4.0-next.20261106.2') : on('18.3.0')));
        return !r.ok && r.planned === 0 && r.problems.length === 1 && r.problems[0].includes('already on npm for 1 of 3');
      });
      await t('the guard stops when npm does not answer for a member', async () => {
        try {
          await guarded(async () => { throw new RegistryUnreadable('boom'); });
          return false;
        } catch (err) {
          return err instanceof RegistryUnreadable;
        }
      });
    } finally {
      rmSync(box, { recursive: true, force: true });
    }
  }

  battery('the tag overrides: publishConfig, .npmrc and the environment');
  await t('none passes', () => tagOverrideProblems({ manifests: [{ name: 'a', manifest: { publishConfig: { access: 'public' } } }], npmrcs: [{ path: '.npmrc', text: 'auto-install-peers=true\n' }], env: {} }).length === 0);
  await t('publishConfig.tag latest refuses', () => tagOverrideProblems({ manifests: [{ name: 'a', manifest: { publishConfig: { tag: 'latest' } } }] }).length === 1);
  await t('publishConfig.tag next passes', () => tagOverrideProblems({ manifests: [{ name: 'a', manifest: { publishConfig: { tag: 'next' } } }] }).length === 0);
  await t('an .npmrc tag line refuses', () => tagOverrideProblems({ npmrcs: [{ path: 'packages/a/.npmrc', text: 'x=1\n tag = beta \n' }] }).length === 1);
  await t('npm_config_tag in the environment refuses, without its value', () => {
    const p = tagOverrideProblems({ env: { npm_config_tag: 'latest' } });
    return p.length === 1 && !p[0].includes('"latest"');
  });
  await t('NPM_CONFIG_TAG next passes', () => tagOverrideProblems({ env: { NPM_CONFIG_TAG: 'next' } }).length === 0);

  battery('the plan: exactly the group at the snapshot, no git tag');
  const entry = (name, version = V) => ({ kind: 'publish', name, version, access: 'public', tag: 'latest' });
  await t('the whole group at the snapshot passes (the plan\'s own tag field is not read)', () => planProblems([[entry(FIXED[0])], [entry(FIXED[1]), entry(FIXED[2])]], { fixedNames: FIXED, version: V }).problems.length === 0);
  await t('a member missing from the plan refuses', () => planProblems([[entry(FIXED[0]), entry(FIXED[1])]], { fixedNames: FIXED, version: V }).problems.length === 1);
  await t('a member at another version refuses', () => planProblems([[entry(FIXED[0]), entry(FIXED[1]), entry(FIXED[2], '18.3.0')]], { fixedNames: FIXED, version: V }).problems.length === 1);
  await t('a package outside the group refuses', () => planProblems([[...FIXED.map((n) => entry(n)), entry('stray')]], { fixedNames: FIXED, version: V }).problems.length === 1);
  await t('a tag-only entry refuses', () => planProblems([[...FIXED.map((n) => entry(n)), { kind: 'tag-only', name: 'x', version: V }]], { fixedNames: FIXED, version: V }).problems.length === 1);

  battery('the packed manifests: no workspace range, every intra-group range satisfied');
  const judge = (manifest) => packedManifestProblems({ name: FIXED[0], version: V, ...manifest }, { name: FIXED[0], version: V, fixedNames: FIXED });
  await t('exact and caret ranges on the snapshot pass, and are counted', () => {
    const r = judge({ dependencies: { [FIXED[1]]: V, other: '^1.0.0' }, peerDependencies: { [FIXED[2]]: `^${V}` } });
    return r.problems.length === 0 && r.internal === 2;
  });
  await t('⭐ a workspace:* left in the packed manifest refuses', () => judge({ dependencies: { [FIXED[1]]: 'workspace:*' } }).problems.length === 1);
  await t('a workspace range in devDependencies refuses too', () => judge({ devDependencies: { x: 'workspace:^' } }).problems.length === 1);
  await t('a stable range on a group member refuses (the snapshot does not satisfy ^18)', () => judge({ peerDependencies: { [FIXED[1]]: '^18.0.0' } }).problems.length === 1);
  await t('a stable range on a non-member is not judged', () => judge({ dependencies: { zod: '^3.0.0' } }).problems.length === 0);
  await t('a wrong packed version or name refuses', () => judge({ version: '18.3.0' }).problems.length === 1 && packedManifestProblems({ name: 'x', version: V }, { name: FIXED[0], version: V, fixedNames: FIXED }).problems.length === 1);
  await t('a packed publishConfig.tag refuses', () => judge({ publishConfig: { tag: 'latest' } }).problems.length === 1);

  battery('the registry read: 404 is never published, anything unread is never guessed');
  const answering = (status, body) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });
  await t('404 reads as never published', async () => (await readRegistryState('@o/a', { fetchImpl: answering(404, {}) })) === null);
  await t('200 reads dist-tags and a version count', async () => {
    const s = await readRegistryState('@o/a', { fetchImpl: answering(200, { 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': {} } }) });
    return s.distTags.latest === '1.0.0' && s.versions === 1 && s.versionList.join() === '1.0.0';
  });
  await t('a 401 (the dist-tags endpoint\'s answer for a never-published scoped name) is unreadable, never "absent"', async () => {
    try {
      await readRegistryState('@o/a', { fetchImpl: answering(401, {}) });
      return false;
    } catch (err) {
      return err instanceof RegistryUnreadable;
    }
  });
  await t('an answer without dist-tags is unreadable', async () => {
    try {
      await readRegistryState('@o/a', { fetchImpl: answering(200, { versions: {} }) });
      return false;
    } catch (err) {
      return err instanceof RegistryUnreadable;
    }
  });
  await t('the group read lists every unreadable member and guesses none', async () => {
    const { states, unread } = await readGroupStates(['a', 'b', 'c'], {
      read: async (n) => {
        if (n === 'b') throw new RegistryUnreadable('boom');
        return n === 'c' ? null : { distTags: { latest: '1.0.0' } };
      },
    });
    return unread.length === 1 && unread[0].startsWith('b:') && !Object.hasOwn(states, 'b') && states.c === null;
  });

  const failing = (times, err, calls) => async () => {
    calls.push(1);
    if (calls.length <= times) throw err;
    return { status: 200, ok: true, json: async () => ({ 'dist-tags': {}, versions: { [V]: {} } }) };
  };
  await t('a request with no answer is sent again, three in all, and then unreadable', async () => {
    const twice = [];
    const s = await readRegistryState('@o/a', { fetchImpl: failing(2, new TypeError('fetch failed'), twice), sleep: async () => {} });
    const always = [];
    const err = await readRegistryState('@o/a', { fetchImpl: failing(9, new TypeError('fetch failed'), always), sleep: async () => {} }).catch((e) => e);
    return s.versionList.join() === V && twice.length === 3 && err instanceof RegistryUnreadable && always.length === 3;
  });
  await t('⛔ an HTTP status and a timeout are asked once', async () => {
    let asked = 0;
    const status = await readRegistryState('@o/a', { fetchImpl: async () => { asked += 1; return { status: 503, ok: false }; }, sleep: async () => {} }).catch((e) => e);
    const late = [];
    const timeout = await readRegistryState('@o/a', { fetchImpl: failing(9, new DOMException('late', 'TimeoutError'), late), sleep: async () => {} }).catch((e) => e);
    return status instanceof RegistryUnreadable && asked === 1 && timeout instanceof RegistryUnreadable && late.length === 1;
  });
  await t('⭐ a group read after a long version step answers, although the registry closed the idle connections meanwhile (#46544)', async () => {
    // Out of this process, because the wait below holds this one's event loop.
    // Raw sockets: node's http server announces its timeout and npm does not.
    const body = JSON.stringify({ 'dist-tags': {}, versions: { [V]: {} } });
    const server = spawn(process.execPath, ['-e', `require('node:net').createServer((s) => { let idle; s.on('error', () => {}); s.on('data', () => { clearTimeout(idle); s.write(${JSON.stringify(`HTTP/1.1 200 OK\r\ncontent-length: ${body.length}\r\nconnection: keep-alive\r\n\r\n${body}`)}); idle = setTimeout(() => s.destroy(), 300); }); }).listen(0, '127.0.0.1', function () { console.log(this.address().port); });`], { stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      const port = String(await new Promise((ok, no) => { server.stdout.once('data', ok); server.once('exit', () => no(new Error('the server did not start'))); })).trim();
      const names = Array.from({ length: 12 }, (_, i) => `p${i}`);
      const read = (n) => readRegistryState(n, { registry: `http://127.0.0.1:${port}` });
      const first = await readGroupStates(names, { read });
      spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 1000)']);
      const second = await readGroupStates(names, { read });
      return first.unread.length === 0 && second.unread.length === 0;
    } finally {
      server.kill();
    }
  });

  battery('verify: next names the snapshot, latest never moves to it');
  const before = { packages: [{ name: 'a', latest: '18.3.0' }, { name: 'b', latest: '18.3.0' }] };
  const tags = (latest, next) => ({ distTags: { latest, next } });
  await t('next on the snapshot and latest unchanged pass', () => {
    const r = verifyTags({ before, after: { a: tags('18.3.0', V), b: tags('18.3.0', V) }, version: V });
    return r.incidents.length === 0 && r.pending.length === 0;
  });
  await t('⭐ latest moved TO the snapshot is an incident', () => verifyTags({ before, after: { a: tags(V, V), b: tags('18.3.0', V) }, version: V }).incidents.length === 1);
  await t('latest moved to another stable is a note, not an incident', () => {
    const r = verifyTags({ before, after: { a: tags('18.4.0', V), b: tags('18.3.0', V) }, version: V });
    return r.incidents.length === 0 && r.notes.length === 1;
  });
  await t('next not yet on the snapshot is pending', () => verifyTags({ before, after: { a: tags('18.3.0', '18.2.0') }, version: V }).pending.length === 2);

  battery('the same-commit check: next records the commit it was cut from, read back from npm');
  const C1 = 'a'.repeat(40);
  const C2 = 'b'.repeat(40);
  await t('a `next` with nothing to compare -- a stable version the candidate does not carry, an RC cycle\'s X.Y.Z-next.N, or unset -- passes through', () => sameCommitRefusal({ commit: C1, nextVersion: '18.3.0', publishedCommit: null }) === null && sameCommitRefusal({ commit: C1, nextVersion: '18.4.0-next.2', publishedCommit: C1 }) === null && sameCommitRefusal({ commit: C1, nextVersion: null, publishedCommit: null }) === null);
  await t('⭐ the candidate equal to the recorded commit is the expected refusal `same-commit`', () => {
    const r = sameCommitRefusal({ commit: C1, nextVersion: V, publishedCommit: C1 });
    return r?.kind === 'same-commit' && SNAPSHOT_EXPECTED_REFUSALS.includes(r.kind) && r.text.includes(C1) && r.text.includes(V);
  });
  await t('a newer candidate passes', () => sameCommitRefusal({ commit: C2, nextVersion: V, publishedCommit: C1 }) === null);
  await t('⛔ a `next` snapshot that records NO commit was not cut by this lane: refused, and NOT an expected kind', () => {
    const r = sameCommitRefusal({ commit: C1, nextVersion: V, publishedCommit: null });
    return r?.kind === 'same-commit-unrecorded' && !SNAPSHOT_EXPECTED_REFUSALS.includes(r.kind) && UNEXPECTED_REFUSALS.includes(r.kind);
  });
  const versionDoc = (status, body) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });
  await t('the version document\'s gitHead is read back', async () => (await readPublishedCommit('@o/a', V, { fetchImpl: versionDoc(200, { name: '@o/a', version: V, gitHead: C1 }) })) === C1);
  await t('a document recording no commit (or not a 40-hex one) reads as null, never as a guess', async () => (await readPublishedCommit('@o/a', V, { fetchImpl: versionDoc(200, { name: '@o/a', version: V }) })) === null && (await readPublishedCommit('@o/a', V, { fetchImpl: versionDoc(200, { version: V, gitHead: 'abc' }) })) === null);
  await t('a version the dist-tag names but the registry will not serve (404), or another version\'s document, is unreadable', async () => {
    const unreadable = async (impl) => {
      try {
        await readPublishedCommit('@o/a', V, { fetchImpl: impl });
        return false;
      } catch (err) {
        return err instanceof RegistryUnreadable;
      }
    };
    return (await unreadable(versionDoc(404, {}))) && (await unreadable(versionDoc(200, { version: '18.4.0-next.20261105.1', gitHead: C1 })));
  });
  // The whole preflight on this repository's real group, every member published,
  // `next` on the anchor at the snapshot, the version document stubbed.
  const nextAt = (next) => async () => ({ distTags: { latest: '18.3.0', next }, versions: 2 });
  const quietPre = () => ({ atCommit: null, atMain: null });
  await t('⭐ preflight --commit with the candidate on `next` refuses same-commit, and records what it read', async () => {
    const r = await preflight({ read: nextAt(V), readCommit: async () => C1, readPre: quietPre, commit: C1 });
    return !r.ok && r.refusals.length === 1 && r.refusals[0].kind === 'same-commit' && r.next.version === V && r.next.commit === C1 && r.commit === C1;
  });
  await t('a newer candidate passes; without --commit the version document is never read; a stable `next`\'s document is never read', async () => {
    let reads = 0;
    const counting = async () => {
      reads += 1;
      return C1;
    };
    const newer = await preflight({ read: nextAt(V), readCommit: counting, readPre: quietPre, commit: C2 });
    const noCommit = await preflight({ read: nextAt(V), readCommit: counting, readPre: quietPre });
    const stable = await preflight({ read: nextAt('18.3.0'), readCommit: counting, readStableCommit: () => ({ carries: '18.3.0', commit: C2 }), readPre: quietPre, commit: C1 });
    return newer.ok && reads === 1 && noCommit.ok && stable.ok && reads === 1;
  });
  await t('a version document the registry would not answer is UNREAD (NOT MEASURED), never a pass and never a refusal', async () => {
    const r = await preflight({
      read: nextAt(V),
      readCommit: async () => {
        throw new RegistryUnreadable('HTTP 503');
      },
      readPre: quietPre,
      commit: C1,
    });
    return !r.ok && r.refusals.length === 0 && r.unread.length === 1 && r.unread[0].includes(ANCHOR_PACKAGE) && r.unread[0].includes('503');
  });

  // The day of a stable release: `next` is the stable version. The version
  // commit is read from git, here on a scratch history: 18.2.0, 18.3.0's version
  // commit, one landing after it.
  await t('⭐ a stable `next` and the candidate it was published from: the expected refusal `same-commit`; a later candidate passes', () => {
    const r = sameCommitRefusal({ commit: C1, nextVersion: '18.3.0', publishedCommit: C1 });
    return r?.kind === 'same-commit' && r.text.includes(C1) && r.text.includes('18.3.0') && sameCommitRefusal({ commit: C2, nextVersion: '18.3.0', publishedCommit: C1 }) === null;
  });
  const history = mkdtempSync(join(tmpdir(), 'snapshot-next-stable-'));
  try {
    const repo = join(history, 'full');
    mkdirSync(join(repo, 'packages/cli'), { recursive: true });
    const git = (...args) => run('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: repo });
    const land = (path, text) => {
      writeFileSync(join(repo, path), text);
      git('add', '-A');
      git('commit', '-qm', path);
      return git('rev-parse', 'HEAD').stdout.trim();
    };
    git('init', '-q', '-b', 'main');
    const before = land('packages/cli/package.json', '{"version":"18.2.0"}\n');
    const released = land('packages/cli/package.json', '{"version":"18.3.0"}\n');
    const later = land('a', '1\n');
    // The group is this repository's; only the history is the scratch one's.
    const onDay = (commit, root = repo) => preflight({ read: nextAt('18.3.0'), readCommit: async () => C1, readStableCommit: (q) => stableCommitFor({ ...q, root }), readPre: quietPre, commit });
    await t('the version commit is read from the candidate\'s history; a candidate carrying another version answers null and the version it carries', () => {
      const read = (commit) => JSON.stringify(stableCommitFor({ root: repo, commit, version: '18.3.0' }));
      const same = JSON.stringify({ carries: '18.3.0', commit: released });
      return read(released) === same && read(later) === same && read(before) === JSON.stringify({ carries: '18.2.0', commit: null });
    });
    await t('⭐ preflight on the day of a stable release: a quiet skip on the schedule, loud on a dispatch', async () => {
      const r = await onDay(released);
      const verdict = (quietSkip) => proposalVerdict({ refusals: r.refusals, unread: r.unread, quietSkip });
      return !r.ok && r.refusals.length === 1 && r.refusals[0].kind === 'same-commit' && r.unread.length === 0 && r.next.commit === released && verdict(true).exit === 0 && verdict(true).outputs.refusal === 'same-commit' && verdict(false).exit === EXIT_FINDINGS;
    });
    await t('a later commit is not the published one: no skip, the dry run judges it', async () => (await onDay(later)).ok);
    await t('⛔ a commit from before the release would move `next` backwards: refused as `behind-stable`, quiet on the schedule, loud on a dispatch, and the card files on neither', async () => {
      const r = await onDay(before);
      const verdict = (quietSkip) => proposalVerdict({ refusals: r.refusals, unread: r.unread, quietSkip });
      const named = [true, false].every((quietSkip) => {
        const o = verdict(quietSkip).outputs;
        return o.refusal === 'behind-stable' && o.reason.includes('18.2.0') && o.reason.includes('18.3.0');
      });
      return !r.ok && r.refusals.length === 1 && r.refusals[0].kind === 'behind-stable' && r.unread.length === 0 && named && verdict(true).verdict === 'skipped' && verdict(true).exit === 0 && verdict(false).verdict === 'refused-expected' && verdict(false).exit === EXIT_FINDINGS;
    });
    await t('⭐ a stable release that could not move `next` is judged as if it had: its version commit is a quiet skip, an older one refused, a later one passes', async () => {
      const left = (commit) => preflight({ read: nextAt('18.3.0-next.20261105.1'), readCommit: async () => C1, readStableCommit: (q) => stableCommitFor({ ...q, root: repo }), readPre: quietPre, commit });
      const [same, older, newer] = [await left(released), await left(before), await left(later)];
      return same.refusals.map((f) => f.kind).join() === 'same-commit' && same.next.version === '18.3.0-next.20261105.1' && same.next.judged === '18.3.0' && older.refusals.map((f) => f.kind).join() === 'behind-stable' && newer.ok && releaseToJudge({ next: null, latest: '18.3.0' }) === null && releaseToJudge({ next: '18.4.0-next.2', latest: '18.3.0' }) === '18.4.0-next.2';
    });
    await t('a snapshot on `next` is judged by its recorded commit alone: the same older commit passes, and git is not read', async () => {
      const r = await preflight({ read: nextAt(V), readCommit: async () => C1, readStableCommit: () => { throw new Error('read'); }, readPre: quietPre, commit: before });
      return r.ok && r.next.commit === C1;
    });
    await t('behind is by version order, not by text: 18.9.0 is behind 18.10.0, and 18.10.0 is not behind 18.9.0', () => behindStableRefusal({ commit: C1, nextVersion: '18.10.0', carries: '18.9.0' })?.kind === 'behind-stable' && behindStableRefusal({ commit: C1, nextVersion: '18.9.0', carries: '18.10.0' }) === null);
    await t('⛔ a shallow clone answers no version commit: NOT MEASURED on the schedule, never a quiet skip', async () => {
      const shallow = join(history, 'shallow');
      if (git('clone', '-q', '--depth', '1', `file://${repo}`, shallow).status !== 0) return false;
      const r = await onDay(later, shallow);
      const v = proposalVerdict({ refusals: r.refusals, unread: r.unread, quietSkip: true });
      return r.refusals.length === 0 && r.unread.length === 1 && /shallow/.test(r.unread[0]) && v.exit === EXIT_PREREQUISITE_NOT_MET && !('refusal' in v.outputs);
    });
  } finally {
    rmSync(history, { recursive: true, force: true });
  }
  await t('⛔ the default reader is git\'s: a candidate this clone does not have is NOT MEASURED, never a pass', async () => {
    const r = await preflight({ read: nextAt('18.3.0'), readPre: quietPre, commit: C1 });
    const v = proposalVerdict({ refusals: r.refusals, unread: r.unread, quietSkip: true });
    return !r.ok && r.refusals.length === 0 && r.unread.length === 1 && v.exit === EXIT_PREREQUISITE_NOT_MET && !('refusal' in v.outputs);
  });
  await t('an RC cycle\'s `next` reads neither npm nor git', async () => {
    const never = () => {
      throw new Error('read');
    };
    return (await preflight({ read: nextAt('18.4.0-next.2'), readCommit: never, readStableCommit: never, readPre: quietPre, commit: C1 })).ok;
  });

  battery('the stable lane: a waiting stable prompt or a running stable publish refuses, read as the sweep reads');
  const publishJob = (status, version = '18.4.0') => ({ name: `Publish ${version} to npm (awaiting approval)`, status });
  const stableRun = (id, over = {}) => ({ id, event: 'push', status: 'waiting', jobs: [publishJob('waiting')], ...over });
  const judgeLane = (runs) => judgeStableLane({ runs, currentRunId: '200' });
  await t('⭐ a stable prompt waiting at approval is the expected refusal `stable-lane`, naming the version and the run', () => {
    const r = judgeLane([stableRun('100')]);
    return r.refusals.length === 1 && r.refusals[0].kind === 'stable-lane' && SNAPSHOT_EXPECTED_REFUSALS.includes('stable-lane') && /waiting at approval/.test(r.refusals[0].text) && r.refusals[0].text.includes('18.4.0') && r.refusals[0].text.includes('run 100') && r.unread.length === 0;
  });
  await t('⭐ a stable publish running (the job past the environment) refuses too', () => {
    const r = judgeLane([stableRun('100', { status: 'in_progress', jobs: [publishJob('in_progress')] })]);
    return r.refusals.length === 1 && /stable publish is running/.test(r.refusals[0].text);
  });
  await t('a publish job completed inside a run still running (its docker job behind it) is settled: no refusal', () => judgeLane([stableRun('100', { status: 'in_progress', jobs: [publishJob('completed'), { name: 'Docker image / build', status: 'in_progress' }] })]).refusals.length === 0);
  await t('the calling run and a completed run are passed over', () => judgeLane([stableRun('200'), stableRun('100', { status: 'completed', jobs: null })]).refusals.length === 0);
  const snapJobs = (status, mode = 'awaiting approval') => [stableRun('100', { event: 'workflow_dispatch', status: 'in_progress', jobs: [{ name: `Snapshot next of main 0123456789ab (${mode})`, status }] })];
  await t('⭐ another run\'s snapshot job running is the expected refusal `snapshot-running`, in either publish mode, naming the run (2026-12-29)', () => ['awaiting approval', 'automatic'].every((mode) => {
    const r = judgeLane(snapJobs('in_progress', mode));
    return r.refusals.length === 1 && r.refusals[0].kind === 'snapshot-running' && SNAPSHOT_EXPECTED_REFUSALS.includes('snapshot-running') && r.refusals[0].text.includes('run 100') && r.unread.length === 0;
  }));
  await t('a snapshot job that has not started (waiting for its approval, behind another in the group, no runner yet) or has completed refuses nothing', () => ['waiting', 'pending', 'queued', 'requested', 'completed'].every((status) => {
    const r = judgeLane(snapJobs(status));
    return r.refusals.length === 0 && r.unread.length === 0;
  }));
  await t('⛔ a snapshot job whose status is not a documented one is UNREAD, never clear', () => {
    const r = judgeLane(snapJobs('held'));
    return r.refusals.length === 0 && r.unread.length === 1 && /held/.test(r.unread[0]);
  });
  await t('the snapshot lane\'s own waiting prompt is not a stable prompt', () => judgeLane([stableRun('100', { event: 'schedule', jobs: [{ name: 'Snapshot next of main 0123456789ab (awaiting approval)', status: 'waiting' }] })]).refusals.length === 0);
  await t('⛔ a run in flight whose jobs were not read is UNREAD, never clear', () => {
    const r = judgeLane([stableRun('100', { status: 'in_progress', jobs: null })]);
    return r.refusals.length === 0 && r.unread.length === 1 && /not read/.test(r.unread[0]);
  });
  // The live path, with the stable sweep's readers over a stubbed Actions API.
  // `counts[status]` is that filter's `total_count`, read by read, its last
  // value repeating; absent, the count is what the page lists. `walkRows` is
  // page 1 of the UNFILTERED list the walk behind a short page reads, each
  // `{ id, status }` (later pages empty).
  const laneHttp = ({ waiting = [], inProgress = [], queued = [], pushes = {}, runs = {}, fail = null, counts = {}, walkRows = [] }) => {
    const seen = [];
    const reads = {};
    const http = async (method, path) => {
      seen.push({ method, path });
      if (method !== 'GET') throw new Error(`the stable lane must never ${method}`);
      if (fail && fail.test(path)) return { status: 502, body: 'bad gateway' };
      const list = (ids, status = null) => {
        const n = status ? (reads[status] = (reads[status] ?? 0) + 1) : 0;
        const total = status && counts[status] ? counts[status][Math.min(n, counts[status].length) - 1] : ids.length;
        return { status: 200, body: { total_count: total, workflow_runs: ids.map((id) => ({ id, event: runs[id]?.event ?? 'push', created_at: '2026-11-05T00:00:00Z' })) } };
      };
      if (/\/runs\?status=waiting/.test(path)) return list(waiting);
      if (/\/runs\?status=in_progress/.test(path)) return list(inProgress, 'in_progress');
      if (/\/runs\?status=queued/.test(path)) return list(queued, 'queued');
      const walkPage = /\/workflows\/[^/]+\/runs\?per_page=\d+&page=(\d+)/.exec(path);
      if (walkPage) {
        const rows = walkPage[1] === '1' ? walkRows.map((w) => ({ ...w, event: runs[w.id]?.event ?? 'push', created_at: '2026-11-14T00:00:00Z' })) : [];
        return { status: 200, body: { total_count: rows.length, workflow_runs: rows } };
      }
      const sha = /\/runs\?head_sha=([0-9a-f]+)/.exec(path);
      if (sha) return list(pushes[sha[1]] ?? []);
      const m = /\/actions\/runs\/(\d+)(\/jobs|\/pending_deployments)?/.exec(path);
      if (!m || !runs[m[1]]) return { status: 404, body: {} };
      const r = runs[m[1]];
      if (m[2] === '/jobs') return { status: 200, body: { jobs: r.jobs ?? [] } };
      if (m[2] === '/pending_deployments') return { status: 200, body: (r.environments ?? []).map((name) => ({ environment: { name } })) };
      return { status: 200, body: { id: Number(m[1]), event: r.event, status: r.status, head_sha: r.headSha ?? C1 } };
    };
    return { seen, http, reads };
  };
  const laneEnv = { GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '200', GITHUB_TOKEN: 't' };
  const walk = [{ versionCommit: C1, version: '18.4.0', tips: [C1, C2] }];
  const current = { event: 'schedule', status: 'in_progress', jobs: [{ name: 'Snapshot next preflight', status: 'in_progress' }] };
  // Hermetic in time: every lane case passes LANE_NOW, so the readers' bounds
  // (the waiting read-back's WAITING_READ_BACK_DAYS, the walk's RUN_WALK_DAYS)
  // are judged against the fixtures' own dates (`laneHttp` dates its runs
  // 2026-11-05 and its walk rows 2026-11-14), never against the wall clock.
  // Each case is registered through `laneT`, and the pin after the last one
  // re-runs them all with the wall clock at 2030: a case reading `Date.now()`
  // sees every fixture date expired there, and the pin names it.
  const LANE_NOW = Date.parse('2026-11-15T00:00:00Z');
  const laneCases = [];
  const laneT = (label, fn) => {
    laneCases.push([label, fn]);
    return t(label, fn);
  };
  const lane = (s) => stableLane({ workflow: 'release.yml', env: laneEnv, http: s.http, sleep: async () => {}, versionCommits: walk, now: LANE_NOW });
  await laneT('⭐ live: a stable prompt the waiting filter OMITS is still found through the version commit\'s push run (the sweep\'s second reading) and refuses', async () => {
    const s = laneHttp({ inProgress: [200], pushes: { [C1]: [100] }, runs: { 100: { event: 'push', status: 'waiting', jobs: [publishJob('waiting')], environments: ['release'] }, 200: current } });
    const r = await lane(s);
    return r.refusals.length === 1 && r.refusals[0].kind === 'stable-lane' && r.unread.length === 0 && s.seen.every((x) => x.method === 'GET');
  });
  await laneT('live: a stable publish in progress is found through the in_progress filter and refuses; the calling run is passed over', async () => {
    const s = laneHttp({ inProgress: [150, 200], runs: { 150: { event: 'push', status: 'in_progress', jobs: [publishJob('in_progress')] }, 200: current } });
    const r = await lane(s);
    return r.refusals.length === 1 && /running/.test(r.refusals[0].text) && r.read.runs.some((x) => x.id === '150');
  });
  await laneT('⭐ live: a snapshot another run publishes is found through the in_progress filter: a quiet skip on the schedule, loud on a dispatch', async () => {
    const s = laneHttp({ inProgress: [170, 200], runs: { 170: { event: 'workflow_dispatch', status: 'in_progress', jobs: [{ name: 'Snapshot next of main 0123456789ab (awaiting approval)', status: 'in_progress' }] }, 200: current } });
    const r = await lane(s);
    const verdict = (quietSkip) => proposalVerdict({ refusals: r.refusals, unread: r.unread, quietSkip });
    return verdict(true).verdict === 'skipped' && verdict(true).outputs.refusal === 'snapshot-running' && verdict(false).verdict === 'refused-expected' && verdict(false).exit === EXIT_FINDINGS;
  });
  await laneT('live: nothing waiting and nothing running is a pass (no refusal, nothing unread)', async () => {
    const s = laneHttp({ inProgress: [200], runs: { 200: current } });
    const r = await lane(s);
    return r.refusals.length === 0 && r.unread.length === 0;
  });
  await laneT('⛔ live: a listing still answering 5xx after the retries THROWS (NOT MEASURED) -- never "clear"', async () => {
    const s = laneHttp({ inProgress: [200], runs: { 200: current }, fail: /status=waiting/ });
    try {
      await lane(s);
      return false;
    } catch (err) {
      return err instanceof TransientReadFailure;
    }
  });
  // Run 42938356503 at 01:24Z: `?status=in_progress` counted 2 over a page
  // listing the calling run alone, the only release.yml run in progress.
  await laneT('⭐ live: the 01:24Z reading -- the in_progress count above a page listing the calling run alone, whole on the re-read -> a pass, read twice', async () => {
    const s = laneHttp({ inProgress: [200], counts: { in_progress: [2, 1] }, runs: { 200: current } });
    const r = await lane(s);
    return r.refusals.length === 0 && r.unread.length === 0 && s.reads.in_progress === 2;
  });
  // Run 43540146973 at 01:24:46Z, 11-14: the count stayed at 2 over the
  // calling run alone through every re-read, while no other release.yml run
  // was alive. The walk behind the short page is what tells the two apart.
  const walked = (s) => s.seen.filter((x) => /[?&]page=\d/.test(x.path)).length;
  await laneT('⭐ live: the 11-14 reading -- a count still above the calling run alone after every re-read, and a walk listing no other run in progress -> a pass, with the proof on the readings line', async () => {
    const s = laneHttp({ inProgress: [200], counts: { in_progress: [2] }, runs: { 200: current, 90: { event: 'push', status: 'completed' } }, walkRows: [{ id: 200, status: 'in_progress' }, { id: 90, status: 'completed' }] });
    const r = await lane(s);
    return r.refusals.length === 0 && r.unread.length === 0 && s.reads.in_progress === 3 && walked(s) === 1 &&
      /count 2 over page 1 names no run: the walk of 2 runs back to \S+ \(the start of history, 1 page\) found none other/.test(r.read.readings);
  });
  await laneT('⛔ live: a count above the page whose walk finds a run in progress the rows left out -> that run is read with its jobs, and its stable publish refuses', async () => {
    const s = laneHttp({ inProgress: [200], counts: { in_progress: [2] }, runs: { 200: current, 160: { event: 'workflow_dispatch', status: 'in_progress', jobs: [publishJob('in_progress')] } }, walkRows: [{ id: 160, status: 'in_progress' }, { id: 200, status: 'in_progress' }] });
    const r = await lane(s);
    return r.refusals.length === 1 && /stable publish is running/.test(r.refusals[0].text) && r.refusals[0].text.includes('run 160') &&
      s.seen.some((x) => /\/runs\/160\/jobs/.test(x.path)) && /found 1 more in in_progress \[160\], whose row lagged the filter/.test(r.read.readings);
  });
  await laneT('⛔ live: a count above the page whose walk cannot be read THROWS (NOT MEASURED) -- never "clear"', async () => {
    const s = laneHttp({ inProgress: [200], counts: { in_progress: [2] }, runs: { 200: current }, fail: /[?&]page=1(&|$)/ });
    try {
      await lane(s);
      return false;
    } catch (err) {
      return s.reads.in_progress === 3 && /the walk of the unfiltered run list, page 1/.test(err.message);
    }
  });
  await laneT('⛔ live: an older version commit\'s push run in flight, found by the waiting reader alone -> its jobs are read here, and its stable publish refuses (never merged as a run holding no job)', async () => {
    const C3 = 'c'.repeat(40);
    const older = [...walk, { versionCommit: C3, version: '18.3.0', tips: [C3] }];
    const s = laneHttp({ inProgress: [200], pushes: { [C3]: [140] }, runs: { 200: current, 140: { event: 'push', status: 'in_progress', jobs: [publishJob('in_progress', '18.3.0')] } } });
    const r = await stableLane({ workflow: 'release.yml', env: laneEnv, http: s.http, sleep: async () => {}, versionCommits: older, now: LANE_NOW });
    return r.refusals.length === 1 && /stable publish is running/.test(r.refusals[0].text) && r.refusals[0].text.includes('18.3.0') &&
      s.seen.filter((x) => /\/runs\/140\/jobs/.test(x.path)).length === 1 && /jobs read for the waiting reader's in-flight run\(s\) 140/.test(r.read.readings);
  });
  await laneT('⛔ live: a total_count that is no number THROWS (NOT MEASURED) on the first read, never re-read', async () => {
    const s = laneHttp({ inProgress: [200], counts: { in_progress: ['1'] }, runs: { 200: current } });
    try {
      await lane(s);
      return false;
    } catch (err) {
      return !(err instanceof TransientReadFailure) && s.reads.in_progress === 1;
    }
  });

  await t(`⛔ every live lane case (${laneCases.length}) holds with the wall clock at 2030: no case reads Date.now(), so no fixture date can expire`, async () => {
    const realNow = Date.now;
    const skew = Date.parse('2030-01-01T00:00:00Z') - realNow();
    const red = [];
    Date.now = () => realNow() + skew;
    try {
      for (const [label, fn] of laneCases) {
        let ok = false;
        try {
          ok = (await fn()) === true;
        } catch {
          ok = false;
        }
        if (!ok) red.push(label);
      }
    } finally {
      Date.now = realNow;
    }
    if (red.length > 0) throw new Error(`red at 2030: ${red.join(' | ')}`);
    return laneCases.length > 0;
  });

  battery('the quiet skip: each expected kind skips on the schedule and refuses loudly on a dispatch; the unexpected stay red');
  const kinds = [...SNAPSHOT_EXPECTED_REFUSALS];
  await t('the seven expected kinds are the ruled seven, and no unexpected kind is among them', () => kinds.sort().join() === ['same-commit', 'rc-cycle', 'debut', 'no-green-commit', 'stable-lane', 'snapshot-running', 'behind-stable'].sort().join() && UNEXPECTED_REFUSALS.every((k) => !kinds.includes(k)));
  for (const kind of SNAPSHOT_EXPECTED_REFUSALS) {
    await t(`⭐ ${kind} on the schedule: exit 0, refusal=${kind}, the reason recorded -- green, nothing queued`, () => {
      const v = proposalVerdict({ refusals: [{ kind, text: `because ${kind}` }], quietSkip: true });
      return v.verdict === 'skipped' && v.exit === 0 && v.outputs.refusal === kind && v.outputs.reason === `because ${kind}`;
    });
  }
  await t('⭐ the same seven on a dispatch: exit EXIT_FINDINGS, the same outputs -- today\'s loud refusal', () => kinds.every((kind) => {
    const v = proposalVerdict({ refusals: [{ kind, text: 'x' }], quietSkip: false });
    return v.verdict === 'refused-expected' && v.exit === EXIT_FINDINGS && v.outputs.refusal === kind;
  }));
  await t('a pass records nothing and exits 0', () => {
    const v = proposalVerdict({ refusals: [], unread: [] });
    return v.verdict === 'pass' && v.exit === 0 && Object.keys(v.outputs).length === 0;
  });
  await t('⛔ an unexpected kind (the group, an unrecorded snapshot, a guard problem) is red on either start, with `reason` and NO `refusal`', () => [...UNEXPECTED_REFUSALS, 'guard'].every((kind) => [true, false].every((quietSkip) => {
    const v = proposalVerdict({ refusals: [{ kind, text: 'x' }], quietSkip });
    return v.verdict === 'refused' && v.exit === EXIT_FINDINGS && !('refusal' in v.outputs) && v.outputs.reason === 'x';
  })));
  await t('⛔ an expected refusal beside something UNREAD does not skip: red, reason only', () => {
    const v = proposalVerdict({ refusals: [{ kind: 'debut', text: 'd' }], unread: ['npm 503'], quietSkip: true });
    return v.verdict === 'refused' && v.exit === EXIT_FINDINGS && !('refusal' in v.outputs) && v.outputs.reason === 'd | NOT MEASURED -- npm 503';
  });
  await t('⛔ nothing refused but something unread is NOT MEASURED: exit 3, reason only, on either start', () => [true, false].every((quietSkip) => {
    const v = proposalVerdict({ refusals: [], unread: ['npm 503'], quietSkip });
    return v.verdict === 'not-measured' && v.exit === EXIT_PREREQUISITE_NOT_MET && !('refusal' in v.outputs) && /NOT MEASURED/.test(v.outputs.reason);
  }));
  await t('two expected refusals skip as one: the first kind, both reasons joined', () => {
    const v = proposalVerdict({ refusals: [{ kind: 'rc-cycle', text: 'a\nb' }, { kind: 'debut', text: 'c' }], quietSkip: true });
    return v.verdict === 'skipped' && v.outputs.refusal === 'rc-cycle' && v.outputs.reason === 'a b | c';
  });
  await t('$GITHUB_OUTPUT: one line per output in one append, newlines flattened; nothing without the file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'snapshot-next-out-'));
    try {
      const file = join(dir, 'out');
      writeFileSync(file, 'commit=abc\n');
      const wrote = writeStepOutputs({ refusal: 'debut', reason: 'line one\nline two' }, { GITHUB_OUTPUT: file });
      return wrote && readFileSync(file, 'utf8') === 'commit=abc\nrefusal=debut\nreason=line one line two\n' && writeStepOutputs({ reason: 'x' }, {}) === false && writeStepOutputs({}, { GITHUB_OUTPUT: file }) === false;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  await t('the CLI refuses a malformed --commit, a record-commit without one and a stable-lane without --workflow before reading anything (exit 3)', async () => {
    const muted = console.error;
    console.error = () => {};
    try {
      return (await main(['preflight', '--commit', 'nothex'])) === EXIT_PREREQUISITE_NOT_MET && (await main(['record-commit'])) === EXIT_PREREQUISITE_NOT_MET && (await main(['stable-lane'])) === EXIT_PREREQUISITE_NOT_MET;
    } finally {
      console.error = muted;
    }
  });

  battery('record-commit: gitHead into every manifest, read back by the guard');
  {
    const box = mkdtempSync(join(tmpdir(), 'snapshot-next-record-'));
    try {
      const dirs = ['a', 'b'].map((n) => {
        mkdirSync(join(box, n));
        writeFileSync(join(box, n, 'package.json'), `${JSON.stringify({ name: `@o/${n}`, version: V }, null, 2)}\n`);
        return { name: `@o/${n}`, dir: join(box, n) };
      });
      await t('⭐ gitHead is written into every publishable manifest, and the count answered', () => recordCommit({ root: box, commit: C1, publishable: dirs }) === 2 && dirs.every((d) => readJson(join(d.dir, 'package.json')).gitHead === C1));
      await t('a second run overwrites (the version step may have run again)', () => recordCommit({ root: box, commit: C2, publishable: dirs }) === 2 && dirs.every((d) => readJson(join(d.dir, 'package.json')).gitHead === C2));
      await t('anything but a 40-hex commit is refused before any write', () => {
        try {
          recordCommit({ root: box, commit: 'HEAD', publishable: dirs });
          return false;
        } catch (err) {
          return /40 hex/.test(err.message) && dirs.every((d) => readJson(join(d.dir, 'package.json')).gitHead === C2);
        }
      });
    } finally {
      rmSync(box, { recursive: true, force: true });
    }
  }
  await t('the packed manifest: the recorded commit passes, a missing or other gitHead refuses, and without --commit it is not judged', () => {
    const packed = (gitHead) => packedManifestProblems({ name: FIXED[0], version: V, ...(gitHead ? { gitHead } : {}) }, { name: FIXED[0], version: V, fixedNames: FIXED, commit: C1 }).problems;
    return packed(C1).length === 0 && packed(null).length === 1 && packed(C2).length === 1 && /record-commit/.test(packed(null)[0]) && packedManifestProblems({ name: FIXED[0], version: V }, { name: FIXED[0], version: V, fixedNames: FIXED }).problems.length === 0;
  });

  battery('dry-run: a version npm has already, beside a running snapshot and without one');
  {
    const taken = { taken: true, problems: takenVersionProblems({ a: on('18.4.0-next.20261229.1'), b: null }, '18.4.0-next.20261229.1') };
    const beside = (status) => async () => judgeLane(snapJobs(status));
    const verdictOf = async (report, readLane, quietSkip = true) => {
      const r = await guardRefusals({ report, readLane });
      return proposalVerdict({ ...r, quietSkip });
    };
    await t('⭐ with the other run\'s snapshot job running: a quiet skip on the schedule, loud on a dispatch, naming the run and npm\'s answer', async () => {
      const quiet = await verdictOf(taken, beside('in_progress'));
      const loud = await verdictOf(taken, beside('in_progress'), false);
      return quiet.verdict === 'skipped' && quiet.outputs.refusal === 'snapshot-running' && /run 100/.test(quiet.outputs.reason) && /already on npm for 1 of 2/.test(quiet.outputs.reason) && loud.verdict === 'refused-expected' && loud.exit === EXIT_FINDINGS;
    });
    await t('⛔ with no snapshot job running (none, waiting, completed), or no reading of the runs at all: an unexpected refusal, red, and the card files', async () => {
      const all = await Promise.all([async () => ({ refusals: [], unread: [] }), beside('waiting'), beside('completed'), null].map((read) => verdictOf(taken, read)));
      return all.every((v) => v.verdict === 'refused' && v.exit === EXIT_FINDINGS && !('refusal' in v.outputs));
    });
    await t('⛔ a stable publish running does not excuse it, and a reading that fails is reported beside it: both red', async () => {
      const stable = await verdictOf(taken, async () => judgeLane([stableRun('100', { status: 'in_progress', jobs: [publishJob('in_progress')] })]));
      const failed = await verdictOf(taken, async () => { throw new Error('502'); });
      return stable.verdict === 'refused' && failed.verdict === 'refused' && /NOT MEASURED/.test(failed.outputs.reason) && /already on npm/.test(failed.outputs.reason);
    });
    await t('⛔ any other guard problem never asks, and stays red beside a running snapshot', async () => {
      let asked = 0;
      const v = await verdictOf({ taken: false, problems: ['x'] }, async () => { asked += 1; return judgeLane(snapJobs('in_progress')); });
      return v.verdict === 'refused' && asked === 0;
    });
  }

  battery('dry-run: every early return records its reason');
  // A scratch repository stands in for the tree; the preflight is stubbed to a
  // pass so only the early returns speak. Each writes `reason=` the way the
  // catch path does, so the card never reads "no reason was recorded".
  {
    const box = mkdtempSync(join(tmpdir(), 'snapshot-next-dry-'));
    const out = join(box, 'out.txt');
    const tree = join(box, 'tree');
    mkdirSync(tree);
    const git = (...args) => run('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: tree });
    git('init', '-q', '-b', 'main');
    writeFileSync(join(tree, 'a'), '1\n');
    git('add', 'a');
    git('commit', '-qm', 'c');
    const passPre = async () => ({ ok: true, members: 0, refusals: [], unread: [], next: { anchor: 'x', version: null, commit: null } });
    const drive = (over) => dryRun({ root: tree, pre: passPre, name: async () => ({ date: '20261106', number: 1 }), env: { GITHUB_OUTPUT: out }, ...over });
    const recorded = () => (existsSync(out) ? readFileSync(out, 'utf8') : '');
    const mutedLog = console.log;
    const mutedErr = console.error;
    console.log = () => {};
    console.error = () => {};
    try {
      await t('a dirty tree exits 3 and records the reason', async () => {
        writeFileSync(join(tree, 'a'), '2\n');
        const exit = await drive({});
        git('checkout', '--', 'a');
        return exit === EXIT_PREREQUISITE_NOT_MET && /^reason=snapshot dry run NOT MEASURED -- the working tree is not clean \(1 path\(s\): M a\)/m.test(recorded());
      });
      await t('a missing changeset binary exits 3 and records the reason', async () => {
        rmSync(out, { force: true });
        const exit = await drive({ hasChangeset: () => false });
        return exit === EXIT_PREREQUISITE_NOT_MET && /^reason=snapshot dry run NOT MEASURED -- node_modules\/\.bin\/changeset is missing/m.test(recorded());
      });
      await t('a version step that fails exits 1, records the reason, and leaves the tree as it was', async () => {
        rmSync(out, { force: true });
        const exit = await drive({ hasChangeset: () => true });
        return exit === EXIT_FINDINGS && new RegExp(`^reason=snapshot dry run refused -- \`${VERSION_COMMAND}\` failed`, 'm').test(recorded()) && treeState(tree).length === 0;
      });
    } finally {
      console.log = mutedLog;
      console.error = mutedErr;
      rmSync(box, { recursive: true, force: true });
    }
  }

  battery('release.yml: the snapshot wiring');
  const yml = readFileSync(RELEASE_WORKFLOW, 'utf8');
  const sh = readFileSync(PUBLISH_SCRIPT, 'utf8');
  // The publish script's code line (its header comments spell the command too).
  const PUBLISH_LINE_RE = /\nchangeset publish --tag next --no-git-tag \|\| publish_status=\$\?\n/;
  const fires = (mutated, needle) => mutated !== yml && snapshotWiring(mutated, sh).some((f) => f.includes(needle));
  const firesSh = (mutated, needle) => mutated !== sh && snapshotWiring(yml, mutated).some((f) => f.includes(needle));
  await t('the checked-in release.yml and publish script hold', () => {
    const f = snapshotWiring(yml, sh);
    if (f.length) failures.push(...f.map((x) => `  wiring: ${x}`));
    return f.length === 0;
  });
  await t('the approval-screen name renders outside PUBLISH_JOB_NAME', () => !PUBLISH_JOB_NAME.test('Snapshot next of main 0123456789ab (awaiting approval)') && PUBLISH_JOB_NAME.test('Publish 18.3.0 to npm (awaiting approval)'));
  await t('a snapshot job named like a stable prompt is refused', () => fires(yml.replace(/(\n {2}snapshot-next:\n(?: {4}#[^\n]*\n)*) {4}name: [^\n]*/, '$1    name: Publish ${{ needs.snapshot-next-preflight.outputs.commit-short }} to npm (awaiting approval)'), 'stable prompt shape'));
  await t('a snapshot job without its environment, or with one that leaves release on anything but `automatic`, is refused', () =>
    fires(yml.replace(`    ${ENVIRONMENT_LINE}\n`, ''), 'environment: release') &&
    fires(yml.replace(ENVIRONMENT_LINE, `environment: ${NEXT_ENVIRONMENT}`), 'environment: release') &&
    fires(yml.replace(ENVIRONMENT_LINE, ENVIRONMENT_LINE.replace("== 'automatic' && 'npm-next' || 'release'", "== 'approval' && 'release' || 'npm-next'")), 'environment: release'));
  await t('a job name that hides the approval, or an approval that hides the automatic mode, is refused', () => fires(yml.replace(SNAPSHOT_NAME_LINE, SNAPSHOT_NAME_LINE.replace("'(awaiting approval)'", "'(automatic)'")), 'waits for an approval'));
  const inSnapshot = (from, to) => {
    const at = yml.indexOf(`\n  ${SNAPSHOT_JOB}:\n`);
    return yml.slice(0, at) + yml.slice(at).replace(from, to);
  };
  const PUBLISH_RUN = `        run: ${PUBLISH_SCRIPT_CALL}\n`;
  const publishBlock = (...lines) => `        run: |\n${[...lines].map((line) => `          ${line}\n`).join('')}`;
  await t('⭐ a secret anywhere in the snapshot job is refused: in the publish step, in another step, in the job env, under another name', () =>
    ['NPM_TOKEN: ${{ secrets.NPM_TOKEN }}', "NPM_TOKEN: ${{ needs.a.outputs.b != 'automatic' && secrets.NPM_OTHER_TOKEN || '' }}"].every((line) => fires(inSnapshot(PUBLISH_RUN, `        env:\n          ${line}\n${PUBLISH_RUN}`), 'must read no secret')) &&
    fires(inSnapshot('      SNAPSHOT_NEXT_ROOT: ', '      NODE_AUTH_TOKEN: ${{ secrets.ANY }}\n      SNAPSHOT_NEXT_ROOT: '), 'must read no secret') &&
    fires(inSnapshot('        run: pnpm run build\n', '        run: echo "${{ secrets.NPM_TOKEN }}"\n'), 'must read no secret'));
  await t('a snapshot job without `id-token: write`, or with any permission more, is refused', () => fires(inSnapshot('      id-token: write\n', ''), 'cannot publish') && fires(inSnapshot('      id-token: write\n', '      id-token: write\n      packages: write\n'), 'and nothing else'));
  await t('⭐ a job that does not ask npm for every package, asks under a condition or over another environment, or asks once the version is named, is refused', () => {
    const at = yml.indexOf(`\n  ${SNAPSHOT_JOB}:\n`);
    const step = /\n {6}- name: Ask npm whether this job may publish every package\n[^\n]*\n[^\n]*\n[^\n]*\n/.exec(yml.slice(at))[0];
    const moved = inSnapshot(step, '\n').replace(/(\n {2}snapshot-next:\n[\s\S]*?)\n {6}- name: Build\n/, (all, before) => `${before}${step}\n      - name: Build\n`);
    return [inSnapshot(step, '\n'), moved, inSnapshot(step, step.replace('        env:\n', "        if: needs.a.outputs.b == 'automatic'\n        env:\n")), inSnapshot(`PUBLISH_ENVIRONMENT: ${ENVIRONMENT_LINE.replace('environment: ', '')}`, 'PUBLISH_ENVIRONMENT: release'), yml.replace(TRUSTED_CALL, `${TRUSTED_CALL} || true`)].every((text) => fires(text, 'npm is asked for every package'));
  });
  await t('a publish step that gives up the identity, or runs anything beside the publish script, is refused', () => [DROP_IDENTITY, 'true'].every((line) => fires(yml.replace(PUBLISH_RUN, publishBlock(line, PUBLISH_SCRIPT_CALL)), 'and nothing else: it keeps')));
  await t('a guard step that drops the event, the attempt, the switch, a refusal or its output is refused', () => {
    const cond = AUTOMATIC_GUARD[1];
    const at = yml.indexOf(cond);
    const after = (from, to) => yml.slice(0, at) + yml.slice(at).replace(from, to);
    return ["[ \"${EVENT_NAME}\" != 'schedule' ] || ", " || [ \"${RUN_ATTEMPT}\" != '1' ]"].every((part) => cond.includes(part) && fires(yml.replace(cond, cond.replace(part, '')), 'guard step must refuse'))
      && fires(after(AUTOMATIC_GUARD[6], 'if false; then'), 'guard step must refuse') && fires(after('exit 1', 'true'), 'guard step must refuse') && fires(after(AUTOMATIC_GUARD[2], 'true'), 'guard step must refuse');
  });
  await t('a snapshot job that does not hand on the refusal, or a card job that does not read it, is refused', () => fires(yml.replace('      refusal: ${{ steps.guard.outputs.refusal }}\n', ''), 'hand on the guard') && fires(yml.replace(" &&\n        needs.snapshot-next.outputs.refusal == ''", ''), 'its three cases'));
  await t('a guard step reading any of them from elsewhere is refused', () => AUTOMATIC_GUARD_ENV.every((line) => {
    const at = yml.indexOf('      - name: Guard the approved snapshot');
    return fires(yml.slice(0, at) + yml.slice(at).replace(line, line.replace(/: .*/, ": 'true'")), 'guard step must refuse');
  }));
  await t('a preflight that never names the mode, or reads another switch, is refused', () => fires(yml.replace(PUBLISH_MODE_CALL, 'true'), 'after the dry run') && fires(yml.replace(`vars.${AUTOPUBLISH_VARIABLE}`, 'vars.OTHER'), 'the repository variable'));
  await t('an if: under !cancelled() is refused', () => fires(yml.replace(/(\n {2}snapshot-next:[\s\S]*?\n {4}if: >-\n\s*)success\(\) &&/, '$1!cancelled() &&'), 'success() &&'));
  await t('the stable publish group is refused', () => fires(yml.replace('group: release-snapshot-next-', 'group: release-publish-'), 'concurrency group'));
  await t('contents: write is refused', () => fires(yml.replace(/(\n {2}snapshot-next:[\s\S]*?\n {6})contents: read/, '$1contents: write'), 'contents: read'));
  await t('a publish with another tag is refused', () => firesSh(sh.replace(PUBLISH_LINE_RE, '\nchangeset publish --tag latest --no-git-tag || publish_status=$?\n'), 'exactly one publish'));
  await t('a publish that keeps git tags is refused', () => firesSh(sh.replace(PUBLISH_LINE_RE, '\nchangeset publish --tag next || publish_status=$?\n'), 'exactly one publish'));
  await t('a git push in the publish script, or in the job, is refused', () => firesSh(sh.replace(PUBLISH_LINE_RE, `\n${PUBLISH_LINE}\ngit push origin --tags\n`), 'git push') && fires(yml.replace(PUBLISH_RUN, publishBlock(PUBLISH_SCRIPT_CALL, 'git push origin --tags')), 'git push'));
  await t('a publish run inline in the job is refused', () => fires(yml.replace(PUBLISH_RUN, publishBlock(PUBLISH_SCRIPT_CALL, 'changeset publish --tag next --no-git-tag')), 'runs `changeset publish` itself'));
  await t('a guard after the publish is refused', () => fires(yml.replace(`${LANE_TOOLING_CALL} guard`, `${LANE_TOOLING_CALL} gaurd`), 'then the publish'));
  await t('a preflight without the distance-zero gate is refused', () => fires(yml.replace(/(--release-commit "\$commit") --require-distance-zero/, '$1'), '--require-distance-zero'));
  await t('a snapshot job reading inputs.force is refused', () => fires(yml.replace(/(\n {2}snapshot-next:[\s\S]*?\n {4}if: >-\n[^\n]*\n)/, '$1      !inputs.force &&\n'), 'inputs.force'));
  await t('a publish script that starts no npm answer record is refused', () => firesSh(sh.replace(/\nNPM_RECORD_DIR="[^\n]*\n/, '\n'), 'answer record') && firesSh(sh.replace(/\nexport npm_config_logs_dir="\$NPM_RECORD_DIR"\n/, '\n'), 'answer record'));
  await t('a record started before the dist-tooling scan is refused (the scan\'s npm runs would land in it)', () => {
    const rec = sh.match(/\nNPM_RECORD_DIR="[^\n]*\n/)?.[0] ?? '';
    const cut = sh.replace(rec, '\n').replace(/\nif ! node ui\/scripts\/check-published-dist-tooling/, `${rec}if ! node ui/scripts/check-published-dist-tooling`);
    return firesSh(cut, 'after the dist-tooling scan');
  });
  await t('a publish script that never prints npm\'s answers is refused', () => firesSh(sh.replace(/\nnode scripts\/release-verify-npm\.mjs --npm-answers \\\n[^\n]*\n/, '\n'), '--npm-answers'));
  await t('a publish whose exit is not kept (the answers would never print on a failure) is refused', () => firesSh(sh.replace(PUBLISH_LINE_RE, `\n${PUBLISH_COMMAND}\n`), 'exactly one publish') && firesSh(sh.replace(/\nexit "\$publish_status"\n/, '\n'), 'exit with the publish'));
  await t('a preflight in either job without --main-ref is refused', () => fires(yml.replace(`${LANE_TOOLING_CALL} preflight --main-ref refs/remotes/origin/main --commit`, `${LANE_TOOLING_CALL} preflight --commit`), '--main-ref') && fires(yml.replace(`${LANE_TOOLING_CALL} preflight --main-ref refs/remotes/origin/main --commit "$COMMIT" --record`, `${LANE_TOOLING_CALL} preflight --commit "$COMMIT" --record`), '--main-ref'));
  await t('a dry run without --workflow is refused: a snapshot approved while it runs would file the card', () => fires(yml.replace(/(snapshot-next\.mjs"? dry-run --main-ref refs\/remotes\/origin\/main) --workflow release\.yml/, '$1'), '--workflow release.yml'));
  await t('a dry run without --main-ref is refused', () => fires(yml.replace(/(snapshot-next\.mjs"? dry-run) --main-ref refs\/remotes\/origin\/main/, '$1'), '--main-ref'));
  await t('pnpm run version in the lane is refused', () => fires(yml.replace(/changeset version --snapshot next\s*\n/, 'changeset version --snapshot next\n          pnpm run version\n'), 'pnpm run version'));

  battery('the publish mode: automatic only on the schedule, switched on, with settings that hold');
  const GATED = { protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User' }] }, { type: 'branch_policy' }] };
  const MAIN_ONLY = { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }, protection_rules: [{ type: 'branch_policy' }] };
  const HELD = { event: 'schedule', attempt: '1', switchValue: 'true', next: MAIN_ONLY, policies: [{ name: 'main', type: 'branch' }], release: GATED };
  const mode = (over) => judgePublishMode({ ...HELD, ...over });
  const refusedMode = (over, needle) => mode(over).mode === null && mode(over).problems.some((p) => p.includes(needle));
  await t('the schedule, the switch on and settings that hold: automatic', () => mode({}).mode === 'automatic' && mode({ policies: [{ name: 'main' }] }).mode === 'automatic');
  await t('the switch unset, empty, false, 1 or TRUE: approval', () => [undefined, '', 'false', '1', 'TRUE'].every((switchValue) => mode({ switchValue }).mode === 'approval'));
  await t('a dispatch is held for the approval whatever the switch says', () => mode({ event: 'workflow_dispatch' }).mode === 'approval' && mode({ event: 'push' }).mode === 'approval' && mode({ event: '' }).mode === 'approval');
  await t('a re-run of a scheduled run, or an attempt not known, is held for the approval', () => ['2', '3', '', undefined].every((attempt) => mode({ attempt }).mode === 'approval'));
  await t('no npm-next environment: refused, never created by the job', () => refusedMode({ next: null, policies: [] }, 'does not exist'));
  await t('npm-next with no branch rule, or protected branches: refused', () => refusedMode({ next: { deployment_branch_policy: null }, policies: [] }, 'alone') && refusedMode({ next: { deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } }, policies: [] }, 'alone'));
  await t('npm-next open to another branch, a pattern or a tag: refused', () => [[{ name: 'main' }, { name: 'dev' }], [{ name: '*' }], [{ name: 'main', type: 'tag' }], []].every((policies) => refusedMode({ policies }, 'alone')));
  await t('release with no required reviewer, an empty list, or gone: refused (D3)', () => [{ protection_rules: [] }, { protection_rules: [{ type: 'required_reviewers', reviewers: [] }] }, null].every((release) => refusedMode({ release }, 'no required reviewer')));
  const settings = (answers) => async (method, path) => {
    if (method !== 'GET') throw new Error('a write');
    const key = Object.keys(answers).find((k) => path.endsWith(k));
    return answers[key] ?? { status: 404, body: null };
  };
  const GOOD = { '/environments/npm-next': { status: 200, body: MAIN_ONLY }, '/environments/release': { status: 200, body: GATED }, '/deployment-branch-policies?per_page=100': { status: 200, body: { branch_policies: [{ name: 'main' }] } } };
  const modeEnv = { GITHUB_EVENT_NAME: 'schedule', GITHUB_RUN_ATTEMPT: '1', AUTOPUBLISH_SWITCH: 'true', GITHUB_REPOSITORY: 'o/r' };
  const live = (answers, env = {}) => publishMode({ env: { ...modeEnv, ...env }, http: settings(answers), sleep: async () => {} });
  await t('read through the API, settings that hold answer automatic', async () => (await live(GOOD)).mode === 'automatic');
  await t('an environment the API answers 404 for is missing, not unread', async () => (await live({ ...GOOD, '/environments/npm-next': { status: 404, body: null } })).problems.some((p) => p.includes('does not exist')));
  const throws = async (fn) => fn().then(() => false, () => true);
  await t('a refused read of either environment or of the rules throws, never an answer', async () => (await Promise.all(Object.keys(GOOD).map((key) => throws(() => live({ ...GOOD, [key]: { status: 403, body: null } }))))).every(Boolean));
  await t('with the switch off, or on a dispatch, no setting is read', async () => {
    const none = async () => { throw new Error('read'); };
    return (await publishMode({ env: { ...modeEnv, AUTOPUBLISH_SWITCH: '' }, http: none })).mode === 'approval' && (await publishMode({ env: { ...modeEnv, GITHUB_EVENT_NAME: 'workflow_dispatch' }, http: none })).mode === 'approval' && (await publishMode({ env: { ...modeEnv, GITHUB_RUN_ATTEMPT: '2' }, http: none })).mode === 'approval';
  });
  await t('the supersede never reads an automatic job as a waiting prompt, and neither is it a stable one', () => !SNAPSHOT_JOB_NAME.test('Snapshot next of main 0123456789ab (automatic)') && !PUBLISH_JOB_NAME.test('Snapshot next of main 0123456789ab (automatic)'));

  battery('every workflow: the stable gate, and one job alone at npm-next');
  const workflows = readWorkflows();
  const gate = (file, mutate, needle) => {
    const text = mutate(workflows.get(file) ?? '');
    return text !== workflows.get(file) && releaseGateWiring(new Map([...workflows, [file, text]])).some((f) => f.includes(needle));
  };
  const otherJob = (body) => () => `on: push\njobs:\n  other:\n    runs-on: ubuntu-latest\n${body}`;
  await t('the checked-in workflows hold', () => {
    const f = releaseGateWiring(workflows);
    if (f.length) failures.push(...f.map((x) => `  gate: ${x}`));
    return workflows.size > 1 && f.length === 0;
  });
  await t('the stable publish at npm-next is refused', () => gate('release.yml', (y) => y.replace('\n    environment: release\n', '\n    environment: npm-next\n'), 'must be held at the literal'));
  await t('the stable publish with no environment is refused', () => gate('release.yml', (y) => y.replace('\n    environment: release\n', '\n'), 'must be held at the literal'));
  await t('the stable publish at an environment chosen by an expression is refused', () => gate('release.yml', (y) => y.replace('\n    environment: release\n', `\n    ${ENVIRONMENT_LINE}\n`), 'must be held at the literal'));
  await t('another job at npm-next is refused, in any case and in the mapping form', () => gate('new.yml', otherJob('    environment: NPM-Next\n'), 'picks its environment') && gate('new.yml', otherJob('    environment:\n      name: npm-next\n'), 'picks its environment'));
  await t('another job with an environment chosen by an expression is refused, in both forms', () => gate('new.yml', otherJob('    environment: ${{ inputs.where }}\n'), 'picks its environment') && gate('new.yml', otherJob('    environment:\n      url: https://example.com\n      name: ${{ inputs.where }}\n'), 'picks its environment'));
  await t('another job reading an npm token is refused, the stable one or any other', () => gate('new.yml', otherJob("    env:\n      T: ${{ secrets['NPM_TOKEN'] }}\n"), 'reads an npm token') && gate('new.yml', otherJob('    env:\n      T: ${{ secrets.npm_other_token }}\n'), 'reads an npm token') && gate('new.yml', otherJob(`    steps:\n      - run: echo "//registry.npmjs.org/:_authToken=$T" >> ~/.npmrc\n`), 'writes an npm token'));
  await t('⭐ `id-token: write` on another job, or on a whole workflow is refused, `write-all` too; reading it is not', () =>
    ['    permissions:\n      id-token: write\n', '    permissions: write-all\n', '    permissions: { "id-token": "write" }\n'].every((body) => gate('new.yml', otherJob(body), 'ask GitHub for an identity')) &&
    ['permissions:\n  id-token: write\n', 'permissions: write-all\n'].every((head) => gate('release.yml', (y) => y.replace(/^jobs:$/m, `${head}jobs:`), 'the whole workflow, may ask GitHub for an identity')) &&
    releaseGateWiring(new Map([...workflows, ['new.yml', otherJob('    permissions:\n      id-token: none\n      contents: write\n')()]])).length === 0);
  const inPublish = (from, to) => (y) => {
    const at = y.indexOf(`\n  ${PUBLISH_JOB}:\n`);
    return y.slice(0, at) + y.slice(at).replace(from, to);
  };
  const PUBLISH_STEP_ENV = '          VERSION: ${{ steps.guards.outputs.version }}\n        run: |\n';
  await t('⭐ an npm token in the stable publish is refused: in the publish step, in the job env, under another name, or written from elsewhere', () =>
    gate('release.yml', inPublish(PUBLISH_STEP_ENV, `          NPM_TOKEN: \${{ secrets.NPM_TOKEN }}\n${PUBLISH_STEP_ENV}`), 'must read no secret but') &&
    gate('release.yml', inPublish('\n    environment: release\n', '\n    environment: release\n    env:\n      NODE_AUTH_TOKEN: ${{ secrets.ANY }}\n'), 'must read no secret but') &&
    gate('release.yml', inPublish(PUBLISH_STEP_ENV, `${PUBLISH_STEP_ENV}          printf '//registry.npmjs.org/:_authToken=%s\\n' "$T" >> "$HOME/.npmrc"\n`), 'writes an npm token'));
  await t('a stable publish without `id-token: write`, or with any permission more, is refused', () => gate('release.yml', inPublish('      id-token: write\n', ''), 'npm takes nothing') && gate('release.yml', inPublish('      id-token: write\n', '      id-token: write\n      packages: write\n'), 'and nothing else'));
  await t('⭐ a stable publish that does not ask npm for every package before the build, or may go on without the answer, is refused', () => {
    const run = `        run: ${STABLE_TRUSTED_CALL}\n`;
    const step = `      - name: Ask npm whether this job may publish every package\n${run}`;
    return [inPublish(step, ''), inPublish(run, `        continue-on-error: true\n${run}`), inPublish(run, `        if: inputs.force\n${run}`), inPublish(STABLE_TRUSTED_CALL, STABLE_TRUSTED_CALL.replace(/release$/, NEXT_ENVIRONMENT)), (y) => inPublish('        run: pnpm run build\n', `        run: pnpm run build\n\n${step}`)(inPublish(step, '')(y))].every((mutate) => gate('release.yml', mutate, 'npm is asked for every package'));
  });
  await t('the stable publish script in any other job, the snapshot job included, is refused', () => gate('new.yml', otherJob('    steps:\n      - run: bash scripts/release-publish.sh\n'), 'runs a publishing command') && gate('release.yml', (y) => y.replace(PUBLISH_SCRIPT_CALL, 'bash scripts/release-publish.sh'), 'runs a publish other than'));
  await t('an expression or npm-next in a block scalar is refused', () => gate('new.yml', otherJob("    environment: >-\n      ${{ inputs.where }}\n"), 'picks its environment') && gate('new.yml', otherJob('    environment: |\n      npm-next\n'), 'picks its environment'));
  await t('another indentation, a flow mapping, a quoted key and an escaped name are read as GitHub reads them', () => ['on: push\njobs:\n    other:\n        environment: npm-next\n', 'on: push\njobs: { other: { environment: { name: npm-next } } }\n', 'on: push\njobs:\n  other:\n    "environment": "npm\\x2dnext"\n', 'on: push\nenv:\n  E: &e npm-next\njobs:\n  other:\n    environment: *e\n'].every((text) => gate('new.yml', () => text, 'picks its environment')));
  await t('a workflow of another repository is refused, one of this repository is not', () => gate('new.yml', () => 'on: push\njobs:\n  other:\n    uses: o/r/.github/workflows/x.yml@main\n', 'of another repository') && releaseGateWiring(new Map([...workflows, ['new.yml', 'on: push\njobs:\n  other:\n    uses: ./.github/workflows/ci.yml\n']])).length === 0);
  await t('any publishing command in another job is refused, a printed or commented one is not', () => ['pnpm exec changeset publish', 'npm publish', 'pnpm -r publish --tag latest', 'pnpm --filter @objectstack/cli publish', 'pnpm run release', 'pnpm release', 'npx @changesets/cli publish', 'npx @changesets/cli@3 publish', 'echo x && npm publish', 'bash scripts/release-snapshot-publish.sh'].every((c) => gate('new.yml', otherJob(`    steps:\n      - run: |\n          set -e\n          ${c}\n`), 'runs a publishing command')) && releaseGateWiring(new Map([...workflows, ['new.yml', otherJob('    steps:\n      - run: |\n          # npm publish\n          echo "npm publish"\n')()]])).length === 0);
  await t('secrets read whole or by a computed name, and a file that does not parse, are refused', () => gate('new.yml', otherJob('    env:\n      T: ${{ toJSON(secrets) }}\n'), 'without naming them') && gate('new.yml', otherJob('    env:\n      T: ${{ secrets[inputs.name] }}\n'), 'without naming them') && gate('new.yml', otherJob('    env:\n      T: ${{ join(secrets.*) }}\n'), 'without naming them') && gate('new.yml', () => 'jobs: [', 'could not be read'));
  await t('an ordinary literal environment is not a finding', () => releaseGateWiring(new Map([...workflows, ['new.yml', otherJob('    environment: staging\n')()]])).length === 0);

  battery('publishing without a token: the job, then a credential for every package');
  const JOB_ENV = { GITHUB_REPOSITORY: 'o/r', RUNNER_ENVIRONMENT: 'github-hosted', ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github.test/id?v=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-secret' };
  const NAMES = ['@o/a', '@o/b', 'plain'];
  const MANIFESTS = [{ name: '@o/a', repository: { type: 'git', url: 'git+https://github.com/o/r.git' } }, { name: '@o/b', repository: { url: 'https://github.com/o/r.git' } }, { name: 'plain', repository: 'https://github.com/o/r' }];
  const HOLDS = { env: JOB_ENV, node: '24.24.0', npm: '11.21.3', manifests: MANIFESTS, npmrcs: [{ path: '.npmrc', text: 'auto-install-peers=true\n# //registry.npmjs.org/:_authToken=x\n' }] };
  const setupSays = (over, needle) => trustedSetupProblems({ ...HOLDS, ...over }).some((p) => p.includes(needle));
  await t('a job that has all npm asks for passes', () => trustedSetupProblems(HOLDS).length === 0);
  await t('an npm or a Node that is too old, or that names no version, is refused with the version it needs', () => ['11.5.0', '10.9.9', ''].every((npm) => setupSays({ npm }, '11.5.1 or later')) && !setupSays({ npm: '11.5.1' }, 'too old') && !setupSays({ npm: '12.0.0' }, 'too old') && ['22.13.9', '20.19.0', ''].every((node) => setupSays({ node }, '22.14.0 or later')));
  await t('a runner that is not GitHub\'s own, and a job with no identity, are refused', () => setupSays({ env: { ...JOB_ENV, RUNNER_ENVIRONMENT: 'self-hosted' } }, 'github-hosted') && setupSays({ env: { ...JOB_ENV, ACTIONS_ID_TOKEN_REQUEST_URL: '' } }, 'id-token: write') && setupSays({ env: { ...JOB_ENV, ACTIONS_ID_TOKEN_REQUEST_TOKEN: '' } }, 'id-token: write'));
  await t('⭐ an npm token in the environment or in an .npmrc is refused by its name, never by its value', () =>
    ['NPM_TOKEN', 'NODE_AUTH_TOKEN', 'NPM_ID_TOKEN', 'npm_config_//registry.npmjs.org/:_authToken', 'NPM_CONFIG__AUTH'].every((key) => trustedSetupProblems({ ...HOLDS, env: { ...JOB_ENV, [key]: 'hidden' } }).some((p) => p.includes(key) && !p.includes('hidden'))) &&
    ['//registry.npmjs.org/:_authToken=hidden', '_auth = hidden', '//r/:_password=hidden'].every((text) => trustedSetupProblems({ ...HOLDS, npmrcs: [{ path: '/home/x/.npmrc', text: `a=b\n${text}\n` }] }).some((p) => p.includes('/home/x/.npmrc') && !p.includes('hidden'))) &&
    !setupSays({ env: { ...JOB_ENV, NPM_TOKEN: '' } }, 'token'));
  await t('a manifest whose repository is another one, or none, is refused by name', () => setupSays({ manifests: [...MANIFESTS, { name: 'x', repository: 'https://github.com/o/other' }, { name: 'y' }] }, 'in x, y'));
  // GitHub and npm, stubbed: `exchange` answers per package, and every request is kept.
  const asked = [];
  const trusted = ({ environment = NEXT_ENVIRONMENT, onNpm = () => 200, exchange = () => ({ status: 201, body: { token: 'npm-secret' } }), identity = () => ({ status: 200, body: { value: 'identity-secret' } }), env = JOB_ENV } = {}) => {
    asked.length = 0;
    const answer = ({ status, body }) => ({ status, ok: status < 300, json: async () => body });
    const fetchImpl = async (url, init) => {
      asked.push({ url, auth: init.headers.Authorization });
      if (!url.startsWith('https://github.test/') && !url.includes('/package/')) return answer({ status: onNpm(decodeURIComponent(url.split('npmjs.org/')[1])), body: { 'dist-tags': {}, versions: {} } });
      return answer(url.startsWith('https://github.test/') ? identity() : exchange(decodeURIComponent(url.split('/package/')[1])));
    };
    return trustedPublishing({ environment, env, state: { group: { names: NAMES, problem: null }, publishable: MANIFESTS.map((manifest) => ({ name: manifest.name, dir: '/nowhere', manifest })) }, versions: { node: '24.24.0', npm: '11.21.3' }, npmrcs: [], fetchImpl, sleep: async () => {} });
  };
  await t('⭐ npm is asked for every package with an identity made for npm, and grants all: pass', async () => {
    const r = await trusted();
    const exchanged = asked.filter((a) => a.url.startsWith('https://registry.npmjs.org/-/npm/v1/oidc/token/exchange/package/'));
    const identities = asked.filter((a) => a.url === 'https://github.test/id?v=1&audience=npm%3Aregistry.npmjs.org');
    return r.members === 3 && !r.problems.length && !r.unread.length && exchanged.length === 3 && exchanged.some((a) => a.url.endsWith('/@o%2fa')) && exchanged.every((a) => a.auth === 'Bearer identity-secret') && identities.length === 3 && identities.every((a) => a.auth === 'Bearer request-secret') && asked.length === 6;
  });
  await t('⭐ every refused package is named, with npm\'s answer and the command that registers those alone', async () => {
    const r = await trusted({ exchange: (name) => (name === '@o/a' ? { status: 201, body: { token: 'npm-secret' } } : { status: 404, body: { message: 'no trusted publisher' } }) });
    return r.problems.length === 1 && ['2 of 3', '@o/b (HTTP 404, no trusted publisher)', 'plain (HTTP 404', `node ${TRUST_SCRIPT} --run --renew @o/b plain`].every((s) => r.problems[0].includes(s)) && !r.problems[0].includes('@o/a');
  });
  const refusing = (...names) => (name) => (names.includes(name) ? { status: 404, body: null } : { status: 201, body: { token: 'npm-secret' } });
  await t('⭐ the stable release names its own environment in the command, and another environment is refused before npm is asked', async () => {
    const r = await trusted({ environment: STABLE_ENVIRONMENT, exchange: refusing('@o/b') });
    const none = await trusted({ environment: 'production' });
    return r.problems.length === 1 && r.problems[0].includes(`\`node ${TRUST_SCRIPT} --environment release --run --renew @o/b\``) && r.problems[0].includes('`release` registered') && none.problems.length === 1 && asked.length === 0;
  });
  await t('⭐ a package npm has never had is told apart from one that is not registered, and a registry with no answer guesses nothing', async () => {
    const r = await trusted({ environment: STABLE_ENVIRONMENT, exchange: refusing('@o/b', 'plain'), onNpm: (name) => (name === '@o/b' ? 404 : 200) });
    const unread = await trusted({ exchange: refusing('@o/b'), onNpm: () => 503 });
    return r.problems.length === 2 && r.problems[0].includes('1 of 3') && !r.problems[0].includes('@o/b') && r.problems[1].startsWith('npm has never had 1 of 3 package(s): @o/b.') && r.problems[1].includes(`node ${DEBUT_SCRIPT} --run @o/b`) && unread.problems.length === 1 && unread.problems[0].includes('--renew @o/b');
  });
  await t('an answer without a credential is a refusal, never a pass', async () => (await trusted({ exchange: () => ({ status: 200, body: {} }) })).problems[0]?.includes('3 of 3') && (await trusted({ exchange: () => ({ status: 200, body: null }) })).problems.length === 1);
  await t('no answer from npm or from GitHub is asked again, then NOT MEASURED: neither a pass nor a refusal', async () => {
    let n = 0;
    const later = await trusted({ exchange: () => (n++ < 2 ? { status: 503, body: null } : { status: 201, body: { token: 'x' } }) });
    const never = await trusted({ exchange: () => ({ status: 503, body: null }) });
    const none = await trusted({ identity: () => ({ status: 403, body: null }) });
    return !later.unread.length && !later.problems.length && never.unread.length === 3 && !never.problems.length && none.unread.length === 3 && none.unread.every((u) => u.includes('GitHub gave no identity'));
  });
  await t('no identity and no credential is in what it says', async () => {
    const said = JSON.stringify([await trusted(), await trusted({ exchange: () => ({ status: 401, body: { message: 'bad identity-secret', token: 'npm-secret' } }) })]);
    return !/identity-secret|npm-secret|request-secret/.test(said) && said.includes('bad ***');
  });
  await t('a job that does not hold is refused before npm is asked anything', async () => (await trusted({ env: { ...JOB_ENV, NPM_TOKEN: 'x' } })).problems.length === 1 && asked.length === 0);

  battery('npm-trust-next: one registration per package and environment, always with the environment');
  await t('what is registered is this workflow, this repository and the two environments it publishes from', () => TRUST_ENVIRONMENTS.join() === 'npm-next,release' && NEXT_ENVIRONMENT === 'npm-next' && STABLE_ENVIRONMENT === 'release' && RELEASE_WORKFLOW.endsWith(`/.github/workflows/${TRUST.file}`) && workspaceState(REPO_ROOT).publishable.every(({ dir }) => { const { repository } = readJson(join(dir, 'package.json')); return String(repository?.url ?? repository).includes(`github.com/${TRUST.repository}.git`); }));
  await t('⭐ every command names the environment and the publish permission', () => trustArgs('@o/a').join(' ') === 'trust github @o/a --file release.yml --repository objectstack-ai/objectstack --environment npm-next --allow-publish --yes' && trustArgs('@o/a', STABLE_ENVIRONMENT).join(' ') === 'trust github @o/a --file release.yml --repository objectstack-ai/objectstack --environment release --allow-publish --yes' && ['', 'production'].every((name) => { try { trustArgs('@o/a', name); return false; } catch { return true; } }));
  const CONFIG = { fixed: [NAMES] };
  const OURS = { id: '1', type: 'github', ...TRUST, environment: NEXT_ENVIRONMENT, permissions: ['createPackage'] };
  const STABLE = { ...OURS, id: '2', environment: STABLE_ENVIRONMENT };
  const pretty = (...items) => items.map((item) => `\n${JSON.stringify(item, null, 2)}\n`).join('');
  // npm, stubbed: `has` is what each package is registered as. A create is refused
  // where the same registration stands, or any at all when npm takes one (`single`).
  const driveTrust = async (argv, { has = {}, version = '12.2.3', env = {}, tty = true, list = null, broken = [], single = false, brokenRevoke = false, pipedNeedsFactor = false, github = GOOD } = {}) => {
    const calls = [];
    const out = [];
    let factor = !pipedNeedsFactor;
    const npm = (args, { capture }) => {
      calls.push(args.join(' '));
      if (args[0] === '--version') return { status: 0, stdout: `${version}\n` };
      if (args[1] === 'revoke') return { status: brokenRevoke ? 1 : ((has[args[2]] = has[args[2]].filter((item) => item.id !== args[4])), 0), stdout: '' };
      if (args[1] === 'list' && !capture) factor = true;
      if (args[1] === 'list' && !factor) return { status: 1, stdout: '' };
      if (args[1] === 'list') return list ?? { status: 0, stdout: pretty(...(has[args[2]] ?? [])) };
      const made = args[args.indexOf('--environment') + 1] === STABLE_ENVIRONMENT ? STABLE : OURS;
      const stands = has[args[2]] ?? [];
      if (broken.includes(args[2]) || stands.some((item) => single || item.environment === made.environment || item.file !== made.file)) return { status: 1, stdout: '' };
      has[args[2]] = [...stands, made];
      return { status: 0, stdout: '' };
    };
    const say = (line) => out.push(line);
    const fetchImpl = async (url) => {
      const { status, body } = await settings(github)('GET', url);
      return { status, ok: status < 300, json: async () => body };
    };
    const exit = await trustMain(argv, { env, npm, fetchImpl, sleep: async () => {}, log: say, error: say, config: CONFIG, tty });
    return { exit, calls, text: out.join('\n'), creates: calls.filter((c) => c.startsWith('trust github')) };
  };
  await t('⭐ with no flag it prints one command per package and runs none', async () => {
    const r = await driveTrust([]);
    return r.exit === 0 && r.calls.length === 0 && NAMES.every((name) => r.text.includes(`npm ${trustArgs(name).join(' ')}`)) && r.text.includes('nothing was sent');
  });
  await t('--run registers every member once, and a named one alone', async () => {
    const all = await driveTrust(['--run']);
    const one = await driveTrust(['--run', '@o/b']);
    return all.exit === 0 && all.creates.length === 3 && one.exit === 0 && one.creates.length === 1 && one.creates[0].includes(' @o/b ');
  });
  await t('⭐ npm-next missing, or open to more than main: nothing is registered', async () => (await Promise.all([{}, { ...GOOD, '/environments/npm-next': { status: 200, body: { deployment_branch_policy: null } } }, { ...GOOD, '/deployment-branch-policies?per_page=100': { status: 200, body: { branch_policies: [{ name: 'main' }, { name: '*' }] } } }].map((github) => driveTrust(['--run'], { github })))).every((r) => r.exit === 1 && r.creates.length === 0 && r.text.includes('npm-next') && r.text.includes('administrator')));
  await t('⭐ GitHub gives no answer about it: nothing is registered until somebody says they looked, and that never covers settings that do not hold', async () => {
    const unread = ['/environments/npm-next', '/deployment-branch-policies?per_page=100'].map((key) => ({ ...GOOD, [key]: { status: 403, body: null } }));
    const stops = await Promise.all(unread.map((github) => driveTrust(['--run'], { github })));
    const looked = await Promise.all(unread.map((github) => driveTrust(['--run', '--environment-checked'], { github })));
    const missing = await driveTrust(['--run', '--environment-checked'], { github: {} });
    return stops.every((r) => r.exit === 1 && r.creates.length === 0 && r.text.includes('must exist and admit the branch main alone')) && looked.every((r) => r.exit === 0 && r.creates.length === 3) && missing.exit === 1 && missing.creates.length === 0;
  });
  await t('⭐ started again after a stop, it counts what is registered and goes on with the rest', async () => {
    const has = {};
    const first = await driveTrust(['--run'], { has, broken: ['@o/b'] });
    const second = await driveTrust(['--run'], { has });
    return first.exit === 1 && first.text.includes('Stopped at @o/b') && !first.creates.some((c) => c.includes('plain')) && second.exit === 0 && second.text.includes('2 registered now, 0 renewed, 1 already registered') && !second.calls.some((c) => c.includes('revoke'));
  });
  await t('⭐ a registration with no environment, another one, another workflow or no publish permission is not ours: named, left alone, exit 1', async () => {
    const others = [{ ...OURS, environment: undefined }, { ...OURS, environment: 'production' }, { ...OURS, file: 'ci.yml' }, { ...OURS, permissions: ['createStagedPackage'] }];
    const runs = await Promise.all(others.map((other) => driveTrust(['--run'], { has: { '@o/a': [other] }, single: true })));
    return !others.some((item) => TRUST_ENVIRONMENTS.some((environment) => isOurTrust(item, environment))) && runs.every((r) => r.exit === 1 && r.text.includes('stands on: @o/a') && r.creates.length === 3 && !r.calls.some((c) => c.includes('revoke')));
  });
  await t('⭐ started again where npm wants the second factor for the list, it asks once in the terminal and goes on', async () => {
    const r = await driveTrust(['--run'], { has: { '@o/a': [OURS], '@o/b': [OURS] }, pipedNeedsFactor: true });
    return r.exit === 0 && r.text.includes('1 registered now, 0 renewed, 2 already registered') && r.calls.filter((c) => /^trust list \S+$/.test(c)).join() === 'trust list @o/a';
  });
  await t('⭐ --renew deletes our registration by its id and makes it again, registers a missing one, and never touches another', async () => {
    const r = await driveTrust(['--run', '--renew'], { has: { '@o/a': [OURS], '@o/b': [{ ...OURS, id: '7', file: 'ci.yml' }] } });
    const revokes = r.calls.filter((c) => c.includes('revoke'));
    return r.exit === 1 && r.text.includes('1 registered now, 1 renewed, 0 already registered, 1 with another') && revokes.join() === 'trust revoke @o/a --id 1' && r.calls[r.calls.indexOf(revokes[0]) + 1] === trustArgs('@o/a').join(' ');
  });
  const RELEASE_READY = { ...GOOD, '/environments/release': { status: 200, body: { ...MAIN_ONLY, protection_rules: GATED.protection_rules } } };
  const driveRelease = (argv, over = {}) => driveTrust(['--environment', 'release', ...argv], { github: RELEASE_READY, ...over });
  await t('⭐ the release environment is registered beside npm-next on every package, and neither counts as the other', async () => {
    const has = Object.fromEntries(NAMES.map((name) => [name, [OURS]]));
    const first = await driveRelease(['--run'], { has });
    const again = await driveRelease(['--run'], { has });
    return first.exit === 0 && first.creates.length === 3 && first.creates.every((c) => c.includes('--environment release --allow-publish')) && first.text.includes('start a `next` snapshot by hand') && NAMES.every((name) => has[name].length === 2) && again.exit === 0 && again.text.includes('3 already registered');
  });
  await t('⭐ an npm that takes one registration per package stops the run at the first, and the one that stands is left alone', async () => {
    const r = await driveRelease(['--run'], { has: { '@o/a': [OURS], '@o/b': [OURS] }, single: true });
    return r.exit === 1 && r.creates.length === 1 && r.text.includes('Stopped at @o/a') && r.text.includes('https://www.npmjs.com/package/@o/a/access') && r.text.includes('Do not remove that one') && !r.calls.some((c) => c.includes('revoke'));
  });
  await t('⭐ --renew for one environment never deletes the registration of the other', async () => {
    const r = await driveRelease(['--run', '--renew', '@o/a'], { has: { '@o/a': [OURS, STABLE] } });
    return r.exit === 0 && r.calls.filter((c) => c.includes('revoke')).join() === 'trust revoke @o/a --id 2';
  });
  await t('⭐ a release environment with no required reviewer, or open to more than main: nothing is registered', async () => (await Promise.all([{ ...RELEASE_READY, '/environments/release': { status: 200, body: MAIN_ONLY } }, GOOD].map((github) => driveRelease(['--run'], { github })))).every((r) => r.exit === 1 && r.creates.length === 0 && r.text.includes('the environment `release`')));
  await t('an environment that no publish runs in is refused, and so is the flag with no value', async () => (await Promise.all([driveTrust(['--environment', 'production', '--run']), driveTrust(['--run', '--environment'])])).every((r) => r.exit === 1 && r.calls.length === 0));
  await t('--renew that npm refuses stops the run, and --renew without --run is refused', async () => {
    const r = await driveTrust(['--run', '--renew'], { has: { '@o/a': [OURS] }, brokenRevoke: true });
    const alone = await driveTrust(['--renew']);
    return r.exit === 1 && r.text.includes('Stopped at @o/a') && r.creates.length === 1 && alone.exit === 1 && alone.calls.length === 0;
  });
  await t('a list npm did not give, or gave as an error, stops the run', async () => {
    const answers = [{ status: 1, stdout: '' }, { status: 0, stdout: '' }, { status: 0, stdout: '{\n  "error": {}\n}\n' }, { status: 0, stdout: 'not json' }];
    return (await Promise.all(answers.map((list) => driveTrust(['--run'], { broken: NAMES, list })))).every((r) => r.exit === 1 && r.creates.length === 1);
  });
  await t('two registrations printed one after another are both read', () => parseTrustList(pretty({ ...OURS, file: 'ci.yml' }, OURS))?.length === 2 && parseTrustList('')?.length === 0);
  await t('an old npm, CI, a pipe, an unknown flag and a package outside the group are refused, and nothing is registered', async () => (await Promise.all([driveTrust(['--run'], { version: '11.14.9' }), driveTrust(['--run'], { env: { CI: 'true' } }), driveTrust(['--run'], { tty: false }), driveTrust(['--run', '--yes']), driveTrust(['--run', 'react'])])).every((r) => r.exit === 1 && r.creates.length === 0) && atLeast(TRUST_NPM_MIN, TRUST_NPM_MIN));
  await t('the whole group is what it registers', () => membersToRegister(readJson(join(REPO_ROOT, '.changeset/config.json'))).join() === workspaceState(REPO_ROOT).group.names.join());

  battery('npm-debut: a new name is put on npm by a person, with a placeholder');
  const driveDebut = async (argv, { missing = ['@o/b'], env = {}, tty = true, exit = 0, down = false } = {}) => {
    const calls = [];
    const out = [];
    const npm = (args) => {
      calls.push({ args, files: readdirSync(args[1]).sort(), manifest: readJson(join(args[1], 'package.json')) });
      return { status: exit };
    };
    const fetchImpl = async (url) => {
      const status = down ? 503 : missing.includes(decodeURIComponent(url.split('/package/')[1].replace('/dist-tags', ''))) ? 404 : 200;
      return { status, ok: status < 300 };
    };
    const say = (line) => out.push(line);
    const code = await debutMain(argv, { env, npm, fetchImpl, log: say, error: say, config: CONFIG, tty });
    return { exit: code, calls, text: out.join('\n') };
  };
  await t('⭐ with no flag it names what npm does not know and publishes nothing', async () => {
    const r = await driveDebut([]);
    return r.exit === 0 && r.calls.length === 0 && r.text.includes('Not on npm: @o/b.') && !r.text.includes('@o/a');
  });
  await t('⭐ --run publishes an empty placeholder of those alone, then prints both registrations', async () => {
    const r = await driveDebut(['--run']);
    const [{ args, files, manifest }] = r.calls;
    return r.exit === 0 && r.calls.length === 1 && args[0] === 'publish' && args.includes('public') && files.join() === 'README.md,package.json' && manifest.name === '@o/b' && manifest.version === '0.0.0' && !existsSync(args[1]) && [`${TRUST_SCRIPT} --run @o/b`, `${TRUST_SCRIPT} --environment release --run @o/b`].every((line) => r.text.includes(line));
  });
  await t('the placeholder runs nothing, needs nothing, and is below every release', () => {
    const manifest = JSON.parse(placeholderFiles('@o/b')['package.json']);
    return !['scripts', 'bin', 'main', 'exports', 'dependencies'].some((key) => key in manifest) && manifest.repository.url === `git+https://github.com/${TRUST.repository}.git` && semver.lt(PLACEHOLDER_VERSION, readJson(join(REPO_ROOT, 'packages/cli/package.json')).version) && !semver.satisfies(PLACEHOLDER_VERSION, '^19.0.0');
  });
  await t('⭐ CI, a pipe, an unknown flag, a name outside the group and an npm that does not answer publish nothing', async () => (await Promise.all([driveDebut(['--run'], { env: { CI: 'true' } }), driveDebut(['--run'], { tty: false }), driveDebut(['--run', '--force']), driveDebut(['--run', 'react']), driveDebut(['--run'], { down: true })])).every((r) => r.exit === 1 && r.calls.length === 0));
  await t('every member on npm: nothing to do; a placeholder npm refuses stops the run', async () => {
    const none = await driveDebut(['--run'], { missing: [] });
    const refused = await driveDebut(['--run'], { missing: ['@o/a', '@o/b'], exit: 1 });
    return none.exit === 0 && none.calls.length === 0 && refused.exit === 1 && refused.calls.length === 1 && refused.text.includes('npm refused the placeholder of @o/a');
  });

  battery('release.yml: exclusivity, evaluated job by job');
  // fleet-write's evaluator reads every job's `if:` the way GitHub does; imported
  // here only, so the lane's own path loads none of it.
  const { jobsStartedBy, declaredDispatchInputs, dispatchRunInputs } = await import('../pm/fleet-write/validate.mjs');
  const declared = declaredDispatchInputs(yml);
  const started = (text, event, sent, schedule = null) => jobsStartedBy(text, { event, inputs: dispatchRunInputs(declaredDispatchInputs(text), sent), schedule });
  const SNAPSHOT_LANE_JOBS = [PREFLIGHT_JOB, SNAPSHOT_JOB, SUPERSEDE_JOB, CARD_JOB];
  const touchesSnapshot = (r) => [...r.runs, ...r.mayRun].filter((j) => SNAPSHOT_LANE_JOBS.includes(j));
  // The two crons, read off the file and told apart by the job each starts; neither is spelled here.
  const ymlCrons = declaredCrons(yml);
  const bookkeepingCron = guardClock(jobBlocks(yml).get(BOOKKEEPING_JOB) ?? []).equal[0] ?? null;
  const snapshotCron = guardClock(jobBlocks(yml).get(PREFLIGHT_JOB) ?? []).equal[0] ?? null;
  await t('the input is declared, boolean, default false', () => declared?.[SNAPSHOT_INPUT]?.type === 'boolean' && declared[SNAPSHOT_INPUT].default === 'false');
  await t('push and the bookkeeping cron never reach the snapshot jobs', () => bookkeepingCron !== null && touchesSnapshot(started(yml, 'push', {})).length === 0 && touchesSnapshot(started(yml, 'schedule', {}, bookkeepingCron)).length === 0);
  await t('the repair dispatch, the force repair and the refresh never reach them', () => [{}, { force: true }, { refresh_version_pr: true }].every((sent) => touchesSnapshot(started(yml, 'workflow_dispatch', sent)).length === 0));
  await t('⭐ a snapshot dispatch starts the preflight and runs NONE of the stable lane\'s jobs', () => {
    const r = started(yml, 'workflow_dispatch', { [SNAPSHOT_INPUT]: true });
    return r.runs.includes(PREFLIGHT_JOB) && [...r.runs, ...r.mayRun].includes(SNAPSHOT_JOB) && STABLE_JOBS.every((j) => r.skipped.includes(j)) && r.unread.length === 0;
  });
  await t('force beside the snapshot widens nothing: still no stable job', () => {
    const r = started(yml, 'workflow_dispatch', { [SNAPSHOT_INPUT]: true, force: true });
    return STABLE_JOBS.every((j) => r.skipped.includes(j)) && r.runs.includes(PREFLIGHT_JOB);
  });
  await t('the refresh beside the snapshot runs the bookkeeping alone (the harmless reading)', () => {
    const r = started(yml, 'workflow_dispatch', { [SNAPSHOT_INPUT]: true, refresh_version_pr: true });
    return touchesSnapshot(r).length === 0 && r.runs.includes('version-pr') && STABLE_JOBS.every((j) => r.skipped.includes(j));
  });
  await t('⛔ the pin can fail: release-integrity without the snapshot negation starts on a snapshot dispatch', () => {
    const cut = yml.replace(/(\n {2}release-integrity:[\s\S]*?) && !inputs\.snapshot_next\)/, '$1)');
    return cut !== yml && started(cut, 'workflow_dispatch', { [SNAPSHOT_INPUT]: true }).runs.includes('release-integrity');
  });

  battery('release.yml: two clocks on one schedule');
  // The checked-in file's clocks are judged by the wiring case above; here the readers, the exclusivity
  // by cron, and that every clock pin can fail. The crons are the file's own (read, never spelled).
  const q = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await t('release.yml declares two distinct crons under schedule:, and the readers find one on version-pr and one on the preflight', () => ymlCrons.length === 2 && ymlCrons[0] !== ymlCrons[1] && bookkeepingCron !== null && snapshotCron !== null && bookkeepingCron !== snapshotCron && ymlCrons.includes(bookkeepingCron) && ymlCrons.includes(snapshotCron));
  await t('the snapshot cron is one daily tick, and the four snapshot jobs name it alike', () => DAILY_CRON.test(snapshotCron) && [SNAPSHOT_JOB, SUPERSEDE_JOB, CARD_JOB].every((job) => guardClock(jobBlocks(yml).get(job) ?? []).equal.join() === snapshotCron));
  await t('declaredCrons reads nothing from a file with no on: block, and guardClock reads a job with no if: as clockless', () => declaredCrons('jobs:\n  a:\n    runs-on: x\n').length === 0 && guardClock(['    runs-on: x']).equal.length === 0);
  await t('the bookkeeping cron starts version-pr alone, nothing undecided', () => {
    const r = started(yml, 'schedule', {}, bookkeepingCron);
    return r.runs.join() === BOOKKEEPING_JOB && r.mayRun.length === 0 && r.unread.length === 0;
  });
  await t('⭐ the snapshot cron starts the preflight ALONE: the snapshot job, the supersede and the card may run behind it, and every stable job, stale-prompts and version-pr are skipped', () => {
    const r = started(yml, 'schedule', {}, snapshotCron);
    return r.runs.join() === PREFLIGHT_JOB && [...r.mayRun].sort().join() === [SNAPSHOT_JOB, SUPERSEDE_JOB, CARD_JOB].sort().join() && NEVER_ON_SNAPSHOT_SCHEDULE.every((j) => r.skipped.includes(j)) && r.unread.length === 0;
  });
  await t('a schedule run whose cron is not named leaves version-pr and the preflight undecided -- the reader does not guess which clock fired', () => {
    const r = started(yml, 'schedule', {});
    return r.runs.length === 0 && r.mayRun.includes(BOOKKEEPING_JOB) && r.mayRun.includes(PREFLIGHT_JOB) && r.unread.length === 0;
  });
  await t('a snapshot dispatch starts no supersede: a dispatch is a human\'s own act', () => started(yml, 'workflow_dispatch', { [SNAPSHOT_INPUT]: true }).skipped.includes(SUPERSEDE_JOB));
  await t('⛔ the pin can fail: version-pr without its cron conjunct starts on the snapshot cron', () => {
    const cut = yml.replace(new RegExp(`\\(github\\.event_name == 'schedule' && github\\.event\\.schedule == '${q(bookkeepingCron)}'\\)`), "github.event_name == 'schedule'");
    return cut !== yml && started(cut, 'schedule', {}, snapshotCron).runs.includes(BOOKKEEPING_JOB) && fires(cut, 'no scheduled job');
  });
  await t('the snapshot job naming another cron than the preflight is refused (one clock spelled two ways)', () => fires(yml.replace(new RegExp(`(\\n {2}snapshot-next:[\\s\\S]*?github\\.event\\.schedule == )'${q(snapshotCron)}'`), "$1'59 23 * * *'"), 'one clock spelled two ways'));
  await t('a != on the clock is refused (a third cron would start the lane by default)', () => fires(yml.replace(new RegExp(`(\\n {2}snapshot-next-preflight:[\\s\\S]*?github\\.event\\.schedule) == '${q(snapshotCron)}'`), `$1 != '${bookkeepingCron}'`), '`!=`'));
  await t('version-pr on the snapshot cron is refused', () => fires(yml.replace(new RegExp(`(\\n {2}version-pr:[\\s\\S]*?github\\.event\\.schedule == )'${q(bookkeepingCron)}'`), `$1'${snapshotCron}'`), 'runs on the snapshot cron'));
  await t('a cron declared under schedule: that no job names is refused, and a cron a job names that schedule: does not declare is refused', () => fires(yml.replace(/(\n {2}schedule:\n(?:(?: {4}#[^\n]*| {4}- cron: '[^']*')\n)+)/, "$1    - cron: '5 5 * * *'\n"), 'no scheduled job') && fires(yml.replace(`    - cron: '${snapshotCron}'`, "    - cron: '5 5 * * *'"), 'does not declare'));
  await t('a snapshot cron that is not one daily tick is refused, and a preflight that lost its dispatch arm is refused', () => fires(yml.replaceAll(`'${snapshotCron}'`, "'17 */12 * * *'"), 'not one daily tick') && fires(yml.replace(/(\n {2}snapshot-next-preflight:[\s\S]*?\n {4}if: >-\n[^\n]*\n)[\s\S]*?(\n {4}runs-on:)/, '$1$2'), 'dispatch arm'));

  battery('release.yml: the daily supersede job');
  const supBlock = jobBlocks(yml).get(SUPERSEDE_JOB);
  await t('the checked-in supersede job exists, needs the preflight alone, runs on the snapshot cron, and calls the supersede once', () => Array.isArray(supBlock) && guardClock(supBlock).text.startsWith('success() &&') && guardClock(supBlock).equal.join() === snapshotCron && codeLines(supBlock).filter((l) => l.includes(SUPERSEDE_CALL)).length === 1);
  const supAt = yml.indexOf(`\n  ${SUPERSEDE_JOB}:\n`);
  await t('a release.yml without the supersede job is refused', () => supAt > 0 && fires(`${yml.slice(0, supAt)}\n`, `has no \`${SUPERSEDE_JOB}\``));
  const mutSup = (re, to) => yml.slice(0, supAt) + yml.slice(supAt).replace(re, to);
  await t('an if: under !cancelled() is refused', () => fires(mutSup(/(\n {4}if: >-\n\s*)success\(\) &&/, '$1!cancelled() &&'), 'success() &&'));
  await t('a supersede that reads a dispatch input is refused', () => fires(mutSup(/(github\.event_name == 'schedule' && github\.event\.schedule == '[^']*')/, '$1 && inputs.snapshot_next'), 'dispatch input'));
  await t('actions: read instead of write is refused', () => fires(mutSup(/\n {6}actions: write\n/, '\n      actions: read\n'), 'actions: write'));
  await t('an environment on the supersede is refused', () => fires(mutSup(/(\n {4}runs-on: ubuntu-latest\n)/, '$1    environment: release\n'), 'carries an environment'));
  await t('a supersede needing the snapshot job too is refused', () => fires(mutSup(/\n {4}needs: \[snapshot-next-preflight\]\n/, '\n    needs: [snapshot-next-preflight, snapshot-next]\n'), 'alone'));
  await t('a git push, or a second supersede call, in the job is refused', () => fires(mutSup(new RegExp(`(\\n {8}run: ${q(SUPERSEDE_CALL)}\\n)`), '$1      - run: git push origin --tags\n'), 'git push') && fires(mutSup(new RegExp(`(\\n {8}run: ${q(SUPERSEDE_CALL)}\\n)`), `$1      - run: ${SUPERSEDE_CALL}\n`), 'exactly once'));
  await t('the snapshot job needing the supersede is refused (it needs the preflight alone)', () => fires(yml.replace(/(\n {2}snapshot-next:[\s\S]*?\n {4}needs: )\[snapshot-next-preflight\]/, '$1[snapshot-next-preflight, snapshot-next-supersede]'), 'alone'));

  battery('release.yml: the quiet skip and the card');
  // The checked-in file holds (the wiring case above); here every pin of the
  // quiet skip and the card can fail, and the card job's exclusivity.
  const cardAt = yml.indexOf(`\n  ${CARD_JOB}:\n`);
  const mutCard = (re, to) => yml.slice(0, cardAt) + yml.slice(cardAt).replace(re, to);
  const preAt = yml.indexOf(`\n  ${PREFLIGHT_JOB}:\n`);
  const snapAt = yml.indexOf(`\n  ${SNAPSHOT_JOB}:\n`);
  const mutPre = (re, to) => yml.slice(0, preAt) + yml.slice(preAt, snapAt).replace(re, to) + yml.slice(snapAt);
  const mutSnap = (re, to) => yml.slice(0, snapAt) + yml.slice(snapAt).replace(re, to);
  await t('the checked-in card job exists, needs the preflight and the snapshot job, runs on both starts under always(), and files through the full-run card\'s step module', () => {
    const block = jobBlocks(yml).get(CARD_JOB);
    const clock = guardClock(block ?? []);
    return Array.isArray(block) && clock.text.startsWith('always() &&') && clock.equal.join() === snapshotCron && /inputs\.snapshot_next/.test(clock.text) && needsOf(codeLines(block)).sort().join() === [PREFLIGHT_JOB, SNAPSHOT_JOB].sort().join() && codeLines(block).some((l) => l.includes(CARD_STEP_MODULE)) && codeLines(block).some((l) => l.includes(CARD_STEP));
  });
  await t('⭐ exclusivity: the card job MAY run behind the snapshot cron and the snapshot dispatch (its cases are upstream results), and is skipped on push, the bookkeeping cron and every other dispatch', () => {
    const may = (r) => r.mayRun.includes(CARD_JOB) && !r.runs.includes(CARD_JOB);
    const skipped = (r) => r.skipped.includes(CARD_JOB);
    return may(started(yml, 'schedule', {}, snapshotCron)) && may(started(yml, 'workflow_dispatch', { [SNAPSHOT_INPUT]: true })) && skipped(started(yml, 'push', {})) && skipped(started(yml, 'schedule', {}, bookkeepingCron)) && [{}, { force: true }, { refresh_version_pr: true }].every((sent) => skipped(started(yml, 'workflow_dispatch', sent)));
  });
  await t('a release.yml without the card job is refused', () => cardAt > 0 && fires(`${yml.slice(0, cardAt)}\n`, `has no \`${CARD_JOB}\``));
  await t('a preflight job without the `refusal` output, or whose output does not read every refusing step, is refused', () => fires(mutPre(/\n {6}refusal: [^\n]*\n/, '\n'), 'has no `refusal` output') && fires(mutPre(/(\n {6}refusal: [^\n]*)\|\| steps\.dry-run\.outputs\.refusal/, '$1'), 'every refusing step'));
  await t('a preflight call without the schedule-only quiet-skip expression is refused, and a bare --quiet-skip (a dispatch would skip quietly) is refused', () => fires(mutPre(new RegExp(`(snapshot-next\\.mjs"? preflight[^\\n]*?)${escapeRe(QUIET_SKIP_EXPRESSION)}`), '$1'), 'quiet-skip expression') && fires(mutPre(new RegExp(`(snapshot-next\\.mjs"? dry-run[^\\n]*?)${escapeRe(QUIET_SKIP_EXPRESSION)}`), '$1 --quiet-skip'), 'outside the schedule-only expression'));
  await t('⛔ --quiet-skip after the approval is refused', () => fires(mutSnap(/(snapshot-next\.mjs"? preflight --main-ref refs\/remotes\/origin\/main --commit "\$COMMIT")/, '$1 --quiet-skip'), 'after the approval every refusal is loud'));
  await t('a preflight job that never reads the stable lane, or reads it twice, is refused; the stable lane after the approval is refused', () => fires(mutPre(new RegExp(`\\n {8}run: ${escapeRe(STABLE_LANE_CALL)}[^\\n]*\\n`), '\n        run: true\n'), 'exactly once') && fires(mutPre(new RegExp(`(\\n {8}run: ${escapeRe(STABLE_LANE_CALL)}[^\\n]*\\n)`), '$1      - run: ' + STABLE_LANE_CALL + '\n'), 'exactly once') && fires(mutSnap(new RegExp(`(\\n {8}run: ${escapeRe(LANE_TOOLING_CALL)} preflight[^\\n]*\\n)`), `$1      - run: ${STABLE_LANE_CALL}\n`), 'pre-queue question'));
  await t('a select step that never records refusal=no-green-commit is refused', () => fires(mutPre(/refusal=no-green-commit/g, 'refusal=no-commit'), 'no-green-commit'));
  // The two branches of the select step's classification, each on its own:
  // the schedule's echo sits inside `if [ "${EVENT_NAME}" = 'schedule' ]` (16
  // spaces), the dispatch's right after its `fi` (14 spaces).
  const SCHEDULE_ECHO = /\n {16}echo "refusal=no-green-commit" >> "\$GITHUB_OUTPUT"\n/;
  const DISPATCH_ECHO = /(\n {14}fi\n) {14}echo "refusal=no-green-commit" >> "\$GITHUB_OUTPUT"\n/;
  await t('⭐ the checked-in select step records refusal=no-green-commit on BOTH branches, and the pins tell them apart', () => {
    const both = SCHEDULE_ECHO.test(yml) && DISPATCH_ECHO.test(yml) && (yml.match(/echo "refusal=no-green-commit" >> "\$GITHUB_OUTPUT"/g) ?? []).length === 2;
    const f = snapshotWiring(yml, sh);
    return both && !f.some((x) => x.includes('no-green-commit'));
  });
  await t('⛔ a select step whose DISPATCH branch records no refusal (the loud refusal would file the card) is refused by the dispatch-branch pin alone', () => {
    const cut = mutPre(DISPATCH_ECHO, '$1');
    const f = cut === yml ? [] : snapshotWiring(cut, sh);
    return cut !== yml && f.some((x) => x.includes('on the DISPATCH branch')) && !f.some((x) => x.includes('on the SCHEDULE branch'));
  });
  await t('a select step whose SCHEDULE branch records no refusal is refused by the schedule-branch pin alone', () => {
    const cut = mutPre(SCHEDULE_ECHO, '\n');
    const f = cut === yml ? [] : snapshotWiring(cut, sh);
    return cut !== yml && f.some((x) => x.includes('on the SCHEDULE branch')) && !f.some((x) => x.includes('on the DISPATCH branch'));
  });
  await t('a select step that no longer classifies by event (the schedule test gone) is refused', () => fires(mutPre(/\n {14}if \[ "\$\{EVENT_NAME\}" = 'schedule' \]; then\n/, '\n              if false; then\n'), 'does not classify'));
  await t('a preflight (either job) without --commit is refused: the same-commit check would not be read', () => fires(mutPre(/(snapshot-next\.mjs"? preflight --main-ref refs\/remotes\/origin\/main) --commit "\$COMMIT"/, '$1'), 'without `--commit`') && fires(mutSnap(/(snapshot-next\.mjs"? preflight --main-ref refs\/remotes\/origin\/main) --commit "\$COMMIT"/, '$1'), 'without `--commit`'));
  await t('a snapshot job that never names the version, names it after the version step, or names it twice, is refused', () => {
    const line = new RegExp(`\\n {8}run: ${escapeRe(NAME_VERSION_CALL)}\\n`);
    const gone = mutSnap(line, '\n        run: true\n');
    return fires(gone, 'name-version') && fires(mutSnap(line, `\n        run: ${NAME_VERSION_CALL} && ${NAME_VERSION_CALL}\n      - run: ${NAME_VERSION_CALL}\n`), 'exactly once') && fires(gone.replace(/(\n {10}pnpm exec changeset version --snapshot next\n)/, `$1          ${NAME_VERSION_CALL}\n`), 'before the version step');
  });
  await t('a snapshot job that never records the commit, records it after the guard, or guards without reading it back, is refused', () => fires(mutSnap(new RegExp(`\\n {8}run: ${escapeRe(RECORD_COMMIT_CALL)}\\n`), '\n        run: true\n'), 'never runs') && fires(mutSnap(new RegExp(`\\n {6}- name: [^\\n]*\\n(?: {8}[^\\n]*\\n)*? {8}run: ${escapeRe(RECORD_COMMIT_CALL)}\\n`), '\n').replace(new RegExp(`(\\n {8}run: ${escapeRe(LANE_TOOLING_CALL)} guard[^\\n]*\\n)`), `$1      - run: ${RECORD_COMMIT_CALL}\n`), 'before the guard') && fires(mutSnap(/(snapshot-next\.mjs"? guard --pack-dir "\$\{RUNNER_TEMP\}\/snapshot-next-pack") --commit "\$COMMIT"/, '$1'), 'read the recorded commit back'));
  await t('⛔ a snapshot job, or a supersede, whose if: does not require an empty `refusal` output is refused: a quiet skip is a GREEN preflight', () => fires(mutSnap(/\n {6}needs\.snapshot-next-preflight\.outputs\.refusal == '' &&\n/, '\n'), `\`${SNAPSHOT_JOB}\`'s \`if:\` does not require`) && fires(mutSup(/\n {6}needs\.snapshot-next-preflight\.outputs\.refusal == '' &&\n/, '\n'), `\`${SUPERSEDE_JOB}\`'s \`if:\` does not require`));
  await t('a card job under success() (which never reaches a failed upstream) is refused, and one that lost a case is refused', () => fires(mutCard(/(\n {4}if: >-\n\s*)always\(\) &&/, '$1success() &&'), 'always()') && fires(mutCard(/ \|\|\n\s*\(needs\.snapshot-next\.result == 'failure' &&\n\s*needs\.snapshot-next\.outputs\.refusal == ''\)/, ''), 'three cases') && fires(mutCard(/ \|\|\n\s*\(needs\.snapshot-next\.result == 'cancelled' &&\n\s*needs\.snapshot-next\.outputs\.version != ''\)/, ''), 'three cases') && fires(mutCard(/ &&\n\s*needs\.snapshot-next\.outputs\.version != ''/, ''), 'three cases'));
  await t('a card job needing the preflight alone, or the supersede too, is refused', () => fires(mutCard(/\n {4}needs: \[snapshot-next-preflight, snapshot-next\]\n/, '\n    needs: [snapshot-next-preflight]\n'), 'nothing else') && fires(mutCard(/\n {4}needs: \[snapshot-next-preflight, snapshot-next\]\n/, '\n    needs: [snapshot-next-preflight, snapshot-next, snapshot-next-supersede]\n'), 'nothing else'));
  await t('a card job without issues: write, with contents: write, with actions: write, or held at an environment is refused', () => fires(mutCard(/\n {6}issues: write\n/, '\n      issues: read\n'), 'issues: write') && fires(mutCard(/(\n {2}snapshot-next-card:[\s\S]*?\n {6})contents: read/, '$1contents: write'), 'contents: read') && fires(mutCard(/(\n {6}issues: write\n)/, '$1      actions: write\n'), 'actions: write') && fires(mutCard(/(\n {4}runs-on: ubuntu-latest\n)/, '$1    environment: release\n'), 'carries an environment'));
  await t('a card job that files through anything but snapshotCardStep of the full-run card module is refused (no second filer)', () => fires(mutCard(new RegExp(escapeRe(CARD_STEP_MODULE), 'g'), 'scripts/ci/snapshot-card.mjs'), 'never a second filer') && fires(mutCard(new RegExp(`\\b${CARD_STEP}\\b`, 'g'), 'fileCardStep'), 'never a second filer'));
  await t('a card job that hands the filer no reason, no commit, no snapshot result or no snapshot refusal is refused', () => ['SNAPSHOT_CARD_REASON', 'SNAPSHOT_CARD_COMMIT', 'SNAPSHOT_CARD_SNAPSHOT_RESULT', 'SNAPSHOT_CARD_SNAPSHOT_REFUSAL', 'SNAPSHOT_CARD_VERSION'].every((key) => fires(mutCard(new RegExp(`\\n {10}${key}: [^\\n]*\\n`), '\n'), key)));
  await t('a card job on the bookkeeping cron, or one that lost its dispatch arm, is refused', () => fires(mutCard(new RegExp(`github\\.event\\.schedule == '${escapeRe(snapshotCron)}'`), `github.event.schedule == '${bookkeepingCron}'`), 'snapshot cron') && fires(mutCard(/ \|\|\n\s*\(github\.event_name == 'workflow_dispatch' && inputs\.snapshot_next &&\n\s*!inputs\.refresh_version_pr\)\)/, ')'), 'dispatch arm'));

  battery('release.yml: the lane\'s tooling runs from the workflow\'s own commit');
  // Header, "Where the tooling runs from": the pins on both jobs, each able to
  // fail, and the copy itself loading from outside the tree.
  const inPre = (text, re, to) => {
    const a = text.indexOf(`\n  ${PREFLIGHT_JOB}:\n`);
    const b = text.indexOf(`\n  ${SNAPSHOT_JOB}:\n`);
    return text.slice(0, a) + text.slice(a, b).replace(re, to) + text.slice(b);
  };
  await t('laneRoot reads the tree from SNAPSHOT_NEXT_ROOT, else the repository this file sits in', () => laneRoot({ [ROOT_ENV]: join(tmpdir(), 'x', '..', 'y') }) === join(tmpdir(), 'y') && laneRoot({}) === resolve(HERE, '../..') && laneRoot({ [ROOT_ENV]: '' }) === resolve(HERE, '../..'));
  await t('⭐ the checked-in jobs take scripts/ off GITHUB_SHA once each (before the detach, before the install), link node_modules, name the tree in the job env, and call the copy alone', () => {
    const preLines = codeLines(jobBlocks(yml).get(PREFLIGHT_JOB));
    const snapLines = codeLines(jobBlocks(yml).get(SNAPSHOT_JOB));
    const once = (lines, s) => lines.filter((l) => l.includes(s)).length === 1;
    const idx = (lines, s) => lines.findIndex((l) => l.includes(s));
    return [preLines, snapLines].every((lines) => once(lines, LANE_TOOLING_TAKE) && once(lines, LANE_TOOLING_LINK) && lines.some((l) => l.trim() === ROOT_ENV_LINE) && !lines.some((l) => /\bnode scripts\/ci\/snapshot-next\.mjs\b/.test(l)) && lines.filter((l) => l.includes(LANE_TOOLING_CALL)).length >= 3)
      && idx(preLines, LANE_TOOLING_TAKE) < idx(preLines, 'git checkout --quiet --detach')
      && idx(snapLines, LANE_TOOLING_TAKE) < idx(snapLines, 'uses: ./.github/actions/setup-workspace')
      && preLines.filter((l) => l.includes(LANE_TOOLING_CALL)).length === 4 && snapLines.filter((l) => l.includes(LANE_TOOLING_CALL)).length === 6;
  });
  await t('⛔ a call off the selected commit\'s tree, in either job, is refused', () => fires(mutPre(`${LANE_TOOLING_CALL} preflight`, 'node scripts/ci/snapshot-next.mjs preflight'), 'off the selected commit') && fires(mutSnap(`${LANE_TOOLING_CALL} record-commit`, 'node scripts/ci/snapshot-next.mjs record-commit'), 'off the selected commit'));
  await t('a take moved after the detach is refused, and a job that never takes the tooling is refused', () => {
    const moved = inPre(inPre(yml, new RegExp(`\\n {10}${escapeRe(LANE_TOOLING_TAKE)}\\n`), '\n          true\n'), /(\n {10}git checkout --quiet --detach "\$commit"\n)/, `$1          ${LANE_TOOLING_TAKE}\n`);
    return fires(moved, 'after the detach') && fires(mutSnap(new RegExp(`\\n {10}${escapeRe(LANE_TOOLING_TAKE)}\\n`), '\n          true\n'), 'exactly once');
  });
  await t('a job without the node_modules link, or without SNAPSHOT_NEXT_ROOT in its env, is refused', () => fires(mutPre(new RegExp(`\\n {10}${escapeRe(LANE_TOOLING_LINK)}\\n`), '\n'), 'never links') && fires(mutSnap(new RegExp(`\\n {6}${escapeRe(ROOT_ENV_LINE)}\\n`), '\n'), 'does not name the tree'));
  await t('⭐ the copy loads from outside the tree (semver through the linked node_modules) and reads the tree from SNAPSHOT_NEXT_ROOT, writing nothing into it', () => {
    const box = mkdtempSync(join(tmpdir(), 'snapshot-next-tooling-'));
    try {
      cpSync(join(REPO_ROOT, 'scripts'), join(box, 'scripts'), { recursive: true });
      symlinkSync(join(REPO_ROOT, 'node_modules'), join(box, 'node_modules'), 'dir');
      const tree = join(box, 'tree');
      mkdirSync(tree);
      const r = run(process.execPath, [join(box, 'scripts/ci/snapshot-next.mjs'), 'record-commit', '--commit', 'c'.repeat(40)], { cwd: box, env: { ...process.env, [ROOT_ENV]: tree, GITHUB_OUTPUT: '' } });
      return r.status === EXIT_PREREQUISITE_NOT_MET && /record-commit failed/.test(r.stderr) && r.stderr.includes(join(tree, '.changeset/config.json')) && readdirSync(tree).length === 0;
    } finally {
      rmSync(box, { recursive: true, force: true });
    }
  });

  battery('supersede: yesterday\'s scheduled prompt is cancelled, nothing else is');
  const NOW = '2026-11-06T13:17:40Z';
  const YDAY = '2026-11-05T13:17:35Z';
  const snapJob = (status, sha = '0123456789ab') => ({ name: `Snapshot next of main ${sha} (awaiting approval)`, status });
  const aRun = (id, over = {}) => ({ id, event: 'schedule', status: 'waiting', createdAt: YDAY, jobs: [snapJob('waiting')], environments: ['release'], ...over });
  const judgeRuns = (runs) => judgeSnapshotPrompts({ runs, currentRunId: '200', currentCreatedAt: NOW });
  await t('⭐ yesterday\'s scheduled prompt, waiting at release, is cancelled, naming its commit', () => {
    const r = judgeRuns([aRun('100')]);
    return r.cancel.length === 1 && r.cancel[0].id === '100' && r.cancel[0].commit === '0123456789ab' && r.untouched.length === 0;
  });
  await t('the calling run is untouched', () => judgeRuns([aRun('200', { createdAt: NOW })]).cancel.length === 0);
  await t('a dispatch run is untouched: a human\'s own act', () => {
    const r = judgeRuns([aRun('100', { event: 'workflow_dispatch' })]);
    return r.cancel.length === 0 && /human/.test(r.untouched[0].reason);
  });
  await t('⛔ an approved run (in_progress) is never touched: a cancel there is the half-published group', () => {
    const r = judgeRuns([aRun('100', { status: 'in_progress', jobs: [snapJob('in_progress')] })]);
    return r.cancel.length === 0 && /started/.test(r.untouched[0].reason);
  });
  await t('⛔ a run holding a stable Publish prompt is never touched, whatever else it holds', () => {
    const r = judgeRuns([aRun('100', { jobs: [{ name: 'Publish 18.4.0 to npm (awaiting approval)', status: 'waiting' }] })]);
    return r.cancel.length === 0 && /stable/.test(r.untouched[0].reason) && PUBLISH_JOB_NAME.test('Publish 18.4.0 to npm (awaiting approval)');
  });
  await t('a run waiting on another environment, or with no snapshot job waiting, is untouched', () => judgeRuns([aRun('100', { environments: ['staging'] })]).cancel.length === 0 && judgeRuns([aRun('100', { jobs: [snapJob('completed')] })]).cancel.length === 0);
  await t('a run no older than the calling one is untouched', () => judgeRuns([aRun('300', { createdAt: '2026-11-07T13:17:35Z' })]).cancel.length === 0);
  await t('two older unapproved proposals are both cancelled (each judged on its own)', () => judgeRuns([aRun('100'), aRun('101', { createdAt: '2026-11-04T13:17:35Z' })]).cancel.length === 2);
  // The live path, with a stubbed Actions API.
  const stubHttp = ({ waiting = [], scheduled = [], runs = {}, cancelStatus = 202, fail = null }) => {
    const seen = [];
    const http = async (method, path) => {
      seen.push({ method, path });
      if (fail && fail.test(path)) return { status: 502, body: 'bad gateway' };
      if (method === 'POST') return { status: cancelStatus, body: null };
      if (/\/runs\?status=waiting/.test(path)) return { status: 200, body: { total_count: waiting.length, workflow_runs: waiting.map((id) => ({ id })) } };
      if (/\/runs\?event=schedule/.test(path)) return { status: 200, body: { workflow_runs: scheduled.map((id) => ({ id })) } };
      const m = /\/actions\/runs\/(\d+)(\/jobs|\/pending_deployments)?/.exec(path);
      if (!m || !runs[m[1]]) return { status: 404, body: {} };
      const r = runs[m[1]];
      if (m[2] === '/jobs') return { status: 200, body: { jobs: r.jobs } };
      if (m[2] === '/pending_deployments') return { status: 200, body: r.environments.map((name) => ({ environment: { name } })) };
      return { status: 200, body: { id: Number(m[1]), event: r.event, status: r.status, created_at: r.createdAt } };
    };
    return { seen, http };
  };
  const liveEnv = { GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '200', GITHUB_TOKEN: 't' };
  const yesterday = { event: 'schedule', status: 'waiting', createdAt: YDAY, jobs: [snapJob('waiting')], environments: ['release'] };
  const today = { event: 'schedule', status: 'in_progress', createdAt: NOW, jobs: [], environments: [] };
  const quiet = () => {};
  const drive = (s, over = {}) => supersede({ workflow: 'release.yml', env: liveEnv, http: s.http, sleep: async () => {}, log: quiet, warn: quiet, ...over });
  await t('⭐ live: the waiting filter empty, the schedule listing names yesterday\'s run, which is read directly and cancelled with ONE POST, exit 0', async () => {
    const s = stubHttp({ scheduled: [200, 100], runs: { 100: yesterday, 200: today } });
    const exit = await drive(s);
    const posts = s.seen.filter((x) => x.method === 'POST');
    return exit === 0 && posts.length === 1 && posts[0].path === '/repos/o/r/actions/runs/100/cancel';
  });
  await t('live: --dry-run judges the same and sends no POST', async () => {
    const s = stubHttp({ waiting: [100], runs: { 100: yesterday, 200: today } });
    return (await drive(s, { dryRun: true })) === 0 && !s.seen.some((x) => x.method === 'POST');
  });
  await t('live: a 409 (finished first) is exit 0; any other cancel answer is exit 1', async () => {
    const a = stubHttp({ waiting: [100], runs: { 100: yesterday, 200: today }, cancelStatus: 409 });
    const b = stubHttp({ waiting: [100], runs: { 100: yesterday, 200: today }, cancelStatus: 500 });
    return (await drive(a)) === 0 && (await drive(b)) === 1;
  });
  await t('live: a listing still answering 5xx after the retries is deferred -- exit 0, nothing cancelled, a warning', async () => {
    const s = stubHttp({ waiting: [100], runs: { 100: yesterday, 200: today }, fail: /status=waiting/ });
    let warned = false;
    const exit = await drive(s, { warn: (m) => { warned = warned || /could not read/.test(m); } });
    return exit === 0 && warned && !s.seen.some((x) => x.method === 'POST');
  });

  battery('release-snapshot-publish.sh, run with a stubbed changeset: npm\'s answer record');
  {
    // The script, copied into a scratch root beside a symlink to the real
    // release-verify-npm.mjs (its imports resolve from the real file, so it
    // reads this repository's workspace). The scratch root holds a stub
    // `node_modules/.bin/changeset` -- the script puts that directory first on
    // PATH -- which records what npm would be handed and writes one npm debug
    // log for the anchor package into the logs dir; a stub dist-tooling scan
    // writes a log of its own wherever npm's logs dir points, so a record
    // started before the scan would hold it. `git` is stubbed to log any call.
    const { ANCHOR_PACKAGE, tarballName, npmRecordDir, resolveVerificationTargets } = await import('../release-verify-npm.mjs');
    const box = mkdtempSync(join(tmpdir(), 'snapshot-next-publish-sh-'));
    try {
      const root = join(box, 'root');
      const bin = join(box, 'bin');
      for (const d of [join(root, 'scripts'), join(root, 'ui/scripts'), join(root, 'node_modules/.bin'), bin]) mkdirSync(d, { recursive: true });
      copyFileSync(PUBLISH_SCRIPT, join(root, 'scripts/release-snapshot-publish.sh'));
      symlinkSync(resolve(HERE, '../release-verify-npm.mjs'), join(root, 'scripts/release-verify-npm.mjs'));
      const anchor = resolveVerificationTargets(listWorkspacePackages(REPO_ROOT)).find((x) => x.name === ANCHOR_PACKAGE);
      writeFileSync(join(root, 'ui/scripts/check-published-dist-tooling.mjs'), [
        "import { appendFileSync, writeFileSync } from 'node:fs';",
        "appendFileSync(process.env.STUB_LOG, `scan ${process.argv.slice(2).join(' ')}\\n`);",
        "if (process.env.npm_config_logs_dir) writeFileSync(`${process.env.npm_config_logs_dir}/scan-debug-0.log`, '0 verbose cli node npm\\n');",
        "process.exit(Number(process.env.STUB_SCAN_EXIT || 0));",
      ].join('\n'));
      writeFileSync(join(root, 'node_modules/.bin/changeset'), [
        '#!/bin/sh',
        'printf \'argv=%s\\nlogs_dir=%s\\nlogs_max=%s\\nglobalconfig=%s\\n\' "$*" "$npm_config_logs_dir" "$npm_config_logs_max" "${npm_config_globalconfig-unset}" > "$STUB_SEEN"',
        `printf '%s\\n' '0 verbose cli node npm' '8 verbose argv "publish" "--ignore-scripts" "${tarballName(anchor.name, anchor.version)}" "--json"' '17 http fetch PUT 200 https://registry.npmjs.org/@objectstack%2fcli 812ms' '26 verbose exit 0' > "$npm_config_logs_dir/2026-11-06T00_00_00_000Z-debug-0.log"`,
        'echo "changeset $*" >> "$STUB_LOG"',
        'exit "${STUB_CHANGESET_EXIT:-0}"',
      ].join('\n'));
      writeFileSync(join(bin, 'git'), '#!/bin/sh\necho "git $*" >> "$STUB_LOG"\n');
      chmodSync(join(root, 'node_modules/.bin/changeset'), 0o755);
      chmodSync(join(bin, 'git'), 0o755);
      const runScript = ({ changesetExit = 0, scanExit = 0 } = {}) => {
        const runnerTemp = mkdtempSync(join(box, 'runner-'));
        const recordDir = npmRecordDir({ RUNNER_TEMP: runnerTemp });
        mkdirSync(recordDir, { recursive: true });
        writeFileSync(join(recordDir, 'stale-debug-0.log'), 'a stale record from another run');
        const seen = join(runnerTemp, 'seen');
        const stubLog = join(runnerTemp, 'log');
        const env = { PATH: `${bin}:${process.env.PATH}`, HOME: box, RUNNER_TEMP: runnerTemp, STUB_SEEN: seen, STUB_LOG: stubLog, STUB_CHANGESET_EXIT: String(changesetExit), STUB_SCAN_EXIT: String(scanExit), npm_config_globalconfig: '/home/runner/.config/pnpm/rc' };
        const r = spawnSync('bash', [join(root, 'scripts/release-snapshot-publish.sh')], { cwd: root, env, encoding: 'utf8' });
        return {
          status: r.status,
          out: `${r.stdout}${r.stderr}`,
          seen: existsSync(seen) ? readFileSync(seen, 'utf8') : '',
          calls: existsSync(stubLog) ? readFileSync(stubLog, 'utf8').trim().split('\n') : [],
          record: existsSync(recordDir) ? readdirSync(recordDir) : [],
          recordDir,
        };
      };
      const good = runScript();
      await t('a clean publish exits 0, after the scan, with the ruling\'s command and no git call', () => good.status === 0 && good.calls.join(' ; ') === `scan --no-build ; changeset ${PUBLISH_COMMAND.replace(/^changeset /, '')}`);
      await t('npm is handed the record dir release-verify-npm.mjs names, its 10-file cap lifted, the inherited globalconfig dropped', () => good.seen.includes(`logs_dir=${good.recordDir}\n`) && good.seen.includes('logs_max=100000\n') && good.seen.includes('globalconfig=unset'));
      await t('the record is emptied first, and the scan\'s npm runs stay out of it: the publish\'s log is the only one', () => good.record.length === 1 && good.record[0].startsWith('2026-11-06'));
      await t('⭐ npm\'s answer for the package is printed, with the count line', () => good.out.includes(`${ANCHOR_PACKAGE}@${anchor.version} — npm ACCEPTED the upload: PUT 200 in 812 ms`) && /npm's answers: 1 of \d+ package\(s\) accepted/.test(good.out));
      const bad = runScript({ changesetExit: 7 });
      await t('a failed publish still prints npm\'s answers, then exits with the publish\'s own status', () => bad.status === 7 && bad.out.includes('npm\'s answer per package'));
      await t('and calls no git at all', () => !bad.calls.some((c) => c.startsWith('git')) && !good.calls.some((c) => c.startsWith('git')));
      const refused = runScript({ scanExit: 1 });
      await t('a red dist-tooling scan stops the script before the record and the publish', () => refused.status === 1 && !refused.calls.some((c) => c.startsWith('changeset')) && refused.record.join() === 'stale-debug-0.log');
    } finally {
      rmSync(box, { recursive: true, force: true });
    }
  }

  // The floor, before the verdict.
  const declaredNames = Object.keys(SELF_TEST_BATTERIES);
  if (declaredNames.length < SELF_TEST_BATTERY_FLOOR) failures.push(`SELF_TEST_BATTERIES declares ${declaredNames.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}`);
  for (const [name, count] of seen) if (!declaredNames.includes(name)) failures.push(`battery "${name}" registered ${count} case(s) but is not declared`);
  for (const name of declaredNames) {
    const count = seen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) failures.push(count === 0 ? `battery "${name}" DID NOT RUN -- 0 cases, ${SELF_TEST_BATTERIES[name]} pinned` : `battery "${name}" registered ${count} case(s), below its floor of ${SELF_TEST_BATTERIES[name]}`);
  }
  if (failures.length) {
    console.error(`snapshot-next self-test FAILED (${failures.length}):\n${failures.map((f) => `  - ${f}`).join('\n')}`);
    return 1;
  }
  const total = [...seen.values()].reduce((a, b) => a + b, 0);
  console.log(`snapshot-next: self-test OK -- ${total} case(s) across ${seen.size} batteries`);
  selfTestReachedVerdict = true;
  return 0;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function argValue(argv, flag) {
  const at = argv.indexOf(flag);
  if (at === -1) return null;
  const value = argv[at + 1];
  return value && !value.startsWith('--') ? value : '';
}

function summary(lines) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  try {
    writeFileSync(file, `${lines.join('\n')}\n`, { flag: 'a' });
  } catch {
    // The summary is a convenience; the log carries every line.
  }
}

/**
 * One reading's verdict, acted on (header, "The quiet skip"): the outputs
 * recorded, the log and the step summary written in the verdict's voice, and
 * the exit code returned. `what` names the reading in the summary heading.
 */
function concludeProposal(what, { verdict, refusals, unread }) {
  writeStepOutputs(verdict.outputs);
  const heading = `### \`next\` snapshot ${what}`;
  if (verdict.verdict === 'pass') {
    summary([`${heading}: pass`, '', `- ${refusals.length} refusal(s), ${unread.length} unread`]);
    return verdict.exit;
  }
  const lines = [...refusals.map((r) => `[${r.kind}] ${r.text}`), ...unread.map((u) => `NOT MEASURED -- ${u}`)];
  if (verdict.verdict === 'skipped') {
    console.log(`::notice::${what}: QUIET SKIP (${verdict.outputs.refusal}) -- ${verdict.outputs.reason}. Nothing was queued and no card is filed; the schedule proposes again tomorrow (ADR-0125, amendment of 2026-11-06).`);
    summary([`${heading}: QUIET SKIP (\`${verdict.outputs.refusal}\`)`, '', ...lines.map((l) => `- ${l}`), '', '- an expected daily outcome: nothing queued, no card; the schedule proposes again tomorrow.']);
    return verdict.exit;
  }
  for (const r of refusals) console.log(`::error::snapshot refused -- [${r.kind}] ${r.text}`);
  for (const u of unread) console.log(`::error::snapshot refused, NOT MEASURED -- ${u}`);
  const label = { 'refused-expected': 'REFUSED (an expected refusal, loud on a dispatch)', refused: 'REFUSED (unexpected)', 'not-measured': 'NOT MEASURED' }[verdict.verdict];
  summary([`${heading}: ${label}`, '', ...lines.map((l) => `- ${l}`)]);
  return verdict.exit;
}

async function main(argv = process.argv.slice(2)) {
  if (argv.includes('--self-test')) {
    const exit = await selfTest();
    if (exit === 0 && !selfTestReachedVerdict) {
      console.error('snapshot-next self-test: selfTest() returned 0 without reaching its verdict -- refusing to report a pass.');
      return 1;
    }
    return exit;
  }
  const mode = argv[0];
  const quietSkip = argv.includes(QUIET_SKIP_FLAG);
  if (mode === 'preflight') {
    const commit = argValue(argv, '--commit') || null;
    if (commit !== null && !/^[0-9a-f]{40}$/.test(commit)) {
      console.error(`::error::preflight --commit needs the selected commit as 40 hex characters (got ${JSON.stringify(commit)})`);
      return EXIT_PREREQUISITE_NOT_MET;
    }
    let report;
    try {
      report = await preflight({ mainRef: argValue(argv, '--main-ref') ?? MAIN_REF, commit });
    } catch (err) {
      const reason = `snapshot preflight NOT MEASURED -- ${err.message}`;
      console.error(`::error::${reason}`);
      writeStepOutputs({ reason });
      return EXIT_PREREQUISITE_NOT_MET;
    }
    const record = argValue(argv, '--record');
    if (record) writeFileSync(record, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`snapshot-next preflight: RC cycle read at the tree and at ${report.mainRef}; ${report.members} fixed-group member(s); \`next\` on ${report.next.anchor} is ${report.next.version ?? 'unset'}${report.next.judged === report.next.version ? '' : `, below the stable ${report.next.judged}, which is judged in its place`}${report.next.commit ? ` (published from ${report.next.commit})` : ''}${commit ? `, candidate ${commit}` : ' (no --commit: the same-commit check is not read)'}; ${report.refusals.length} refusal(s), ${report.unread.length} unread.`);
    return concludeProposal('preflight', { verdict: proposalVerdict({ refusals: report.refusals, unread: report.unread, quietSkip }), refusals: report.refusals, unread: report.unread });
  }
  if (mode === 'stable-lane') {
    const workflow = argValue(argv, '--workflow');
    if (!workflow) {
      console.error('::error::stable-lane needs --workflow FILE (release.yml)');
      return EXIT_PREREQUISITE_NOT_MET;
    }
    let result;
    try {
      result = await stableLane({ workflow });
    } catch (err) {
      const reason = `stable lane NOT MEASURED -- ${err.message}`;
      console.error(`::error::${reason}`);
      writeStepOutputs({ reason });
      return EXIT_PREREQUISITE_NOT_MET;
    }
    console.log(`snapshot-next stable-lane: ${result.read.runs.length} run(s) of ${workflow} read (${result.read.readings}); ${result.refusals.length} refusal(s), ${result.unread.length} unread.`);
    for (const a of result.read.anomalies) console.log(`::warning::${a}`);
    return concludeProposal('stable lane', { verdict: proposalVerdict({ refusals: result.refusals, unread: result.unread, quietSkip }), refusals: result.refusals, unread: result.unread });
  }
  if (mode === 'publish-mode') {
    let result;
    try {
      result = await publishMode();
    } catch (err) {
      const reason = `the release settings NOT MEASURED -- ${err.message}`;
      console.error(`::error::${reason}`);
      writeStepOutputs({ reason });
      return EXIT_PREREQUISITE_NOT_MET;
    }
    if (result.mode === null) {
      const reason = `the automatic publish is switched on but the settings do not hold: ${result.problems.join('; ')}. Fix the settings, or turn \`${AUTOPUBLISH_VARIABLE}\` off to wait for approvals again`;
      console.log(`::error::snapshot refused -- ${reason}`);
      summary(['### `next` snapshot publish mode: REFUSED (unexpected)', '', ...result.problems.map((p) => `- ${p}`)]);
      writeStepOutputs({ reason });
      return EXIT_FINDINGS;
    }
    console.log(`snapshot-next publish-mode: ${result.mode} -- ${result.why}.`);
    summary([`### \`next\` snapshot publish mode: \`${result.mode}\``, '', `- ${result.why}`]);
    writeStepOutputs({ 'publish-mode': result.mode });
    return 0;
  }
  if (mode === 'trusted-publishing') {
    let result;
    try {
      result = await trustedPublishing({ environment: argValue(argv, '--environment') });
    } catch (err) {
      result = { members: 0, problems: [], unread: [err.message] };
    }
    for (const p of result.problems) console.log(`::error::publish refused, nothing was published -- ${p}`);
    if (result.unread.length) console.log(`::error::publish refused, NOT MEASURED, nothing was published -- ${result.unread.length} question(s) without an answer: ${result.unread.join('; ')}`);
    summary([`### Publishing without a token: ${result.problems.length || result.unread.length ? 'REFUSED, nothing was published' : 'pass'}`, '', ...[...result.problems, ...result.unread].map((p) => `- ${p}`)]);
    if (result.problems.length) return EXIT_FINDINGS;
    if (result.unread.length) return EXIT_PREREQUISITE_NOT_MET;
    console.log(`snapshot-next trusted-publishing: npm grants this job a credential for each of the ${result.members} package(s), and no npm token is configured. Nothing was published.`);
    return 0;
  }
  if (mode === 'name-version') {
    try {
      const named = await nameVersion();
      console.log(`snapshot-next name-version: this snapshot is number ${named.number} of ${named.date} (UTC), free on all ${named.members} member(s) -- written into .changeset/config.json, never committed.`);
      return 0;
    } catch (err) {
      console.error(`::error::name-version NOT MEASURED -- ${err.message}`);
      return EXIT_PREREQUISITE_NOT_MET;
    }
  }
  if (mode === 'record-commit') {
    try {
      const commit = argValue(argv, '--commit');
      const n = recordCommit({ commit });
      console.log(`snapshot-next record-commit: gitHead ${commit} written into ${n} manifest(s) -- never committed; the guard reads it back from every packed manifest.`);
      return 0;
    } catch (err) {
      console.error(`::error::record-commit failed -- ${err.message}`);
      return EXIT_PREREQUISITE_NOT_MET;
    }
  }
  if (mode === 'guard') {
    const packDir = argValue(argv, '--pack-dir');
    const commit = argValue(argv, '--commit') || null;
    let report;
    try {
      report = await guard({ packDir: packDir ? resolve(packDir) : null, commit });
    } catch (err) {
      console.error(`::error::snapshot guard NOT MEASURED -- ${err.message}`);
      return EXIT_PREREQUISITE_NOT_MET;
    }
    const out = argValue(argv, '--json-out');
    if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`snapshot-next guard: ${report.members} member(s) at ${report.version ?? 'no single version'} under \`${report.tag}\`; planned ${report.planned}, packed ${report.packed}, ${report.internalRanges} intra-group range(s) checked.`);
    for (const p of report.packages) console.log(`  ${p.name}@${p.version} -> ${p.tag}`);
    for (const p of report.problems) console.log(`::error::snapshot guard -- ${p}`);
    return report.ok ? 0 : EXIT_FINDINGS;
  }
  if (mode === 'verify') {
    const record = argValue(argv, '--record');
    const version = argValue(argv, '--version');
    if (!record || !version) {
      console.error('::error::verify needs --record FILE (the preflight record) and --version V');
      return EXIT_PREREQUISITE_NOT_MET;
    }
    const r = await verify({ recordFile: record, version });
    for (const n of r.notes) console.log(`::warning::${n}`);
    for (const i of r.incidents) console.log(`::error::INCIDENT -- ${i}. A snapshot must never move \`latest\`: report it to the maintainer; never repair it with a counter-publish.`);
    for (const p of r.pending) console.log(`::error::${p}`);
    if (r.incidents.length || r.pending.length) return EXIT_FINDINGS;
    console.log(`snapshot-next verify: every member's \`next\` is ${version}, and no \`latest\` moved to it.`);
    return 0;
  }
  if (mode === 'dry-run') {
    const workflow = argValue(argv, '--workflow');
    try {
      return await dryRun({ readLane: workflow ? () => stableLane({ workflow }) : null, keep: argv.includes('--keep'), mainRef: argValue(argv, '--main-ref') ?? MAIN_REF, quietSkip });
    } catch (err) {
      const reason = `snapshot dry run failed -- ${err.message}`;
      console.error(`::error::${reason}`);
      writeStepOutputs({ reason });
      return EXIT_PREREQUISITE_NOT_MET;
    }
  }
  if (mode === 'supersede') {
    const workflow = argValue(argv, '--workflow');
    if (!workflow) {
      console.error('::error::supersede needs --workflow FILE (release.yml)');
      return EXIT_PREREQUISITE_NOT_MET;
    }
    try {
      return await supersede({ workflow, dryRun: argv.includes('--dry-run') });
    } catch (err) {
      console.error(`::error::snapshot supersede failed -- ${err.message}`);
      return 1;
    }
  }
  console.error(
    'usage: snapshot-next.mjs preflight [--main-ref REF] [--commit SHA] [--record FILE] [--quiet-skip]\n' +
      '       snapshot-next.mjs stable-lane --workflow release.yml [--quiet-skip]\n' +
      '       snapshot-next.mjs name-version\n' +
      '       snapshot-next.mjs record-commit --commit SHA\n' +
      '       snapshot-next.mjs guard [--pack-dir DIR] [--commit SHA] [--json-out FILE]\n' +
      '       snapshot-next.mjs verify --record FILE --version V\n' +
      '       snapshot-next.mjs dry-run [--main-ref REF] [--keep] [--workflow release.yml] [--quiet-skip]\n' +
      '       snapshot-next.mjs supersede --workflow release.yml [--dry-run]\n' +
      '       snapshot-next.mjs publish-mode\n' +
      '       snapshot-next.mjs trusted-publishing --environment npm-next|release\n' +
      '       snapshot-next.mjs --self-test\n' +
      `       (${ROOT_ENV}=DIR names the tree every mode reads, when this file does not sit in it)`,
  );
  return 1;
}

if (isEntrypoint(import.meta.url)) {
  process.exit(await main());
}
