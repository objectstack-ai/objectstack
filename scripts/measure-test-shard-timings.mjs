#!/usr/bin/env node
// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.
//
// measure-test-shard-timings -- turn `turbo run test --summarize` run summaries
// into scripts/test-shard-timings.json, the per-package duration dataset that
// scripts/partition-test-shards.mjs bins the Test Core shards from.
//
// WHY THIS SCRIPT EXISTS AT ALL, AND WHY THE DATASET IS NOT HAND-WRITTEN.
//
// The partitioner used to weigh each package by its TEST-FILE COUNT, on the
// stated theory that per-file fixed cost dominates so file count tracks
// duration. Measured against real queue builds, that proxy holds to about
// +-20% on most packages and is off by ~2.8x on @objectstack/cli (~4.1 s/file
// against a ~1.2-1.4 s/file workspace norm). LPT binning cannot correct an
// input that wrong: in run 32428961038 the six file-count-balanced bins came
// out 5.0/6.2/6.3/13.6/6.3/9.0 minutes -- a 2.7x spread with the algorithm
// working exactly as designed. Balance the right quantity and the spread
// collapses; the bins were never the defect, the weights were.
//
// A hand-written duration table would fix that once and then rot silently, in
// the direction nobody notices: suites only get slower, the table stays put,
// and the shard that drifted heavy looks balanced on paper. So the dataset is
// GENERATED, from data every CI test run already produces, and regenerating it
// is one command against artifacts a green run leaves behind.
//
// THE TWO REFRESH PATHS (both documented in the dataset's own `provenance`):
//
//   From CI, no special run needed. Every Test Core shard passes --summarize
//   and, on merge_group builds, uploads `.turbo/runs/` as the
//   `test-core-run-summary-<shard>-of-<width>` artifact.
//
//   ⚠ ONE RUN IS NOT ENOUGH, AND THIS SENTENCE USED TO SAY IT WAS. It read
//   "download all six from any green queue build and re-run the generator",
//   which is optimistic in a way nobody had measured until the refresh lane ran
//   for real: a single green run yields between 2 and 52 of the ~71 measurable
//   packages, depending on nothing but how warm that run's turbo cache was, and
//   the union of every retained green run converges around 57. The rest are
//   cache HITs, which this file refuses (see the CACHED TASKS rule below). So
//   the honest procedure is:
//
//     node scripts/measure-test-shard-timings.mjs \
//       --run <run-a-id> <run-a-dir>/*.json \
//       --run <run-b-id> <run-b-dir>/*.json \
//       --merge-into scripts/test-shard-timings.json \
//       --out scripts/test-shard-timings.json
//
//   `--run` fences each run: slices are summed within a run and the per-run sums
//   medianed across runs, so a file-sharded package gets the same median
//   treatment as every other package (#16473); undeclared multi-run input is
//   REFUSED rather than resolved by guessing.
//
//   ⚠ AND SEVERAL MEANS THREE PER PACKAGE, NOT THREE RUNS (#22014). A run
//   executes a different slice of the workspace each time, so the count that
//   matters is how many runs EXECUTED a given package. One with fewer than
//   MINIMUM_EXECUTED_RUNS is kept and named in the dataset's `provisional` list;
//   `--spread-out` writes every package's run count and min/median/max for the
//   refresh PR to carry.
//
//   `--merge-into` is what makes a partial measurement sound. A package this
//   pass did not measure keeps its previous weight -- but ONLY when a cache HIT
//   witnesses that its inputs are unchanged, which is the evidence that the old
//   number still describes it. Those packages are named in `carriedOver`.
//   Anything absent for any other reason is simply not in the output, so the
//   caller can name it rather than estimate it.
//
//   PER-TASK WEIGHTS, RECORDED AND NOT YET READ (ruling record 7528888514). A
//   package's weight in `packages` is the SUM of its `test` and `test:repo`
//   windows (#16550). The dataset also carries `taskSeconds` -- per package,
//   each task's weight apart, e.g.
//     "taskSeconds": { "@objectstack/runtime": { "test": 1056.63, "test:repo": 65.96 } }
//   -- computed by the weight's own rules, from the readings the weight is
//   computed from (collectSamples pushes both in one call): a task counts only
//   in a run where every leg of its package was a cache MISS with exit 0,
//   slices are summed within one run before the cross-run median, an
//   incomplete slice set adds nothing, and a `carriedOver` package carries its
//   prior row on the same cache-HIT witness (no row when the prior dataset had
//   none -- never one inferred from the weight). `provisional` covers a row as
//   it covers the weight; the one way a task's depth can fall below its
//   package's is a window whose runs straddle a commit that added or removed
//   the package's `test:repo` task, where that task is medianed over the runs
//   that carried it. ONE READER, `serialFloorOf` in partition-test-shards.mjs
//   (#36646, A1+ PR 2, ruling records 7511834794 and 7528888514): a whole
//   package's heaviest task is its serial floor, which NEEDED and pin 3c judge
//   on. No ceiling, shard width or density cap reads it, and `packages` is
//   byte-for-byte what it was without it.
//
//   `.github/workflows/shard-timings-refresh.yml` does all of this on a weekly
//   timer and opens the PR.
//
//   Locally, on a 4-vCPU box (the hosted runner's shape):
//     pnpm exec turbo run build
//     pnpm exec turbo run test --concurrency=4 --summarize \
//       --filter=!@objectstack/dogfood
//     node scripts/measure-test-shard-timings.mjs .turbo/runs/*.json \
//       --out scripts/test-shard-timings.json
//
// ⛔ CACHED TASKS ARE REFUSED, NOT RECORDED. A `turbo run test` that hits the
// cache replays a stored log in milliseconds and still reports an execution
// window. Recording that window as the suite's cost writes a ~0.1s weight for
// a 6-minute suite -- a wrong number that reads exactly like a right one, and
// the resulting shard is the imbalance this whole file exists to remove. Every
// sample therefore has to carry `cache.status === "MISS"`; a HIT is skipped
// with a named warning, and a run in which NOTHING was a miss exits non-zero
// rather than emitting a dataset built from replays.
//
// Usage:
//   node scripts/measure-test-shard-timings.mjs <summary.json>... [--out <path>]
//   node scripts/measure-test-shard-timings.mjs --run <id> <summary.json>... \
//     --run <id> <summary.json>... [--merge-into <dataset>] [--out <path>] \
//     [--spread-out <path>]
//   node scripts/measure-test-shard-timings.mjs --diff --prior <dataset> \
//     --refreshed <dataset> [--captures <dir>] [--out <path>]
//       the refresh PR's regression section (#22949 ruling E): see
//       "The refresh diff" below
//   node scripts/measure-test-shard-timings.mjs --check-budgets
//       every tracked test file's `test-budget` header, read the way the
//       refresh diff reads it (#46483); exit 1 naming each one it refuses
//   node scripts/measure-test-shard-timings.mjs --self-test

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

// FILE_SHARDED_PACKAGES, PREVIOUS_FILE_SHARDED_PACKAGES and SLICE_ENV are read
// only inside functions: this import is circular (the partitioner imports
// samplesFromSummary from here), so a top-level read would meet an
// uninitialised binding when the partitioner is the entry point.
import {
  countTestFiles,
  FILE_SHARDED_PACKAGES,
  PREVIOUS_FILE_SHARDED_PACKAGES,
  SLICE_ENV,
} from './partition-test-shards.mjs';
import { isEntrypoint } from './invoked-as.mjs';
import { TASK_SECONDS_PROVENANCE, taskSecondsOf } from './measure-test-shard-timings-task-seconds.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = path.join(REPO_ROOT, 'scripts', 'test-shard-timings.json');

// Median, not mean and not max, when a package was sampled more than once.
//
// Mean lets one pathological leg (a runner that lost its CPU to a noisy
// neighbour) drag a package's weight permanently. Max does the same thing
// harder and never comes back down, so the dataset ratchets upward across
// refreshes and the split slowly re-imbalances toward whatever package had the
// unluckiest run. Median needs half the samples to move before the weight
// does, which is the property a balancing input wants.
export function median(values) {
  if (values.length === 0) throw new Error('median: no values');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// The fewest EXECUTED runs a package's weight may rest on before it stops
// being PROVISIONAL (#22014).
//
// "Median, not mean and not max" above is a promise about several samples, and
// for a while the file kept it on paper only: the refresh lane stopped at the
// first run that covered the workspace, so every weight in the dataset was ONE
// observation wearing the median's name. A single run is a sample, not a
// baseline -- measured, `@objectstack/cli` read 1033.74s and 1723.05s an hour
// apart, and `@objectstack/spec` was recorded at 1134.86s while three executed
// windows after it read 1573-1651s. A ceiling set at that weight plus 25% sits
// below every one of them.
//
// Three, and per PACKAGE rather than per refresh, because the unit that varies
// is the package: a scheduled run executes a different slice of the workspace
// each hour (the rest are turbo cache HITs, which this file refuses), so "three
// runs accumulated" can still leave `spec` with one sample if it was replayed in
// the other two. A package is counted once per run that EXECUTED it -- a MISS
// with exit 0, and for a file-sharded package a complete slice set from that
// one run.
//
// ⛔ A weight below this is not REFUSED. It is kept and named in the dataset's
// `provisional` list, beside `carriedOver`: the partitioner still balances on
// it (a fresh single sample is still a measurement of code as it stands), and
// anything that needs a BASELINE rather than a balancing input -- a per-package
// ceiling above all -- reads `provisional` and refuses those entries. Refusing
// the whole refresh instead would throw away every other package's measurement
// over one under-sampled package, which is the silent-rot failure the refresh
// lane exists to end.
export const MINIMUM_EXECUTED_RUNS = 3;

// The headroom of the per-package suite-duration ceiling (#16468). A ruled
// number, not a tunable: the maintainer's ruling put it at 25% over "the
// refreshed measurement", and the ruling that followed read that measurement
// as the package's SLOWEST executed run in the refresh window -- not its
// median, which is this file's weight. Measured on the 21-run refresh that
// landed as 040184752c: 31 of the 71 measured packages had a window maximum
// above median x 1.25, so a ceiling built on the median would have been red on
// the dataset's own runs, the standing-red shape a brake is learned around.
//
// The ceiling travels with the dataset as its own field (`ceilings`), beside
// the weights rather than in place of them: the partitioner and the drift gate
// keep reading `packages` as name -> median, unchanged.
export const CEILING_HEADROOM = 1.25;

// -- Regression detection, from the dataset's own history (#22949 ruling E) --
//
// A package's suite wall on a shared runner measures the RUN's load as much as
// the package: measured, the same package read 82 s on a quiet hour (most of
// the workspace replayed from the turbo cache) and 209 s on a busy one (the
// whole workspace executing after `spec`/`core` landed), 2.56x, while the
// ceiling formula allows 2.0x of weight. So the wall ceiling stopped grading
// (ruling E item 1) and detection moved here: every refresh DIFFS its window
// against the previous dataset, and its PR body names what rose. Three numbers
// carry it, and two of them are the ceiling's own factor on purpose -- one
// ruled factor throughout, never a second tunable:
//
//   RISE_FACTOR                a package whose weight is up by this factor or
//                              more against the previous dataset is a RISE
//                              (ruling E item 2: "up by 25 % or more (the
//                              ceiling's own factor)").
//   DENSITY_COMPARABLE_FACTOR  "COMPARABLE DENSITY", as a number: two windows
//                              are comparable when their mean count of
//                              EXECUTED packages per run (cache replays
//                              excluded) is within this factor of each other
//                              -- 20 and 25 are comparable, 20 and 25.1 are
//                              not. A rise is judged only against a window of
//                              comparable density; anything else is a
//                              baseline, said so in the PR body, never a
//                              finding. The MEAN and not the median because
//                              hourly runs are bimodal (a run after `spec`
//                              lands executes nearly everything, the rest
//                              replay most of it): the median of a bimodal set
//                              jumps from one mode to the other, the mean
//                              moves with the mix, which is what the
//                              contention a weight was measured under follows.
//                              The same factor also bounds the density guard
//                              (diffRefresh): a rise whose share of its runs'
//                              executed total moved by less than it is density
//                              alone, not a finding.
//   FILE_BUDGET_SECONDS        a test file over this many seconds of wall in
//                              the window is listed (objectstack#22998: a file
//                              over 10 s is a card for the owning lane) --
//                              unless it declares a measured budget with its
//                              class (readTestBudget, ruling record
//                              6181973363), and then only over that budget.
//
// ⛔ None of these reds anything. A finding is a card the refresh lane's seat
// files after the bot PR lands (the workflow's header says who files what);
// the build stays green whatever this reads.
export const RISE_FACTOR = CEILING_HEADROOM;
export const DENSITY_COMPARABLE_FACTOR = CEILING_HEADROOM;
export const FILE_BUDGET_SECONDS = 10;

// One package's ceiling from its executed per-run readings in this refresh:
// the slowest of them times the headroom, rounded UP to the hundredth, so the
// rounding can never put the window's own slowest run over its own line.
// A file-sharded package's readings are already per-run SUMS of its slices
// (collectSamples), so this is the slowest whole-suite run, never one slice.
export function ceilingOf(values, headroom = CEILING_HEADROOM) {
  if (!Array.isArray(values) || values.length === 0) throw new Error('ceilingOf: no executed readings');
  return Math.ceil(Math.max(...values) * headroom * 100) / 100;
}

// The per-package ceilings a refresh writes (#16468), and the packages that
// get none, with the reason. Every package in `packages` lands in exactly one
// of the two.
//
//   HELD      a package the prior dataset already gave a ceiling keeps it,
//             byte for byte. A refresh NEVER raises a ceiling -- the ruling
//             is "a ceiling rises only by a ruling", and a refresh that
//             re-derived it from a slower window would raise it by the very
//             growth the ratchet exists to stop (the line ratchets' rule,
//             which the card cites). A raise is a ruled record in
//             scripts/check-test-suite-ceilings.mjs, never an edit here.
//             Nor does a refresh LOWER one: a quieter window is variance, not
//             a faster suite, and a ceiling ratcheted down on variance is red
//             on the next ordinary run.
//   NEW       a package with no prior ceiling, not provisional, and executed
//             in this refresh: its slowest executed run x the headroom.
//   uncapped  `provisional` -- fewer than `minimumRuns` executed runs is not a
//             baseline (#22014), so no ceiling and, per the ruling, no red;
//             `carried` -- re-confirmed by a cache HIT but executed in no run
//             of this window, so there is no slowest run to read. The next
//             refresh that executes it gives it one.
//
// A prior ceiling for a package no longer in `packages` is dropped with it.
export function suiteCeilings({ bySample, packages, provisional, prior = null, headroom = CEILING_HEADROOM }) {
  if (prior !== null) {
    if (typeof prior !== 'object' || Array.isArray(prior)) {
      throw new Error(
        `the prior dataset's \`ceilings\` is ${JSON.stringify(prior)}, not a map of package -> seconds. ` +
          'Refusing to guess which ceilings to hold.'
      );
    }
    for (const [name, seconds] of Object.entries(prior)) {
      if (typeof seconds !== 'number' || !Number.isFinite(seconds) || !(seconds > 0)) {
        throw new Error(
          `the prior dataset's ceiling for ${name} is ${JSON.stringify(seconds)}, not a positive duration. ` +
            'Refusing to hold or replace it by guessing.'
        );
      }
    }
  }
  const short = new Set(provisional);
  const ceilings = {};
  const uncapped = {};
  for (const name of Object.keys(packages).sort((a, b) => a.localeCompare(b, 'en'))) {
    if (prior !== null && Object.hasOwn(prior, name)) {
      ceilings[name] = prior[name];
      continue;
    }
    if (short.has(name)) {
      uncapped[name] = 'provisional';
      continue;
    }
    const values = bySample.get(name);
    if (!values || values.length === 0) {
      uncapped[name] = 'carried';
      continue;
    }
    ceilings[name] = ceilingOf(values, headroom);
  }
  return { ceilings, uncapped };
}

// Which file-level slice a summary's tasks were run as, or null for a whole
// package (#16173).
//
// turbo records the run's passthrough argv on EVERY task record as
// `cliArguments` -- verified on turbo 2.10.10 against a real executed summary,
// not only a `--dry=json` plan: `pnpm turbo run test --filter=<pkg> --summarize
// -- --shard=1/2` writes `"cliArguments": ["--shard=1/2"]` and the child really
// receives `pnpm run test --shard=1/2`. It is a RUN-level field replicated per
// task, which is exactly the granularity this needs: ci.yml runs the sliced
// package in its own turbo invocation, so a summary is either a whole-package
// run or one slice's, never a mix.
//
// ⛔ WHY THIS CANNOT BE SKIPPED. The dataset stores each package's WHOLE cost.
// Once the CLI is sharded k/n, a green queue build leaves n summaries each
// holding ~1/n of it, and the median rule -- correct for repeat measurements of
// one package -- would write one slice's duration as the whole package's
// weight. That is the #16173 defect exactly, re-created by the fix for it, in
// the same silent direction: a number that reads right and is n times too
// small.
export function sliceOfCliArguments(args) {
  if (!Array.isArray(args)) return null;
  for (const arg of args) {
    const m = /^--shard[= ](\d+)\/(\d+)$/.exec(String(arg));
    if (!m) continue;
    const [index, count] = [Number(m[1]), Number(m[2])];
    if (index < 1 || count < 1 || index > count) {
      throw new Error(`a run summary carries an impossible slice spec ${JSON.stringify(arg)}`);
    }
    return { index, count };
  }
  return null;
}

// Which file-level slice a task ran as when the slice travelled in
// `OS_TEST_SHARD` rather than as a passthrough (#19278), or null.
//
// Test Core's slice leg now runs `OS_TEST_SHARD=k/n turbo run test` with NO
// passthrough -- a passthrough is folded into the hash of every task in the run,
// which forced `--only`, which dropped the build closure out of the test's hash
// -- so `cliArguments` is `[]` on that leg and sliceOfCliArguments() above sees
// a WHOLE package. turbo does record the variable, but only as a digest: the
// task's `environmentVariables.configured` carries `OS_TEST_SHARD=` followed by
// the sha256 hex of the value (measured on turbo 2.10.10, executed summaries
// and `--dry=json` alike: `1/16` -> `ece2d97a…`, `1/2` -> `d939926f…`), and
// `OS_TEST_SHARD=` with nothing after it when the value is empty.
//
// So the digest is matched against every slice the partitioner CAN emit for
// that package, or emitted under the map it replaced, and nothing else: `k/n`
// for 1 <= k <= n, for n = FILE_SHARDED_PACKAGES[package] and n =
// PREVIOUS_FILE_SHARDED_PACKAGES[package] from partition-test-shards.mjs. The
// bound is those two closed maps -- n candidates per map that slices the
// package, none for one that does not. The previous map is what lets a run
// made before a map change still be read (its header says why it exists and
// when it decodes nothing); a decoded slice is then summed within its run, so
// an incomplete set still contributes nothing.
//
// ⛔ A digest that matches no candidate is REFUSED, never read as a whole
// package. That is the #16173 direction exactly: one slice's window recorded as
// the package's whole cost, a number that reads right and is n times too small.
// It happens when the map changed twice within a summary's lifetime, or when
// the variable was set by hand to a slice the partitioner does not emit; either
// way the remedy is a summary from a run under the current map.
//
// An empty value is not a slice: the package's vitest config hands vitest an
// empty `shard`, which it ignores, and the package runs whole. A task with no
// `environmentVariables` record at all carries no evidence either way and is
// read as carrying no env slice -- turbo 2.10.10 writes one on every task, and
// the self-test fixtures predate it.
export function sliceOfEnvironment(
  environmentVariables,
  name,
  label,
  sliced = FILE_SHARDED_PACKAGES,
  previous = PREVIOUS_FILE_SHARDED_PACKAGES
) {
  const configured = environmentVariables?.configured;
  if (configured === undefined || configured === null) return null;
  if (!Array.isArray(configured)) {
    throw new Error(`${label}: environmentVariables.configured is not an array -- did the summary format change?`);
  }
  const prefix = `${SLICE_ENV}=`;
  const entry = configured.find((e) => typeof e === 'string' && e.startsWith(prefix));
  if (entry === undefined) return null;
  const digest = entry.slice(prefix.length);
  if (digest === '') return null;
  const counts = [];
  for (const map of [sliced, previous]) {
    const n = Object.hasOwn(map, name) ? map[name] : 1;
    if (n > 1 && !counts.includes(n)) counts.push(n);
  }
  const candidates = [];
  for (const count of counts) {
    for (let index = 1; index <= count; index++) {
      const spec = `${index}/${count}`;
      if (createHash('sha256').update(spec).digest('hex') === digest) return { index, count };
      candidates.push(spec);
    }
  }
  throw new Error(
    `${label}: ${name} ran with ${SLICE_ENV} set (digest ${digest.slice(0, 16)}…), and that digest ` +
      'matches no slice the partitioner can emit for it, or emitted under the map it replaced ' +
      `(${candidates.length ? candidates.join(', ') : 'none: neither FILE_SHARDED_PACKAGES nor PREVIOUS_FILE_SHARDED_PACKAGES slices it'}). ` +
      'Refusing to read the window as a whole-package sample: it is one slice of the suite, and ' +
      'recording it as the whole cost is the #16173 defect. If FILE_SHARDED_PACKAGES changed more ' +
      'than once since this run, refresh from a run made under the current map.'
  );
}

// The slice one measured leg ran as, from either carrier. Both present and
// disagreeing is not a reading to pick from: vitest would have run the CLI's,
// but no workflow here sets both, so it is refused rather than resolved.
function sliceOfLeg(leg, name, label, sliced, previous) {
  const fromArgs = sliceOfCliArguments(leg.cliArguments);
  const fromEnv = sliceOfEnvironment(leg.environmentVariables, name, label, sliced, previous);
  if (fromArgs && fromEnv && (fromArgs.index !== fromEnv.index || fromArgs.count !== fromEnv.count)) {
    throw new Error(
      `${label}: ${name} carries two different slices -- --shard=${fromArgs.index}/${fromArgs.count} ` +
        `in cliArguments and ${fromEnv.index}/${fromEnv.count} in ${SLICE_ENV}. Refusing to guess.`
    );
  }
  return fromArgs ?? fromEnv;
}

// The task names whose windows this file counts as a package's test cost.
// #16550: since #16466, six packages (core, objectql, rest, runtime, spec,
// types) split their suite into `test` and `test:repo` (the repo-scanning
// tests, hashed on the wide inputs) -- TWO task records per package in the
// same run summary, both genuinely part of the suite's cost. `ci.yml` runs
// them together (`turbo run test test:repo`), so a package that has a
// `test:repo` task always has it in the SAME summary as its `test` task.
const SAMPLED_TASKS = ['test', 'test:repo'];

// Pull every genuinely-executed `test` (and, for split packages, `test:repo`)
// task out of one parsed run summary, folded per package into ONE window.
//
// The shape assertions are loud for the same reason the partitioner's are:
// `--summarize` is stable but not contractual, and the failure this script can
// cause is a dataset that looks fine and balances nothing. A summary that
// carries no `tasks` array is a refusal, never an empty result.
//
// `slices` rides alongside `samples` rather than changing its shape: the drift
// gate in partition-test-shards.mjs reads `samples` as name -> seconds and does
// not need it (a shard runs exactly one slice, so its prediction follows from
// the slice map, not from the summary), while buildDataset below cannot record
// a correct weight without it.
//
// #16550: a package's `test` and `test:repo` legs are folded by SUMMING their
// execution windows -- the whole-package cost is both halves together, not
// either alone. The rejection rule composes across the fold rather than being
// re-derived per leg: EVERY leg present for a package must be a cache MISS
// with exit 0, or the WHOLE package is skipped -- one cached or failed leg is
// exactly as disqualifying as a cached or failed `test` used to be on its own.
// Recording one leg's seconds alone (because the other was cached or failed)
// would write a partial suite's cost as the package's whole cost, a reading
// worse than today's undercount by #16466's own defect this card fixes.
export function samplesFromSummary(
  parsed,
  label,
  sliced = FILE_SHARDED_PACKAGES,
  previous = PREVIOUS_FILE_SHARDED_PACKAGES
) {
  const tasks = parsed?.tasks;
  if (!Array.isArray(tasks)) {
    throw new Error(
      `${label}: expected a \`turbo run --summarize\` summary with a {tasks:[...]} array -- ` +
        'is this a run summary at all?'
    );
  }
  // One entry per package, holding whichever of its sampled tasks this
  // summary carries (almost always just `test`; `test` + `test:repo` for a
  // split package). Each leg is recorded as EITHER a seconds+slice-carrier
  // reading, OR a `cached`/`failed` flag -- never both -- so the fold below
  // can tell "this leg disqualifies the package" from "this leg is a real
  // measurement" without re-reading the raw task.
  const legsByPackage = new Map();
  for (const task of tasks) {
    const taskName = task?.task;
    if (!SAMPLED_TASKS.includes(taskName)) continue;
    const name = task.package;
    if (typeof name !== 'string' || name.length === 0) {
      throw new Error(`${label}: a ${taskName} task carries no package name: ${JSON.stringify(task.taskId)}`);
    }
    if (!legsByPackage.has(name)) legsByPackage.set(name, new Map());
    const legs = legsByPackage.get(name);
    if (task?.cache?.status !== 'MISS') {
      legs.set(taskName, { cached: true });
      continue;
    }
    const { startTime, endTime, exitCode } = task.execution ?? {};
    if (typeof startTime !== 'number' || typeof endTime !== 'number') {
      throw new Error(`${label}: ${name}#${taskName} has no execution window to measure`);
    }
    // A failed suite stops early, so its duration is not this package's cost.
    if (exitCode !== 0) {
      legs.set(taskName, { failed: true });
      continue;
    }
    const seconds = (endTime - startTime) / 1000;
    if (!(seconds >= 0)) throw new Error(`${label}: ${name}#${taskName} measured ${seconds}s`);
    legs.set(taskName, { seconds, cliArguments: task.cliArguments, environmentVariables: task.environmentVariables });
  }

  const samples = new Map();
  const skippedCached = [];
  const slices = new Map();
  // Ruling record 7528888514: the same kept legs, each task's seconds APART --
  // name -> Map(task -> seconds), in SAMPLED_TASKS order -- for the dataset's
  // `taskSeconds` field (see buildDataset). Beside `samples`, never in place of
  // it, for the reason `slices` rides beside it: the drift gate and the timing
  // report import this function and read `samples` as name -> seconds. A
  // package enters it on exactly the condition it enters `samples` (every leg a
  // MISS with exit 0), so a per-task reading never exists without the
  // whole-package reading it is a part of.
  const taskSamples = new Map();
  for (const [name, legs] of legsByPackage) {
    const readings = [...legs.values()];
    // Cache wins over failure when both are present: either alone already
    // disqualifies the whole package, and `skippedCached` is what the merge
    // rule in buildDataset() reads as the witness for carrying a prior weight
    // forward -- a package skipped here for ANY reason including a failed
    // sibling leg still needs that witness if one of its legs was a HIT.
    if (readings.some((leg) => leg.cached)) {
      skippedCached.push(name);
      continue;
    }
    if (readings.some((leg) => leg.failed)) continue;
    let seconds = 0;
    let slice = null;
    for (const leg of readings) {
      seconds += leg.seconds;
      // A passthrough slice (`cliArguments`, the nightly tiers) or an
      // `OS_TEST_SHARD` one (Test Core, #19278) -- see sliceOfEnvironment().
      slice ??= sliceOfLeg(leg, name, label, sliced, previous);
    }
    samples.set(name, seconds);
    if (slice) slices.set(name, slice);
    const perTask = new Map();
    for (const taskName of SAMPLED_TASKS) if (legs.has(taskName)) perTask.set(taskName, legs.get(taskName).seconds);
    taskSamples.set(name, perTask);
  }
  return { samples, skippedCached, slices, taskSamples };
}

// The weight an unmeasured package gets: its test-file count times this rate.
//
// Re-derived from the dataset on every refresh rather than pinned, so the one
// number the partitioner falls back on cannot age independently of the numbers
// it was derived from. Median s/file over packages substantial enough for the
// ratio to mean something -- a 0.3s package with one test file would otherwise
// vote on the rate with pure startup noise.
export function fallbackRate(measured, fileCounts) {
  const rates = [];
  for (const [name, seconds] of measured) {
    const files = fileCounts.get(name) ?? 0;
    if (files >= 3 && seconds >= 1) rates.push(seconds / files);
  }
  if (rates.length === 0) {
    throw new Error(
      'fallback rate: no package had both >=3 test files and >=1s measured, so there is ' +
        'nothing to derive a per-file rate from. Refusing to guess one.'
    );
  }
  return Math.round(median(rates) * 1000) / 1000;
}

// Every EXECUTED per-run reading of every package, before any median is taken:
// name -> [seconds, ...], one entry per run that executed the package (#22014).
// buildDataset() medians these into the weights; the refresh PR's spread table
// (renderSpread below) prints them, so the two can never be computed from
// different readings.
export function collectSamples(perSummary) {
  const bySample = new Map();
  const cachedNames = new Set();
  // #22949 ruling E: the same executed readings again, kept per RUN, because
  // the density tag (how many packages a run executed) and each package's share
  // of its run's executed total are both per-run facts (densityOf below). Keyed
  // by the caller's `--run` id, or null for the one implicit group, and
  // registered in input order so the tag list reads newest-first the way the
  // workflow feeds the runs.
  const runReadings = new Map();
  // Ruling record 7528888514: every executed per-run reading of each TASK of a
  // package -- name -> Map(task -> [seconds, ...]) -- pushed in the same call,
  // from the same run, as the whole-package reading it is a part of. So the
  // per-task readings obey every rule the package's do (a cache HIT or failed
  // leg in a run adds neither; slices are summed within a run first; an
  // incomplete slice set adds neither), and buildDataset medians them the way
  // it medians `bySample`.
  const byTaskSample = new Map();
  const push = (name, seconds, run, perTask = null) => {
    if (!bySample.has(name)) bySample.set(name, []);
    bySample.get(name).push(seconds);
    if (!runReadings.has(run)) runReadings.set(run, []);
    runReadings.get(run).push([name, seconds]);
    if (perTask === null) return;
    if (!byTaskSample.has(name)) byTaskSample.set(name, new Map());
    const byTask = byTaskSample.get(name);
    for (const [taskName, taskSeconds] of perTask) {
      if (!byTask.has(taskName)) byTask.set(taskName, []);
      byTask.get(taskName).push(taskSeconds);
    }
  };

  // A file-sharded package (#16173) arrives as n partial windows across n
  // summaries, and the whole-package cost this dataset records is their SUM --
  // not their median, which is the rule for repeat measurements of one package
  // and would write 1/n of the truth here. So slices are held back and summed
  // per (run, package, slice count) set; the sum then enters the median pool as
  // ONE sample per run, which is exactly what an unsliced package contributes
  // per run, so the two rules compose instead of competing.
  //
  // ⛔ THE SUM IS ONLY MEANINGFUL WITHIN ONE RUN (#16473). The order is
  // load-bearing and there is only one correct one: SUM the slices a single run
  // produced, then MEDIAN those per-run sums across runs. Keyed by (package,
  // slice count, index) ALONE -- which is what this ledger used to be -- every
  // run collapses into one entry and BOTH halves break at once, silently:
  //
  //   * the innermost value is overwritten by each successive summary carrying
  //     that index, so the package takes whichever run was read LAST no matter
  //     how many are fed. Measured on three runs giving 400/600/1000s: 1000
  //     recorded, median 600. Every OTHER package in the same refresh gets its
  //     median, so the one package the slicing machinery exists for -- the
  //     heaviest suite in the workspace -- is the single least robust reading
  //     in the file, with no line of output saying so.
  //   * a set completed from slices of DIFFERENT runs is summed as though it
  //     were one measurement. Run B's 1/2=300 and 2/2=300 with run C's 1/2=500
  //     recorded 800s -- a duration no run observed -- and
  //     `skippedIncompleteSlices` stayed EMPTY, because from that ledger's point
  //     of view the set IS complete. It just is not from one run.
  //
  // Both are this file's own signature hazard (a wrong number that reads exactly
  // like a right one) surviving on the axis of WHICH RUN, on the package whose
  // mis-weighting killed a shard twelve times in a day.
  //
  // The grouping key comes from the CALLER, because a run summary carries no run
  // identifier to infer one from: the six artifacts of one CI run are named and
  // fetched together, so the caller is the only actor that knows which is which.
  // An entry with no `run` joins one implicit group -- correct for the ordinary
  // single-run refresh, which is what the scheduled workflow feeds -- and the
  // duplicate refusal below is what keeps that default honest when more than one
  // run is fed without declaring itself.
  const sliceLedger = new Map();
  // The per-task half of each ledger slot (ruling record 7528888514): keyed by
  // the slot's own `seen` map, then by slice index, holding that slice's
  // name -> seconds per task. Kept apart so the ledger above, its duplicate
  // refusal and its sum stay exactly as they were.
  const sliceTaskLedger = new Map();
  for (const { samples, skippedCached, slices, taskSamples, run = null } of perSummary) {
    if (!runReadings.has(run)) runReadings.set(run, []);
    for (const n of skippedCached) cachedNames.add(n);
    for (const [name, seconds] of samples) {
      const slice = slices?.get(name) ?? null;
      const perTask = taskSamples?.get(name) ?? null;
      if (!slice) {
        push(name, seconds, run, perTask);
        continue;
      }
      if (!sliceLedger.has(run)) sliceLedger.set(run, new Map());
      const byName = sliceLedger.get(run);
      if (!byName.has(name)) byName.set(name, new Map());
      const byCount = byName.get(name);
      if (!byCount.has(slice.count)) byCount.set(slice.count, new Map());
      const seen = byCount.get(slice.count);
      // ⛔ REFUSE, never take the last. One run runs each slice exactly once, so
      // a second window for the same (package, slice) means these summaries come
      // from different runs sharing one group -- which is the ambiguity that
      // produced both numbers above. Taking either value, or their sum, records
      // a weight assembled from runs that never happened together.
      if (seen.has(slice.index)) {
        throw new Error(
          `${name} slice ${slice.index}/${slice.count} was measured twice in ` +
            `${run === null ? 'this summary set' : `run ${run}`} (${seen.get(slice.index)}s and ` +
            `${seconds}s). A run runs each slice exactly once, so these summaries come from ` +
            'DIFFERENT runs. Group them with `--run <id>` before each run\'s summaries: slices ' +
            'are summed WITHIN a run and the per-run sums are medianed ACROSS runs. Refusing to ' +
            'pick one, which would record the last run read rather than a median (#16473).'
        );
      }
      seen.set(slice.index, seconds);
      if (!sliceTaskLedger.has(seen)) sliceTaskLedger.set(seen, new Map());
      sliceTaskLedger.get(seen).set(slice.index, perTask);
    }
  }

  // ⛔ An INCOMPLETE slice set is not summed, and completeness is judged WITHIN
  // ONE RUN. Summing 1 of 2 slices would record half a suite as the whole of it
  // -- a wrong number that reads exactly like a right one, which is the hazard
  // this file's cache rule already refuses in the other direction. Borrowing the
  // missing slice from ANOTHER run to complete the set is the same wrong number
  // wearing a complete set's clothes (#16473), so a run that cannot assemble the
  // package on its own contributes nothing rather than something spliced. The
  // package drops out of that run's sample and, if no run could assemble it, out
  // of `packages` entirely -- ESTIMATED from its test-file count like any
  // unmeasured package -- and every partial set is named, with its run, so a
  // refresh built on a partial artifact set is visible in the file rather than
  // inferred from the split going strange three weeks later.
  const incompleteSlices = [];
  for (const [run, byName] of sliceLedger) {
    for (const [name, byCount] of byName) {
      for (const [count, seen] of byCount) {
        if (seen.size === count) {
          // Each task is summed over the slices of this one run, the same
          // SUM-within-a-run as the package's; a slice whose summary carried no
          // per-task map makes the run's per-task reading unknowable, so the
          // run adds none rather than a partial sum.
          const sliceTasks = [...(sliceTaskLedger.get(seen)?.values() ?? [])];
          let perTask = null;
          if (sliceTasks.length === count && sliceTasks.every((t) => t !== null)) {
            perTask = new Map();
            for (const t of sliceTasks) {
              for (const [taskName, taskSeconds] of t) perTask.set(taskName, (perTask.get(taskName) ?? 0) + taskSeconds);
            }
          }
          push(name, [...seen.values()].reduce((a, b) => a + b, 0), run, perTask);
          continue;
        }
        const missing = [];
        for (let i = 1; i <= count; i++) if (!seen.has(i)) missing.push(`${i}/${count}`);
        incompleteSlices.push(
          run === null
            ? `${name} (missing ${missing.join(', ')})`
            : `${name} in run ${run} (missing ${missing.join(', ')})`
        );
      }
    }
  }
  incompleteSlices.sort((a, b) => a.localeCompare(b, 'en'));
  return { bySample, cachedNames, incompleteSlices, runReadings, byTaskSample };
}

// The packages whose weight rests on fewer than `minimumRuns` executed runs
// (#22014). Two ways in, and both are named rather than inferred:
//
//   MEASURED in this pass with fewer readings than the minimum -- the ordinary
//   case, a package the accumulated runs mostly replayed.
//
//   CARRIED from the prior dataset, when that dataset did not establish that
//   the carried weight met the minimum. A carry moves a weight forward
//   unchanged, so it moves its depth forward unchanged too: provisional there
//   stays provisional here. A prior dataset with no `provisional` list at all
//   predates this rule and never recorded a depth -- the one on `main` when it
//   landed rested on a single run -- so its carried weights are provisional
//   too. ⛔ An unrecorded depth is not evidence of meeting the bar.
export function provisionalPackages({ bySample, carriedOver, carryProvisional, minimumRuns }) {
  const names = [];
  for (const [name, values] of bySample) {
    if (values.length < minimumRuns) names.push(name);
  }
  if (carriedOver.length > 0) {
    if (carryProvisional !== null && !Array.isArray(carryProvisional)) {
      throw new Error(
        `the prior dataset's \`provisional\` is ${JSON.stringify(carryProvisional)}, not a list of package names. ` +
          'Refusing to guess which carried weights met the minimum.'
      );
    }
    const priorShort = carryProvisional === null ? null : new Set(carryProvisional);
    for (const name of carriedOver) {
      if (priorShort === null || priorShort.has(name)) names.push(name);
    }
  }
  return [...new Set(names)].sort((a, b) => a.localeCompare(b, 'en'));
}

// The density reading a refresh records (#22949 ruling E, item 2), from the
// per-run executed readings collectSamples keeps:
//
//   runs     one entry per run that EXECUTED at least one package, in input
//            order (newest first, the way the workflow feeds them): its id and
//            `executed`, how many packages it executed -- the run's DENSITY TAG.
//            Cache replays are not executions and do not count (they are not
//            readings at all, see samplesFromSummary), nor does a sliced
//            package whose run could not assemble every slice. A run that
//            executed nothing carries no tag: it contributed no reading to any
//            weight, so it says nothing about the density a weight was measured
//            at. A reading with no `--run` belongs to UNDECLARED_RUN.
//   shares   per package measured in this window: the MEDIAN, over the runs
//            that executed it, of its seconds over that run's executed total
//            (the summed seconds of every package the run executed). The ruled
//            density guard reads this: "a package whose rise is explained by
//            density alone (its share of the run's executed total unchanged
//            within the factor) is not a finding". Four significant digits --
//            a ratio of two shares is what is read, never a share alone.
//
// ⛔ Recorded from the first refresh after ruling E and never reconstructed:
// a dataset written before it has no `density`, and the diff reads that as "no
// density reading" (a BASELINE), never as a density of zero.
export const UNDECLARED_RUN = '(undeclared run)';
export function densityOf(runReadings) {
  const runs = [];
  const sharesByName = new Map();
  for (const [run, readings] of runReadings) {
    if (readings.length === 0) continue;
    const executed = new Set(readings.map(([name]) => name)).size;
    runs.push({ run: run === null ? UNDECLARED_RUN : String(run), executed });
    const total = readings.reduce((sum, [, seconds]) => sum + seconds, 0);
    if (!(total > 0)) continue;
    for (const [name, seconds] of readings) {
      if (!sharesByName.has(name)) sharesByName.set(name, []);
      sharesByName.get(name).push(seconds / total);
    }
  }
  const shares = {};
  for (const name of [...sharesByName.keys()].sort((a, b) => a.localeCompare(b, 'en'))) {
    shares[name] = Number(median(sharesByName.get(name)).toPrecision(4));
  }
  return { runs, shares };
}

// `carryProvisional` is the prior dataset's own `provisional` list, or null when
// that dataset has none (see provisionalPackages above). It matters only for
// carried packages, so a call with no `carryFrom` never reads it.
export function buildDataset({
  perSummary,
  fileCounts,
  provenance,
  carryFrom = null,
  carryProvisional = null,
  // The prior dataset's `ceilings`, or null when it has none -- a dataset
  // written before the ceilings existed, read as "nothing to hold" (#16468).
  carryCeilings = null,
  // The prior dataset's `taskSeconds`, or null when it has none -- a dataset
  // written before the field, whose carried packages then carry no per-task
  // row (ruling record 7528888514).
  carryTaskSeconds = null,
  minimumRuns = MINIMUM_EXECUTED_RUNS,
}) {
  const { bySample, cachedNames, incompleteSlices, runReadings, byTaskSample } = collectSamples(perSummary);

  if (bySample.size === 0) {
    throw new Error(
      'every `test` task in these summaries was a cache hit, a failure or an incomplete slice ' +
        'set, so there is no measurement here -- re-run with a cold cache (or `--force`) before ' +
        'regenerating.'
    );
  }
  const measured = new Map(
    [...bySample.entries()].map(([name, values]) => [name, Math.round(median(values) * 100) / 100])
  );

  // ⛔ A CARRIED WEIGHT NEEDS A CACHE HIT AS ITS WITNESS. NOTHING ELSE CARRIES.
  //
  // Measured on the first two live runs of the refresh lane: NO set of retained
  // green runs measures the whole workspace. The best single run covered 52 of
  // the 71 packages the dataset holds, the accumulation of all seven converged
  // at 57, and the last 14 were turbo cache HITs in every one of them. That is
  // the cache design rather than luck -- the key is namespaced per shard and
  // only main pushes write it, so a package whose inputs have not changed is a
  // HIT, and this file refuses hits rather than recording a replayed ~0.1s
  // window as a suite's cost.
  //
  // So "regenerate" cannot mean "replace". It means MERGE, and the merge is
  // sound for one specific reason: a cache HIT is not missing data, it is
  // POSITIVE EVIDENCE that the package's inputs are unchanged since the run
  // whose output was replayed. Its last measured weight therefore still
  // describes it -- the number is not stale, and turbo is the witness. Carrying
  // it forward preserves this file's whole invariant: every number in it is a
  // real measurement of code as it stands, never an estimate.
  //
  // The witness requirement is what keeps that from becoming a licence to keep
  // anything. A package absent from the summaries for ANY OTHER reason -- it
  // never ran, its suite failed, its slices could not be assembled -- has no
  // evidence behind it, so it is NOT carried. It drops out and the caller's
  // coverage check names it. `skippedAsCached` is exactly the witnessed set, so
  // the carry reads it rather than inventing a second classification.
  const carriedOver = [];
  if (carryFrom) {
    for (const name of Object.keys(carryFrom).sort((a, b) => a.localeCompare(b, 'en'))) {
      if (measured.has(name)) continue;
      if (!cachedNames.has(name)) continue;
      const seconds = carryFrom[name];
      if (typeof seconds !== 'number' || !(seconds >= 0)) continue;
      measured.set(name, seconds);
      carriedOver.push(name);
    }
  }

  const packages = {};
  for (const name of [...measured.keys()].sort((a, b) => a.localeCompare(b, 'en'))) {
    packages[name] = measured.get(name);
  }
  if (!Number.isInteger(minimumRuns) || minimumRuns < 1) {
    throw new Error(`minimumRuns must be a positive integer, got ${JSON.stringify(minimumRuns)}`);
  }
  const provisional = provisionalPackages({ bySample, carriedOver, carryProvisional, minimumRuns });
  const { ceilings, uncapped } = suiteCeilings({ bySample, packages, provisional, prior: carryCeilings });
  const taskSeconds = taskSecondsOf({ byTaskSample, packages, carriedOver, carryTaskSeconds, sampledTasks: SAMPLED_TASKS, median });
  return {
    note:
      'GENERATED by scripts/measure-test-shard-timings.mjs -- do not hand-edit. Per-package ' +
      '`turbo run test` durations in seconds, the balancing input for the Test Core shard ' +
      'split (scripts/partition-test-shards.mjs). See `provenance.refresh` to regenerate. ' +
      'Every weight is a real measurement: the ones in `carriedOver` were measured by an earlier ' +
      'refresh and re-confirmed unchanged by a turbo cache HIT in this one. A weight is the median ' +
      'of the executed runs that measured it; the ones in `provisional` rest on fewer than ' +
      '`provenance.minimumRuns` of them -- fit to balance on, NOT a baseline to set a ceiling from. ' +
      '`ceilings` is each package\'s suite-duration ceiling, graded by scripts/check-test-suite-ceilings.mjs: ' +
      'its slowest executed run in the refresh window that first set it, times `provenance.ceilingHeadroom`, ' +
      'then held by every later refresh -- raised only by a ruling, never by a refresh. `uncapped` names ' +
      'the packages with none, and why. `density` is the window\'s density reading: each run\'s count of ' +
      'executed packages (cache replays excluded) and each measured package\'s median share of its runs\' ' +
      'executed seconds -- what the next refresh\'s diff judges a rise against.',
    // The bar `provisional` was judged against travels with the list, so a
    // reader never has to know which version of this script wrote the file.
    // The ceiling headroom travels the same way (#16468).
    // `taskSeconds` describes its own field here, for the same reason
    // (ruling record 7528888514).
    provenance: { ...provenance, minimumRuns, ceilingHeadroom: CEILING_HEADROOM, taskSeconds: TASK_SECONDS_PROVENANCE },
    secondsPerTestFileFallback: fallbackRate(measured, fileCounts),
    packages,
    skippedAsCached: [...cachedNames].sort((a, b) => a.localeCompare(b, 'en')),
    skippedIncompleteSlices: incompleteSlices,
    // Beside `skippedAsCached` rather than folded into a per-package
    // `measuredAt`, and the choice is forced by the reader: partition-test-
    // shards.mjs reads `packages` as name -> NUMBER (`timings.packages[name] /
    // sliceCount`) and never opens `provenance` at all, so per-package dates
    // would mean changing that shape and every consumer of it. A single
    // `provenance.measuredAt` paired with this list carries the same
    // information and needs no change in the partitioner.
    carriedOver,
    // #22014. The same shape and the same reason as `carriedOver`: a list
    // beside the weights, never a change to them, because the partitioner and
    // the drift gate read `packages` as name -> number. Always present -- an
    // empty list and an absent key must not read the same way, since an absent
    // key is exactly how a dataset that predates this rule is recognised.
    provisional,
    // #16468. The per-package suite-duration ceilings and the packages with
    // none (see suiteCeilings). Beside the weights, never in place of them --
    // the same reason as `carriedOver` and `provisional`. Always present, for
    // the same reason as `provisional`: an ABSENT `ceilings` is how the check
    // recognises a dataset written before the ceilings existed, which it reads
    // as NOT MEASURED rather than as a table with no rows.
    ceilings,
    uncapped,
    // #22949 ruling E. The window's density reading (densityOf): beside the
    // weights, never in place of them, for the same reason as `carriedOver`.
    // Always present, for the same reason as `ceilings`: an ABSENT `density`
    // is how the diff recognises a dataset written before it, which it reads
    // as a BASELINE rather than as a window that executed nothing.
    density: densityOf(runReadings),
    // Ruling record 7528888514. Each package's per-task weights (taskSecondsOf).
    // Beside the weights, never in place of them, for the same reason as
    // `carriedOver`; LAST, so every byte above it is what it was before the
    // field existed. Always present, for the same reason as `ceilings`: an
    // ABSENT `taskSeconds` is how a dataset written before the field is
    // recognised. Nothing reads it yet.
    taskSeconds,
  };
}

// The run-to-run spread of every package, as the Markdown table the refresh
// PR's body carries (#22014). One row per package in the dataset:
//
//   package | runs | min | median | max | max/min | ceiling
//
// where `runs` counts the executed runs behind the weight and the three
// seconds columns are those runs' readings. A carried package has no reading in
// this pass, so it says `carried` instead of inventing numbers; a provisional
// one is marked in its own column. Rows sort by max/min, widest first, so the
// noisiest suites are the ones a reviewer meets first.
//
// `ceiling` (#16468) is the dataset's own `ceilings` entry, `—` for an
// uncapped package with the reason in the last column. A HELD ceiling that this
// window would have set differently says so -- `held; this window: N` -- so the
// reviewer sees the growth a refresh deliberately did not absorb (a raise is a
// ruling), and a window reading already OVER its held ceiling is called out
// rather than left to be inferred from two columns.
//
// ⛔ Kept OUT of the dataset file. Nothing machine-reads a spread -- the
// partitioner and the drift gate read the weights, and the one machine fact a
// baseline needs (did this weight meet the minimum?) is `provisional` -- so the
// numbers go where their only reader is: the PR a person reviews.
export function renderSpread({ bySample, dataset }) {
  const fmt = (n) => n.toFixed(2);
  const provisional = new Set(dataset.provisional);
  const ceilings = dataset.ceilings ?? {};
  const uncapped = dataset.uncapped ?? {};
  const headroom = dataset.provenance?.ceilingHeadroom ?? CEILING_HEADROOM;
  const ceilingCells = (name, values) => {
    const flags = [];
    if (provisional.has(name)) flags.push('provisional');
    if (!Object.hasOwn(ceilings, name)) {
      if (uncapped[name] === 'carried') flags.push('carried: no ceiling');
      return ['—', flags.join('; ')];
    }
    const ceiling = ceilings[name];
    if (values && !provisional.has(name)) {
      const fresh = ceilingOf(values, headroom);
      if (fresh !== ceiling) flags.push(`held; this window: ${fmt(fresh)}`);
      if (Math.max(...values) > ceiling) flags.push('⚠ a window run is OVER its held ceiling');
    }
    return [fmt(ceiling), flags.join('; ')];
  };
  const rows = [];
  for (const name of Object.keys(dataset.packages)) {
    const values = bySample.get(name);
    const [ceilingCell, flag] = ceilingCells(name, values);
    if (!values) {
      rows.push({ ratio: -1, name, cells: [`\`${name}\``, '0', 'carried', 'carried', 'carried', '—', ceilingCell, flag] });
      continue;
    }
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const ratio = lo > 0 ? hi / lo : Number.POSITIVE_INFINITY;
    rows.push({
      ratio,
      name,
      cells: [
        `\`${name}\``,
        String(values.length),
        fmt(lo),
        fmt(Math.round(median(values) * 100) / 100),
        fmt(hi),
        Number.isFinite(ratio) ? `${ratio.toFixed(2)}×` : '∞',
        ceilingCell,
        flag,
      ],
    });
  }
  rows.sort((a, b) => b.ratio - a.ratio || a.name.localeCompare(b.name, 'en'));
  const minimumRuns = dataset.provenance?.minimumRuns;
  const lines = [
    `Each package's executed runs in this refresh (minimum ${minimumRuns}), the spread of its readings in seconds, ` +
      `and the suite-duration ceiling \`Test Core\` grades it against: its slowest executed run x ${headroom} when ` +
      'first set, then held by every refresh -- a ceiling is raised only by a ruling.',
    '',
    '| package | runs | min s | median s | max s | max/min | ceiling s | |',
    '|---|--:|--:|--:|--:|--:|--:|---|',
    ...rows.map((r) => `| ${r.cells.join(' | ')} |`),
  ];
  return `${lines.join('\n')}\n`;
}

// -- The refresh diff (#22949 ruling E, items 2 and 3) -----------------------
//
// What a refresh PR says about REGRESSIONS, now that the wall ceiling only
// reports (ruling E item 1). Three readings, all of them reads of numbers the
// lane already has -- nothing here measures anything new:
//
//   RISES     every package whose weight in this window is up by RISE_FACTOR
//             or more against the previous dataset (the one on `main` before
//             the refresh), with both numbers and the package's slowest file
//             in the window. Each rise carries a VERDICT; only `finding` is a
//             card (see diffRefresh for the rest).
//   DOWNS     one line: how many packages got lighter, naming the ones down by
//             the same factor.
//   FILES     every test file over FILE_BUDGET_SECONDS of wall in the window,
//             or over the budget it declares (readTestBudget), with its
//             package and its slowest run (objectstack#22998).
//
// ⚠ THE PER-FILE READING IS NOT IN THE DATASET, although ruling E reads it as
// if it were. The dataset holds per-PACKAGE weights only; the `Slowest
// file:` line the ceiling check prints comes from the per-shard captures
// `report-test-timings.mjs --capture` writes in every Test Core shard and
// uploads as `test-core-timings-<n>-of-<width>` -- the SAME runs this refresh reads,
// retained exactly as long as their run summaries (1 day). So the refresh lane
// downloads those captures beside the summaries and this reads them: still a
// read of an existing measurement, never a second test run. A run whose
// captures did not arrive is named; a package with no file line in the window
// is named with the reason (carried: every run replayed it, so its file lines
// are replays of a duration measured outside the window; or executed with no
// vitest file line captured).
//
// ⛔ Nothing here exits non-zero on a reading. A rise, a finding or a file over
// budget is a card the refresh lane's seat files after the PR lands -- never a
// red build. The only non-zero exit is a REFUSAL: a dataset whose `density` is
// present but malformed was generated, so a malformed one is a defect; and a
// test file's budget declaration that is malformed was written to be read, so
// reading past it would hold that file to a line its author did not declare.

// The window density a dataset recorded (densityOf), with its mean executed
// packages per run, or null when the dataset predates ruling E and carries no
// `density` at all -- a BASELINE, never a density of zero.
export function windowDensity(dataset, label = 'dataset') {
  if (!dataset || typeof dataset !== 'object' || Array.isArray(dataset)) {
    throw new Error(`${label}: not a JSON object`);
  }
  if (!Object.hasOwn(dataset, 'density')) return null;
  const runs = dataset.density?.runs;
  const shares = dataset.density?.shares;
  const runShaped = (r) => typeof r?.run === 'string' && Number.isInteger(r?.executed) && r.executed >= 1;
  if (!Array.isArray(runs) || runs.length === 0 || !runs.every(runShaped)) {
    throw new Error(
      `${label}: \`density.runs\` is ${JSON.stringify(runs)}, not a non-empty list of {run, executed >= 1}. ` +
        'It is generated: regenerate the dataset rather than reading a guess out of it.'
    );
  }
  const shareShaped = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (!shares || typeof shares !== 'object' || Array.isArray(shares) || !Object.values(shares).every(shareShaped)) {
    throw new Error(
      `${label}: \`density.shares\` is not a map of package -> share of its runs' executed total. ` +
        'It is generated: regenerate the dataset rather than reading a guess out of it.'
    );
  }
  const mean = runs.reduce((sum, r) => sum + r.executed, 0) / runs.length;
  return { runs, shares, mean };
}

// "Comparable density", as the number DENSITY_COMPARABLE_FACTOR says: the two
// windows' mean executed packages per run are within the factor of each other.
// A mean of zero is not a density anything is comparable with.
export function densityComparable(a, b, factor = DENSITY_COMPARABLE_FACTOR) {
  if (!(a > 0) || !(b > 0)) return false;
  return Math.max(a, b) <= Math.min(a, b) * factor;
}

// The verdict each rise carries. Only FINDING is a card.
export const RISE_VERDICTS = Object.freeze({
  finding: 'finding',
  densityOnly: 'density only',
  provisional: 'provisional',
  noShare: 'no prior share',
  baseline: 'baseline',
});

// The weight diff and its density guard (#22949 ruling E, item 2).
//
// A package is compared only when both datasets weigh it and THIS window
// executed it: a carried weight is the prior number moved forward by a cache
// HIT, so it cannot have risen, and is counted rather than compared. A rise is
// `after >= before x factor`. Its verdict, in this order:
//
//   baseline       no rise in this diff is judged: the previous dataset has
//                  no density reading (it predates ruling E -- the FIRST diff
//                  after this lands reads exactly that), or the two windows
//                  are not of comparable density (DENSITY_COMPARABLE_FACTOR).
//                  `baseline` says which, and the PR body says so.
//   provisional    either weight rests on fewer than MINIMUM_EXECUTED_RUNS
//                  executed runs -- "fit to balance on, NOT a baseline".
//   no prior share the package has no share in one of the two readings (the
//                  previous window carried it, so no run of that window
//                  executed it): the guard cannot be read, so not a card.
//   density only   THE GUARD. Its share of its runs' executed total moved by
//                  less than the factor: the whole run got slower around it,
//                  which is load, not the package. Not a finding.
//   finding        up by the factor AND its share up by the factor too: the
//                  package grew against the rest of the runs it ran in. A card.
export function diffRefresh({ prior, refreshed, factor = RISE_FACTOR, comparableFactor = DENSITY_COMPARABLE_FACTOR }) {
  for (const [label, d] of [
    ['the previous dataset', prior],
    ['the refreshed dataset', refreshed],
  ]) {
    if (!d || typeof d.packages !== 'object' || d.packages === null || Array.isArray(d.packages)) {
      throw new Error(`${label}: expected {packages:{"<name>":<seconds>}} -- is this a shard-timings dataset at all?`);
    }
  }
  const densityPrior = windowDensity(prior, 'the previous dataset');
  const densityNow = windowDensity(refreshed, 'the refreshed dataset');
  const comparable =
    densityPrior !== null && densityNow !== null && densityComparable(densityPrior.mean, densityNow.mean, comparableFactor);
  let baseline = null;
  if (densityNow === null) {
    baseline =
      'the refreshed dataset carries no density reading -- it was written by a generator that predates ruling E, ' +
      'so neither window can be tagged';
  } else if (densityPrior === null) {
    baseline =
      'the previous dataset carries no density reading -- it was written before ruling E, so this window is the ' +
      'first one with a density reading and becomes the baseline the next refresh is judged against';
  } else if (!comparable) {
    baseline =
      `the two windows are not of comparable density -- ${densityNow.mean.toFixed(1)} executed packages per run ` +
      `against ${densityPrior.mean.toFixed(1)} (${(Math.max(densityNow.mean, densityPrior.mean) / Math.min(densityNow.mean, densityPrior.mean)).toFixed(2)}x, ` +
      `over the ${comparableFactor}x that "comparable" allows) -- so this window becomes the baseline instead`;
  }
  const carriedNow = new Set(refreshed.carriedOver ?? []);
  const provisional = new Set([...(refreshed.provisional ?? []), ...(prior.provisional ?? [])]);
  const before = prior.packages;
  const after = refreshed.packages;
  const rises = [];
  const downs = [];
  const carried = [];
  const added = [];
  const removed = [];
  const unrated = [];
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort((a, b) => a.localeCompare(b, 'en'));
  for (const name of names) {
    if (!Object.hasOwn(before, name)) {
      added.push(name);
      continue;
    }
    if (!Object.hasOwn(after, name)) {
      removed.push(name);
      continue;
    }
    if (carriedNow.has(name)) {
      carried.push(name);
      continue;
    }
    const b = before[name];
    const a = after[name];
    if (typeof b !== 'number' || typeof a !== 'number' || !(b > 0) || !(a >= 0)) {
      unrated.push(name);
      continue;
    }
    const ratio = a / b;
    if (a < b) {
      downs.push({ name, before: b, after: a, ratio });
      continue;
    }
    if (!(a >= b * factor)) continue;
    const shareBefore = densityPrior?.shares[name];
    const shareAfter = densityNow?.shares[name];
    const shareRatio = shareBefore > 0 && shareAfter >= 0 ? shareAfter / shareBefore : null;
    let verdict;
    if (baseline !== null) verdict = RISE_VERDICTS.baseline;
    else if (provisional.has(name)) verdict = RISE_VERDICTS.provisional;
    else if (shareRatio === null) verdict = RISE_VERDICTS.noShare;
    else if (shareAfter >= shareBefore * factor) verdict = RISE_VERDICTS.finding;
    else verdict = RISE_VERDICTS.densityOnly;
    rises.push({ name, before: b, after: a, ratio, shareBefore: shareBefore ?? null, shareAfter: shareAfter ?? null, shareRatio, verdict });
  }
  rises.sort((x, y) => y.ratio - x.ratio || x.name.localeCompare(y.name, 'en'));
  downs.sort((x, y) => x.ratio - y.ratio || x.name.localeCompare(y.name, 'en'));
  return {
    factor,
    comparableFactor,
    density: { prior: densityPrior, now: densityNow, comparable },
    baseline,
    rises,
    findings: rises.filter((r) => r.verdict === RISE_VERDICTS.finding),
    downs,
    carried,
    added,
    removed,
    unrated,
  };
}

// The schema `report-test-timings.mjs --capture` writes (its CAPTURE_SCHEMA).
// Spelled here rather than imported: that module imports this one, and the
// captures are an ARTIFACT contract, read from disk -- a capture under any
// other schema is named as a problem, never read, so a format change reads
// NOT MEASURED loudly instead of an empty list quietly.
//
// Joined rather than written as one quoted literal, because a quoted
// `name/1` at module scope is path-shaped and the dispatch derivation would
// read it as a population this script declares (check:declared-population-
// live refuses exactly that: a declaration that reaches no tracked path). The
// marker below is the declaration this script does make:
// dispatch-gates: wide-population -- `--check-budgets` (lint.yml, every change) reads every tracked `*.test.*` / `*.spec.*` source, listed by `git ls-files` under every root that holds one; that is a file kind and not a subtree, so no glob places it, and a root spelled here would name this gate for nearly every card. A card that adds or edits a test file's `test-budget` header owes the command. The other modes add no path of their own: the --self-test drives in-memory fixtures and a temp dir, and reads the tracked tree only through the workspace index (every package manifest, to resolve two packages by name) and one package's test-file count, the resolver's own depth fixture; the generator and --diff run only in the refresh workflow, and beside the paths it hands them on argv they read the workspace's package manifests, the generator to count each package's test files and --diff to read the budget declaration of each test file its window read over 10 s; that workflow's own pull_request paths trigger names this file
export const TIMING_CAPTURE_SCHEMA = ['test-timing-capture', 1].join('/');

// The per-shard captures of the window's runs, laid out by the refresh lane as
// <dir>/<run id>/<anything>/*.json. `present` is false when the directory
// itself is absent -- nothing was downloaded at all, which the renderer says.
export function readWindowCaptures(dir) {
  const byRun = new Map();
  const problems = [];
  let runDirs;
  try {
    runDirs = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, 'en'));
  } catch {
    return { byRun, problems: [`no capture directory at ${dir}`], present: false };
  }
  const walk = (d, into) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) {
        walk(p, into);
        continue;
      }
      if (!entry.name.endsWith('.json')) continue;
      let parsed;
      try {
        parsed = JSON.parse(readFileSync(p, 'utf8'));
      } catch (err) {
        problems.push(`${path.relative(dir, p)}: unreadable (${err?.message ?? String(err)})`);
        continue;
      }
      if (parsed?.schema !== TIMING_CAPTURE_SCHEMA) {
        problems.push(
          `${path.relative(dir, p)}: declares schema ${JSON.stringify(parsed?.schema ?? null)}, not ${TIMING_CAPTURE_SCHEMA}`
        );
        continue;
      }
      into.push(parsed);
    }
  };
  for (const run of runDirs) {
    const captures = [];
    walk(path.join(dir, run), captures);
    byRun.set(run, captures);
  }
  return { byRun, problems, present: true };
}

// -- A test file's own measured budget (ruling records 6181973363, 6212133431) --
//
// Three classes of test file cannot fit the 10 s line without being weakened:
// one that spawns the real producer (a gate, a generator) once per
// single-cause fixture, and one whose subject is every module of its package
// (both ruling record 6181973363, letter B); and one whose floor is a single
// compile of its package's type graph, every probe after the first reading
// that one program (ruling record 6212133431, letter A, which adds this class
// and changes nothing else). A file of any class carries its own budget in
// place of the line, as ONE line in its header, and is listed only when the
// window reads it above it:
//
//   // test-budget: SECONDS — CLASS: REASON
//
//   SECONDS  the measured CI reading x CEILING_HEADROOM, rounded UP to the
//            next 10 s: a whole number, a multiple of 10, above
//            FILE_BUDGET_SECONDS (one at or under the line lifts nothing). It
//            rises only by a PR that re-measures and says why in REASON.
//   CLASS    exactly one of TEST_BUDGET_CLASSES, spelled as its ruling names it.
//   REASON   why the file is of that class; not empty.
//
// The separators are an em dash between single spaces, and a colon and a space
// after the class. The HEADER is the file's leading run of blank lines, `//`
// lines and block comments, up to its first line of code, and the declaration
// is a `//` line in it, at column 0. No table and no second artefact: the
// declaration is the record.
//
// ⛔ A declaration this cannot read is REFUSED, never skipped. A comment line
// whose text opens with `test-budget:` (any case; `test budget` and
// `test_budget` too) is a declaration attempt, and one that is not the grammar
// above, a second one, or one below the header throws with the file and the
// line. Skipped, it would hold the file to the 10 s line while its author
// believes otherwise; read leniently, it would exempt a file on a budget
// nobody can see was mis-declared.
export const TEST_BUDGET_CLASSES = Object.freeze([
  'spawns the real producer once per single-cause fixture',
  'whole-package import',
  'compiles the package type graph once',
]);
const TEST_BUDGET_ATTEMPT = /^(?:\/\/+|\/\*+|\*)\s*test[-_ ]?budget\s*:/i;
const TEST_BUDGET_LINE = /^\/\/ test-budget: (\S+) — ([^:]+): (.*)$/u;

// The declaration in one test file's text: { seconds, cls, reason, line }, or
// null when it declares none. `label` names the file in a refusal.
export function readTestBudget(text, label) {
  const refuse = (line, why) => {
    throw new Error(
      `${label}:${line}: ${why}. A test file's budget is ONE header line, \`// test-budget: SECONDS — CLASS: REASON\` ` +
        `(ruling records 6181973363 and 6212133431): SECONDS is the measured CI reading x ${CEILING_HEADROOM} rounded up to the next 10 s, ` +
        `above the ${FILE_BUDGET_SECONDS} s line; CLASS is one of ${TEST_BUDGET_CLASSES.map((c) => `"${c}"`).join(', ')}; ` +
        'REASON is not empty. Refusing to guess which budget the file is held to.'
    );
  };
  let found = null;
  let header = true;
  let inBlock = false;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (header) {
      if (inBlock) inBlock = !t.includes('*/');
      else if (t.startsWith('/*')) inBlock = !t.slice(2).includes('*/');
      else if (t !== '' && !t.startsWith('//') && !(i === 0 && t.startsWith('#!'))) header = false;
    }
    if (!TEST_BUDGET_ATTEMPT.test(t)) continue;
    const line = i + 1;
    if (!header) refuse(line, "a test-budget line below the file's header, where no reader looks for it");
    if (found !== null) refuse(line, `a second test-budget line (the first is line ${found.line})`);
    const m = TEST_BUDGET_LINE.exec(lines[i]);
    if (!m) refuse(line, `\`${t}\` is not the declaration's grammar`);
    const [, number, cls, reason] = m;
    if (!/^[1-9]\d*$/.test(number)) refuse(line, `the budget \`${number}\` is not a whole number of seconds`);
    const seconds = Number(number);
    if (seconds % 10 !== 0) refuse(line, `the budget ${seconds} s is not on the 10 s grid`);
    if (seconds <= FILE_BUDGET_SECONDS) refuse(line, `the budget ${seconds} s does not lift the ${FILE_BUDGET_SECONDS} s line`);
    if (!TEST_BUDGET_CLASSES.includes(cls)) refuse(line, `the class "${cls}" is none of the ${TEST_BUDGET_CLASSES.length} classes the rulings name`);
    if (reason.trim() === '') refuse(line, 'the reason is empty');
    found = { seconds, cls, reason: reason.trim(), line };
  }
  return found;
}

// -- Every declaration in the tree, on the change that writes it (#46483) ----
//
// The refresh diff asks a file for its declaration only once the window reads
// it over FILE_BUDGET_SECONDS, once a week and after the merge. So a header it
// refuses landed green, sat unseen while its file was fast, and then ended the
// whole weekly diff: on the data of 2026-12-28 eleven files carried one, and
// the diff named only the first it met. `--check-budgets` reads every test
// file git tracks with the same readTestBudget(), whatever the file's speed,
// and names every refusal in one run. lint.yml runs it on every pull request.
//
// It judges the header alone: whether SECONDS still covers the file is the
// refresh diff's reading, and no runner's load can turn this check red.
//
// ⛔ A population it cannot read is refused, never read as a clean tree: a
// failed `git ls-files`, a tracked test file that is not on disk, and a tree
// with no test file or no declaration in it at all.
const TRACKED_TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

// The declarations in `files` (repo-relative paths), read through `readText`:
// { files, declared, problems }, one problem per file readTestBudget() refuses.
export function testBudgetHeaders(files, readText) {
  const tests = files.filter((f) => TRACKED_TEST_FILE.test(f));
  let declared = 0;
  const problems = [];
  for (const file of tests) {
    const text = readText(file);
    try {
      if (readTestBudget(text, file) !== null) declared += 1;
    } catch (err) {
      problems.push(String(err?.message ?? err));
    }
  }
  return { files: tests.length, declared, problems };
}

export function checkBudgetsMain({ root = REPO_ROOT, log = console.log, error = console.error } = {}) {
  const listed = spawnSync('git', ['ls-files', '-z', '--cached'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (listed.error || listed.status !== 0) {
    throw new Error(`--check-budgets: git ls-files failed in ${root}: ${listed.error?.message ?? String(listed.stderr).trim()}`);
  }
  const read = testBudgetHeaders(listed.stdout.split('\0').filter(Boolean), (file) => readFileSync(path.join(root, file), 'utf8'));
  if (read.problems.length > 0) {
    error(`measure-test-shard-timings --check-budgets: ${read.problems.length} of ${read.files} tracked test file(s) carry a test-budget line that cannot be read:`);
    for (const p of read.problems) error(`  - ${p}`);
    error('A file at or under the line needs no declaration: delete the line. A comment that only opens with the words is re-wrapped.');
    return 1;
  }
  if (read.declared === 0) {
    throw new Error(`--check-budgets: ${read.files} tracked test file(s) under ${root} and no test-budget declaration among them, so nothing was checked`);
  }
  log(`measure-test-shard-timings --check-budgets: OK (${read.declared} declaration(s) in ${read.files} tracked test files)`);
  return 0;
}

// One captured file row's declaration, read from this checkout. A row names
// its package and the path vitest printed, relative to that package's own
// directory (vitest's root), so the file is the package's directory plus that
// path. A file no longer there -- renamed or deleted since the window ran --
// has no declaration to read: `{ absent }`, so the 10 s line holds and the
// body names the file. Never a crash, and never an exemption.
export function declaredBudgetInTree(pkg, file, packageDir = packageDirForName) {
  const dir = packageDir(pkg);
  if (dir === null) return { absent: 'no workspace package by that name in this checkout' };
  const at = path.join(dir, file);
  let text;
  try {
    text = readFileSync(at, 'utf8');
  } catch {
    return { absent: `no file at ${path.relative(REPO_ROOT, at)} in this checkout` };
  }
  return readTestBudget(text, path.relative(REPO_ROOT, at));
}

// Every test file over the budget in the window (#22949 ruling E, item 3; the
// budget is objectstack#22998's), and each package's slowest file.
//
// ⛔ REPLAYED ROWS ARE EXCLUDED. A capture keeps a cache HIT's file lines and
// marks them `replayed` (report-test-timings.mjs says why: they are true
// durations of the run that FILLED the cache). That run is not in this window
// and its density is unknown, so a replayed row is not a reading of this
// window -- the same rule the weights follow.
//
// A file the window reads over `budgetSeconds` is asked for its declaration
// (`declaredBudget(pkg, file)`: a readTestBudget result, null, or `{ absent }`)
// and is then held to the budget it declares. No other file is asked: a
// declaration cannot lift a file the line does not list, so nothing else
// depends on it.
export function windowFiles({ byRun, runs, dataset, budgetSeconds = FILE_BUDGET_SECONDS, declaredBudget = () => null }) {
  const entries = new Map();
  const measuredPackages = new Set();
  const runsWithoutCapture = [];
  const problems = [];
  let replayedRows = 0;
  let measuredRows = 0;
  for (const run of runs) {
    const captures = byRun.get(run) ?? [];
    if (captures.length === 0) {
      runsWithoutCapture.push(run);
      continue;
    }
    for (const capture of captures) {
      for (const row of capture.files ?? []) {
        if (row?.replayed === true) {
          replayedRows += 1;
          continue;
        }
        if (typeof row?.pkg !== 'string' || typeof row?.file !== 'string' || !Number.isFinite(row?.ms)) {
          problems.push(`run ${run}: a file row without a package, a path or a duration (${JSON.stringify(row)})`);
          continue;
        }
        measuredRows += 1;
        measuredPackages.add(row.pkg);
        const project = typeof row.project === 'string' && row.project.length > 0 ? row.project : null;
        const key = JSON.stringify([row.pkg, project, row.file]);
        if (!entries.has(key)) {
          entries.set(key, { pkg: row.pkg, file: row.file, project, slowest: null, runsSeen: new Set(), msByRun: new Map() });
        }
        const entry = entries.get(key);
        entry.runsSeen.add(run);
        entry.msByRun.set(run, Math.max(entry.msByRun.get(run) ?? 0, row.ms));
        if (entry.slowest === null || row.ms > entry.slowest.ms) entry.slowest = { run, ms: row.ms };
      }
    }
  }
  const all = [...entries.values()].sort(
    (a, b) => b.slowest.ms - a.slowest.ms || a.pkg.localeCompare(b.pkg, 'en') || a.file.localeCompare(b.file, 'en')
  );
  const declared = [];
  const budgetNotRead = [];
  for (const e of all) {
    e.budgetSeconds = budgetSeconds;
    e.declared = null;
    if (e.slowest.ms > budgetSeconds * 1000) {
      const d = declaredBudget(e.pkg, e.file);
      if (d?.absent) budgetNotRead.push({ pkg: e.pkg, file: e.file, why: d.absent });
      else if (d) {
        e.declared = d;
        e.budgetSeconds = d.seconds;
        declared.push(e);
      }
    }
    e.runsOver = new Set([...e.msByRun].filter(([, ms]) => ms > e.budgetSeconds * 1000).map(([run]) => run));
  }
  const over = all.filter((e) => e.slowest.ms > e.budgetSeconds * 1000);
  const slowestByPackage = new Map();
  for (const e of all) if (!slowestByPackage.has(e.pkg)) slowestByPackage.set(e.pkg, e);
  const carriedOver = new Set(dataset?.carriedOver ?? []);
  const withoutReading = { carried: [], noFileLine: [] };
  for (const name of Object.keys(dataset?.packages ?? {}).sort((a, b) => a.localeCompare(b, 'en'))) {
    if (measuredPackages.has(name)) continue;
    (carriedOver.has(name) ? withoutReading.carried : withoutReading.noFileLine).push(name);
  }
  return {
    budgetSeconds,
    over,
    declared,
    budgetNotRead,
    slowestByPackage,
    runsRead: runs.length - runsWithoutCapture.length,
    runsWithoutCapture,
    replayedRows,
    measuredRows,
    withoutReading,
    problems,
  };
}

// How many rows the PR body prints of the two lists that can grow with the
// workspace, so the body stays under GitHub's size limit and readable.
// Findings are NEVER capped -- each one is a card -- and a capped list says how
// many it left out and where the whole one is.
export const NON_FINDING_RISE_ROWS = 25;
export const FILE_ROWS = 100;

const secs = (n) => n.toFixed(2);
const times = (n) => `${n.toFixed(2)}×`;
const shareText = (n) => (n === null || n === undefined ? '—' : Number(n.toPrecision(3)).toString());

// The PR body's regression section and the seat's duty, as Markdown.
// `files` is windowFiles()' result, or null with `filesNotMeasured` saying why.
export function renderRefreshDiff({ diff, files = null, filesNotMeasured = null, captureProblems = [] }) {
  const out = [];
  const { density } = diff;
  const factorPct = Math.round((diff.factor - 1) * 100);
  out.push('## Regression readings: rises, density, files over budget');
  out.push('');
  out.push(
    'Regression detection lives here since #22949 ruling E: the suite-duration ceilings only report, and each ' +
      'refresh diffs its window against the previous dataset instead. Nothing in this section fails a build -- a ' +
      'finding is a card (see the next section).'
  );
  out.push('');
  if (density.now === null) {
    out.push('**Density per run:** NOT MEASURED -- the refreshed dataset carries no `density` reading.');
  } else {
    const tags = density.now.runs.map((r) => `\`${r.run}\` ${r.executed}`).join(' · ');
    out.push(
      `**Density per run** (packages executed, cache replays excluded), newest first: ${tags} -- this window's ` +
        `mean is **${density.now.mean.toFixed(1)}** over ${density.now.runs.length} run(s).`
    );
  }
  out.push('');
  if (density.prior === null) {
    out.push('**Previous window:** no density reading (the previous dataset predates ruling E).');
  } else {
    const ratio =
      density.now === null ? null : Math.max(density.now.mean, density.prior.mean) / Math.min(density.now.mean, density.prior.mean);
    out.push(
      `**Previous window:** mean **${density.prior.mean.toFixed(1)}** over ${density.prior.runs.length} run(s)` +
        (ratio === null
          ? '.'
          : ` -- ${density.comparable ? 'comparable' : 'NOT comparable'} (${times(ratio)}; "comparable" is within ` +
            `${times(diff.comparableFactor)} of each other).`)
    );
  }
  out.push('');
  if (diff.baseline !== null) {
    out.push(
      `**This diff is a BASELINE, not a judgement:** ${diff.baseline}. The rises below are readings -- none is a ` +
        'finding and none is filed. The next refresh whose window density is comparable with this one judges against it.'
    );
    out.push('');
  }
  const findings = diff.findings;
  out.push(`### Packages up by ${factorPct} % or more: ${diff.rises.length} (findings: ${findings.length})`);
  out.push('');
  const slowestFile = (name) => {
    if (files === null) return '(per-file reading not measured)';
    const e = files.slowestByPackage.get(name);
    if (!e) return '(no file line captured in this window)';
    return `\`${e.file}\` ${secs(e.slowest.ms / 1000)} s (run \`${e.slowest.run}\`)`;
  };
  if (diff.rises.length === 0) {
    out.push(`None: no package compared in this window weighs ${times(diff.factor)} or more of its previous weight.`);
  } else {
    const shown = [...findings, ...diff.rises.filter((r) => r.verdict !== RISE_VERDICTS.finding).slice(0, NON_FINDING_RISE_ROWS)];
    const left = diff.rises.length - shown.length;
    out.push('| package | previous s | this window s | rise | share of its runs\' executed total, previous → now | verdict | slowest file in this window |');
    out.push('|---|--:|--:|--:|---|---|---|');
    for (const r of shown) {
      const share =
        r.shareRatio === null
          ? `${shareText(r.shareBefore)} → ${shareText(r.shareAfter)}`
          : `${shareText(r.shareBefore)} → ${shareText(r.shareAfter)} (${times(r.shareRatio)})`;
      const verdict = r.verdict === RISE_VERDICTS.finding ? '**finding**' : r.verdict;
      out.push(`| \`${r.name}\` | ${secs(r.before)} | ${secs(r.after)} | ${times(r.ratio)} | ${share} | ${verdict} | ${slowestFile(r.name)} |`);
    }
    if (left > 0) out.push('', `…and ${left} more rise(s) that are not findings, in full in this run's job log.`);
    out.push('');
    out.push(
      `Verdicts: **finding** = up ${times(diff.factor)} or more AND its share up ${times(diff.factor)} or more (a card); ` +
        `density only = its share moved less than ${times(diff.factor)}, so the run slowed around it (not a card); ` +
        `provisional = one of the two weights rests on fewer than ${MINIMUM_EXECUTED_RUNS} executed runs (not a baseline); ` +
        'no prior share = the previous window replayed it, so the guard has nothing to read; baseline = see above.'
    );
  }
  out.push('');
  const bigDowns = diff.downs.filter((d) => d.after * diff.factor <= d.before);
  const downNames = bigDowns.slice(0, 10).map((d) => `\`${d.name}\` ${secs(d.before)} → ${secs(d.after)} s`);
  out.push(
    `**Down:** ${diff.downs.length} package(s) lighter, ${bigDowns.length} by the same factor or more (at most ` +
      `${Math.round(100 / diff.factor)} % of the previous weight)` +
      (downNames.length ? ` -- ${downNames.join(', ')}${bigDowns.length > downNames.length ? `, +${bigDowns.length - downNames.length} more` : ''}` : '') +
      `. **Not compared:** ${diff.carried.length} carried (a cache HIT re-confirmed the previous weight; no run of ` +
      `this window executed them), ${diff.added.length} new, ${diff.removed.length} gone` +
      (diff.unrated.length ? `, ${diff.unrated.length} without a positive previous weight (${diff.unrated.join(', ')})` : '') +
      '.'
  );
  out.push('');
  const budget = files?.budgetSeconds ?? FILE_BUDGET_SECONDS;
  const filesHeading = `### Test files over budget in this window (${budget} s of wall, unless the file declares a measured budget with its class)`;
  if (files === null) {
    out.push(`${filesHeading}: NOT MEASURED`);
    out.push('');
    out.push(`${filesNotMeasured ?? 'No per-file capture was read.'} This is not "no file is over budget".`);
  } else {
    const pkgs = new Set(files.over.map((e) => e.pkg));
    out.push(`${filesHeading}: ${files.over.length} in ${pkgs.size} package(s)`);
    out.push('');
    if (files.over.length === 0) {
      out.push(`None: no file measured in this window ran longer than ${budget} s, or than the budget it declares.`);
    } else {
      out.push('| file | package | slowest run | its seconds | runs over budget / runs that executed it |');
      out.push('|---|---|---|--:|--:|');
      for (const e of files.over.slice(0, FILE_ROWS)) {
        const label = e.project ? `\`${e.file}\` (${e.project})` : `\`${e.file}\``;
        const reading = `${secs(e.slowest.ms / 1000)}${e.declared ? ` (declared ${e.declared.seconds})` : ''}`;
        out.push(`| ${label} | \`${e.pkg}\` | \`${e.slowest.run}\` | ${reading} | ${e.runsOver.size} / ${e.runsSeen.size} |`);
      }
      if (files.over.length > FILE_ROWS) {
        out.push('', `…and ${files.over.length - FILE_ROWS} more file(s) over budget, in full in this run's job log.`);
      }
    }
    if (files.declared.length > 0) {
      const held = files.declared.map(
        (e) => `\`${e.file}\` (\`${e.pkg}\`) ${secs(e.slowest.ms / 1000)} s of its ${e.declared.seconds} s, ${e.declared.cls}`
      );
      out.push('', `**Held to the budget it declares** (ruling record 6181973363), in place of the ${budget} s line: ${held.join('; ')}.`);
    }
    if (files.budgetNotRead.length > 0) {
      const unread = files.budgetNotRead.map((e) => `\`${e.file}\` (\`${e.pkg}\`): ${e.why}`);
      out.push('', `**No budget declaration could be read, so the ${budget} s line holds:** ${unread.join('; ')}.`);
    }
    out.push('');
    const missing = files.runsWithoutCapture.length
      ? ` No capture arrived for ${files.runsWithoutCapture.map((r) => `\`${r}\``).join(', ')}, so its files are not in the list.`
      : '';
    out.push(
      `**Per-file reading:** the window's per-shard captures (\`test-core-timings-N-of-M\`, written by ` +
        `\`report-test-timings.mjs --capture\`), read for ${files.runsRead} of ${files.runsRead + files.runsWithoutCapture.length} run(s): ` +
        `${files.measuredRows} file line(s) measured here; ${files.replayedRows} replayed line(s) left out, because a cache ` +
        `HIT replays a duration measured outside this window.${missing}`
    );
    const lacks = [];
    if (files.withoutReading.carried.length) {
      lacks.push(
        `carried, every run of the window replayed it: ${files.withoutReading.carried.map((n) => `\`${n}\``).join(', ')}`
      );
    }
    if (files.withoutReading.noFileLine.length) {
      lacks.push(
        'executed, but no vitest file line was captured (its runner prints none, or the runs that executed it left no ' +
          `capture): ${files.withoutReading.noFileLine.map((n) => `\`${n}\``).join(', ')}`
      );
    }
    out.push('');
    out.push(lacks.length ? `**No per-file reading for:** ${lacks.join('; ')}.` : '**Every package has a per-file reading in this window.**');
  }
  const problems = [...captureProblems, ...(files?.problems ?? [])];
  if (problems.length) {
    out.push('');
    out.push(`**Capture problems** (${problems.length}): ${problems.slice(0, 10).join('; ')}${problems.length > 10 ? '; …' : ''}.`);
  }
  out.push('');
  out.push('## What the seat landing this PR does');
  out.push('');
  out.push(
    'The refresh lane\'s seat, after this PR lands (#22949 ruling E; the workflow\'s header carries the same duty). ' +
      'The bot files nothing.'
  );
  out.push('');
  if (findings.length === 0) {
    out.push('1. **Rises:** no card this time -- no rise above is a finding.');
  } else {
    out.push(
      `1. **Rises:** one card per package marked **finding** -- ${findings.length} this time -- for the owning lane ` +
        '(its `domain:*`, by the package\'s path in the pm-dispatch domain lane table), each with its `Protects:` line:'
    );
    for (const r of findings) {
      out.push(
        `   - \`Protects: ${r.name} suite weight ${secs(r.before)} s → ${secs(r.after)} s (${times(r.ratio)}) across the ` +
          `refresh window, its share of its runs' executed total ${shareText(r.shareBefore)} → ${shareText(r.shareAfter)} ` +
          `(${times(r.shareRatio)}) at comparable density (${density.prior.mean.toFixed(1)} → ${density.now.mean.toFixed(1)} ` +
          'executed packages per run).`'
      );
    }
  }
  if (files === null) {
    out.push('2. **Files over budget:** not measured this time (see above) -- nothing to file from this refresh.');
  } else if (files.over.length === 0) {
    out.push('2. **Files over budget:** no card this time.');
  } else {
    const pkgs = [...new Set(files.over.map((e) => e.pkg))];
    out.push(
      `2. **Files over budget:** #22998 makes a test file over ${budget} s of wall, or over the budget it declares ` +
        `with its class, a card for the owning lane -- one card per package in the file list above (${pkgs.length} ` +
        'this time), naming each of its files and its slowest run.'
    );
  }
  out.push(
    '3. A rise marked density only, provisional, no prior share or baseline is a reading, not a card. A package or ' +
      'file that already has an open card gets the new numbers there as a comment, not a second card.'
  );
  out.push('4. ⛔ Never a red build and never a raise: this PR moves no ceiling and fails no job.');
  return `${out.join('\n')}\n`;
}

// -- The self-test's own battery roster and floor (#13489) ------------------
//
// `--self-test` reaching its verdict used to be this self-test's ONLY success
// condition, so "every case held" and "the cases never ran" printed the same
// line. Closed the way PR #13487 validated on check-doc-authoring: what is
// pinned is the registered NAMES, not a number.
//
// This file's assertions are bare `throw`s rather than calls to an assertion
// helper, so they are counted by the `check(() => { ... })` THUNK PR #15198
// measured: the existing `if (...) throw ...` is carried into the thunk
// VERBATIM and the condition is never touched. Routing these through a boolean
// helper instead would mean inverting 22 failure conditions by hand, and a
// dropped `!` yields an assertion that still registers its case and still
// passes -- invisible to the very floor being installed here. The throw still
// propagates: this file fails fast on the FIRST broken assertion, as it always
// has.
//
// This file declares ONE battery, opened at the top of the self-test body. Its
// blocks are headed by unmarked prose comments -- it carries ZERO named section
// banners, fewer than the two the sectioning criterion needs, and a comment is
// NOT promoted to a section head (that is a judgement per comment this
// transplant does not make). The hoisted single battery is the shape PR #14896,
// PR #15003 and PR #15217 landed for exactly this case.
//
// The count is a FLOOR, not an equality -- adding cases is ordinary work and
// must not red. A battery BELOW its floor means cases stopped running; the
// remedy is to find what stopped registering, never to lower the number.
const SELF_TEST_BATTERIES = Object.freeze({
  'measure-test-shard-timings self-test': 56,
  'env-carried slices (#19278)': 11,
  // #22014: the per-package minimum of executed runs, and the spread table.
  'minimum executed runs per package': 14,
  // #16468: the per-package suite-duration ceilings the refresh writes.
  'suite-duration ceilings (#16468)': 14,
  // #22949 ruling E: the density reading, the refresh diff and its guard
  // (the density-only and the code fixture first), and the per-file budget.
  'refresh diff and per-file budget (#22949 E)': 22,
  // Ruling record 6181973363: a test file's own measured budget, the
  // declaration's grammar and its refusals, and the list held to it; ruling
  // record 6212133431: its third class, read in memory and from disk.
  'per-file budget declarations (ruling 6181973363)': 18,
  // Ruling record 7528888514: the per-task weights the dataset records and
  // nothing reads yet -- apart, slice-summed per run, cache-refused, carried,
  // and the golden row that pins every existing field.
  'per-task durations (ruling 7528888514)': 17,
  // #46483: `--check-budgets`, the reader over every tracked test file.
  'every tracked declaration (#46483)': 6,
});

// DELETING an entry silences that battery's floor exactly as effectively as
// zeroing it, so the roster's own size is pinned too.
const SELF_TEST_BATTERY_FLOOR = 8;

// The key an assertion is filed under when no battery is open. It is not a
// declared battery, so it reds by the same set difference rather than silently
// inflating whichever battery happened to run last.
const UNATTRIBUTED_BATTERY = '(no battery open)';

// Returned by `selfTest()` only after its verdict is printed. The dispatch
// refuses anything else: a `return` that leaves the function above that line
// prints nothing and still exits 0 — a self-test that never finished, reported
// as one that passed (#13798).
const SELF_TEST_VERDICT = 'measure-test-shard-timings self-test reached its verdict';

function selfTest() {
  // The battery ledger this self-test's floor is evaluated against (#13489).
  // `battery()` opens a battery; every assertion below is attributed to the one
  // most recently opened, so a section that stops running stops registering and
  // names ITSELF at the floor rather than going quiet.
  const batterySeen = new Map();
  let openBattery = null;
  const battery = (name) => {
    openBattery = name;
  };
  const registerCase = () => {
    const b = openBattery ?? UNATTRIBUTED_BATTERY;
    batterySeen.set(b, (batterySeen.get(b) ?? 0) + 1);
  };
  battery('measure-test-shard-timings self-test');
  // The thunk: it registers the case and then runs the existing site VERBATIM,
  // so no assertion condition is inverted or rewritten and the sink keeps its
  // own semantics. Registration happens whether or not the site fires, which is
  // what makes the count a floor on cases RUN rather than a count of failures.
  const check = (fn) => {
    registerCase();
    fn();
  };
  const summary = (tasks) => ({ tasks });
  const testTask = (pkg, start, end, status = 'MISS', exitCode = 0) => ({
    taskId: `${pkg}#test`,
    task: 'test',
    package: pkg,
    cache: { status },
    execution: { startTime: start, endTime: end, exitCode },
  });
  const testRepoTask = (pkg, start, end, status = 'MISS', exitCode = 0) => ({
    taskId: `${pkg}#test:repo`,
    task: 'test:repo',
    package: pkg,
    cache: { status },
    execution: { startTime: start, endTime: end, exitCode },
  });

  check(() => {
    if (median([3]) !== 3) throw new Error('median: single value');
  });
  check(() => {
    if (median([5, 1, 3]) !== 3) throw new Error('median: odd length is not order-dependent');
  });
  check(() => {
    if (median([1, 2, 3, 4]) !== 2.5) throw new Error('median: even length averages the middle pair');
  });

  // A build task in the same summary must not be read as a test duration.
  const mixed = samplesFromSummary(
    summary([
      testTask('a', 0, 2000),
      { taskId: 'a#build', task: 'build', package: 'a', cache: { status: 'MISS' }, execution: { startTime: 0, endTime: 9_000_000, exitCode: 0 } },
    ]),
    'f'
  );
  check(() => {
    if (mixed.samples.get('a') !== 2) throw new Error(`task filter: got ${mixed.samples.get('a')}`);
  });
  check(() => {
    if (mixed.samples.size !== 1) throw new Error('task filter: a non-test task was sampled');
  });

  // THE ONE THAT MATTERS: a cache HIT is skipped, never recorded as ~0s.
  // The control leg first -- a genuine 40ms MISS is a legitimate measurement,
  // so only the HIT/MISS pair below proves the skip is about the cache status
  // and not about the window being short.
  const shortMiss = samplesFromSummary(summary([testTask('a', 0, 40)]), 'f');
  check(() => {
    if (shortMiss.samples.get('a') !== 0.04) throw new Error('cache: a short MISS was not recorded');
  });
  const withHit = samplesFromSummary(summary([testTask('a', 0, 40, 'HIT'), testTask('b', 0, 60_000)]), 'f');
  check(() => {
    if (withHit.samples.has('a')) throw new Error('cache: a HIT was recorded as a measurement');
  });
  check(() => {
    if (!withHit.skippedCached.includes('a')) throw new Error('cache: a HIT was not reported as skipped');
  });
  check(() => {
    if (withHit.samples.get('b') !== 60) throw new Error('cache: the MISS beside it was lost');
  });

  // A failed suite stopped early; its window is not the package's cost.
  const failed = samplesFromSummary(summary([testTask('a', 0, 500, 'MISS', 1)]), 'f');
  check(() => {
    if (failed.samples.has('a')) throw new Error('exit: a failed suite was recorded as a duration');
  });

  // #16550: a two-task summary -- a split package's `test` and `test:repo`
  // legs are SUMMED into one whole-package reading, not either leg alone. The
  // un-split control (`ctl`, a plain `test`-only package in the SAME summary)
  // rides alongside it and must read exactly as it always has -- the
  // discriminating half of this case, since a probe that reads the same
  // before and after the fold would not catch a fold that leaked onto
  // packages it was never meant to touch.
  const twoTask = samplesFromSummary(
    summary([testTask('spec', 0, 400_000), testRepoTask('spec', 0, 53_900), testTask('ctl', 0, 12_000)]),
    'f'
  );
  check(() => {
    if (twoTask.samples.get('spec') !== 453.9) {
      throw new Error(`test:repo fold: expected the sum 453.9, got ${twoTask.samples.get('spec')}`);
    }
  });
  check(() => {
    if (twoTask.samples.get('ctl') !== 12) {
      throw new Error(`test:repo fold: the un-split control was disturbed (got ${twoTask.samples.get('ctl')})`);
    }
  });

  // Either leg cached skips the WHOLE package -- recording the other leg's
  // seconds alone would be a reading worse than the pre-#16550 undercount.
  const repoCached = samplesFromSummary(
    summary([testTask('spec', 0, 400_000), testRepoTask('spec', 0, 53_900, 'HIT')]),
    'f'
  );
  check(() => {
    if (repoCached.samples.has('spec')) {
      throw new Error(`test:repo fold: a cached test:repo leg did not skip the whole package (got ${repoCached.samples.get('spec')})`);
    }
  });
  check(() => {
    if (!repoCached.skippedCached.includes('spec')) {
      throw new Error('test:repo fold: a package with a cached test:repo leg was not reported as skipped');
    }
  });
  const testCached = samplesFromSummary(
    summary([testTask('spec', 0, 400_000, 'HIT'), testRepoTask('spec', 0, 53_900)]),
    'f'
  );
  check(() => {
    if (testCached.samples.has('spec')) {
      throw new Error(`test:repo fold: a cached test leg did not skip the whole package (got ${testCached.samples.get('spec')})`);
    }
  });

  // Either leg failed skips the WHOLE package, same as a lone `test` failure.
  const repoFailed = samplesFromSummary(
    summary([testTask('spec', 0, 400_000), testRepoTask('spec', 0, 53_900, 'MISS', 1)]),
    'f'
  );
  check(() => {
    if (repoFailed.samples.has('spec')) {
      throw new Error('test:repo fold: a failed test:repo leg did not skip the whole package');
    }
  });

  const threw = (fn) => {
    try {
      fn();
      return false;
    } catch {
      return true;
    }
  };
  check(() => {
    if (!threw(() => samplesFromSummary({}, 'f'))) throw new Error('shape: a non-summary was accepted');
  });
  check(() => {
    if (!threw(() => samplesFromSummary(summary([{ task: 'test', package: '', cache: { status: 'MISS' } }]), 'f'))) {
      throw new Error('shape: a nameless test task was accepted');
    }
  });
  check(() => {
    if (!threw(() => samplesFromSummary(summary([{ task: 'test', package: 'a', cache: { status: 'MISS' } }]), 'f'))) {
      throw new Error('shape: a test task with no execution window was accepted');
    }
  });

  // Merging: the same package sampled by several shards collapses to its median.
  const merged = buildDataset({
    perSummary: [
      samplesFromSummary(summary([testTask('a', 0, 10_000), testTask('big', 0, 100_000)]), 'f'),
      samplesFromSummary(summary([testTask('a', 0, 30_000)]), 'g'),
      samplesFromSummary(summary([testTask('a', 0, 20_000)]), 'h'),
    ],
    fileCounts: new Map([['a', 10], ['big', 50]]),
    provenance: { measuredAt: 'test' },
  });
  check(() => {
    if (merged.packages.a !== 20) throw new Error(`merge: expected the median 20, got ${merged.packages.a}`);
  });
  // rates: a -> 20/10 = 2, big -> 100/50 = 2  => 2
  check(() => {
    if (merged.secondsPerTestFileFallback !== 2) {
      throw new Error(`fallback rate: got ${merged.secondsPerTestFileFallback}`);
    }
  });
  // Packages too small to vote on the rate are excluded from it but still kept.
  const tiny = buildDataset({
    perSummary: [samplesFromSummary(summary([testTask('a', 0, 10_000), testTask('t', 0, 300)]), 'f')],
    fileCounts: new Map([['a', 5], ['t', 1]]),
    provenance: {},
  });
  check(() => {
    if (tiny.secondsPerTestFileFallback !== 2) throw new Error(`rate: a 0.3s/1-file package voted (${tiny.secondsPerTestFileFallback})`);
  });
  check(() => {
    if (tiny.packages.t !== 0.3) throw new Error('rate: the small package was dropped from the dataset');
  });

  check(() => {
    if (!threw(() =>
      buildDataset({
        perSummary: [samplesFromSummary(summary([testTask('a', 0, 40, 'HIT')]), 'f')],
        fileCounts: new Map(),
        provenance: {},
      })
    )) {
      throw new Error('an all-cached run produced a dataset instead of refusing');
    }
  });

  // File-level slices (#16173): a package the Test Core matrix shards below
  // package granularity arrives as n partial windows, and the WHOLE cost this
  // dataset records is their sum. Every case below fails in the same direction
  // if the reassembly is dropped -- the heaviest package in the workspace
  // recorded at 1/n of its real weight, which is #16173 again.
  const slicedTask = (pkg, start, end, index, count) => ({
    ...testTask(pkg, start, end),
    cliArguments: [`--shard=${index}/${count}`],
  });

  check(() => {
    if (sliceOfCliArguments(undefined) !== null || sliceOfCliArguments([]) !== null) {
      throw new Error('slice: a run with no passthrough argv was read as a slice');
    }
  });
  check(() => {
    if (sliceOfCliArguments(['--log-order=stream']) !== null) {
      throw new Error('slice: an unrelated passthrough argument was read as a slice');
    }
  });
  check(() => {
    const s = sliceOfCliArguments(['--shard=2/3']);
    if (!s || s.index !== 2 || s.count !== 3) throw new Error(`slice: parsed as ${JSON.stringify(s)}`);
  });
  check(() => {
    if (!threw(() => sliceOfCliArguments(['--shard=3/2']))) {
      throw new Error('slice: an impossible slice spec was accepted');
    }
  });
  check(() => {
    const { slices } = samplesFromSummary(summary([slicedTask('cli', 0, 400_000, 1, 3)]), 'f');
    const s = slices.get('cli');
    if (!s || s.index !== 1 || s.count !== 3) throw new Error('slice: samplesFromSummary did not record the slice');
  });
  check(() => {
    const { slices } = samplesFromSummary(summary([testTask('a', 0, 10_000)]), 'f');
    if (slices.size !== 0) throw new Error('slice: a whole-package task was recorded as a slice');
  });

  // The load-bearing case: three slices of 400s are ONE 1200s package, not a
  // 400s one. Median across the three windows -- the rule for repeat
  // measurements -- would answer 400.
  const sliced = buildDataset({
    perSummary: [
      samplesFromSummary(summary([slicedTask('cli', 0, 400_000, 1, 3)]), 'f'),
      samplesFromSummary(summary([slicedTask('cli', 0, 380_000, 2, 3)]), 'g'),
      samplesFromSummary(summary([slicedTask('cli', 0, 420_000, 3, 3), testTask('a', 0, 10_000)]), 'h'),
    ],
    fileCounts: new Map([['cli', 300], ['a', 5]]),
    provenance: {},
  });
  check(() => {
    if (sliced.packages.cli !== 1200) {
      throw new Error(`slice: three 400s-ish slices summed to ${sliced.packages.cli}, expected 1200`);
    }
  });
  check(() => {
    if (sliced.skippedIncompleteSlices.length !== 0) {
      throw new Error(`slice: a complete set was reported incomplete (${sliced.skippedIncompleteSlices.join('; ')})`);
    }
  });
  check(() => {
    if (sliced.packages.a !== 10) throw new Error('slice: an unsliced package in the same set was disturbed');
  });

  // A partial artifact set -- one shard's summary missing, or its slice a cache
  // hit -- must NOT be summed. The package drops out and says so.
  const partial = buildDataset({
    perSummary: [
      samplesFromSummary(summary([slicedTask('cli', 0, 400_000, 1, 3)]), 'f'),
      samplesFromSummary(summary([slicedTask('cli', 0, 420_000, 3, 3), testTask('a', 0, 10_000)]), 'h'),
    ],
    fileCounts: new Map([['cli', 300], ['a', 5]]),
    provenance: {},
  });
  check(() => {
    if (Object.hasOwn(partial.packages, 'cli')) {
      throw new Error(`slice: 2 of 3 slices were recorded as a weight (${partial.packages.cli})`);
    }
  });
  check(() => {
    if (!partial.skippedIncompleteSlices.some((s) => s.includes('cli') && s.includes('2/3'))) {
      throw new Error(`slice: the incomplete set was not named (${partial.skippedIncompleteSlices.join('; ')})`);
    }
  });

  // One run's two slices sum to the whole package. This is the SUM half only --
  // it says nothing about the median half, which is what the block below pins.
  const oneRunTwoSlices = buildDataset({
    perSummary: [
      samplesFromSummary(summary([slicedTask('cli', 0, 500_000, 1, 2)]), 'r1a'),
      samplesFromSummary(summary([slicedTask('cli', 0, 500_000, 2, 2)]), 'r1b'),
      samplesFromSummary(summary([testTask('a', 0, 10_000)]), 'r1c'),
    ],
    fileCounts: new Map([['cli', 300], ['a', 5]]),
    provenance: {},
  });
  check(() => {
    if (oneRunTwoSlices.packages.cli !== 1000) {
      throw new Error(`slice: a 2-slice set summed to ${oneRunTwoSlices.packages.cli}, expected 1000`);
    }
  });

  // The two merge rules COMPOSE, and in one order only (#16473): sum the slices
  // WITHIN a run, then median those per-run sums ACROSS runs. Every case below
  // failed before the ledger was keyed by run, and each fails in a different
  // direction, so none of them can be satisfied by accident:
  //
  //   * the sliced median: last-wins answered 1000 where the median is 600
  //   * the control: proves the median rule was alive the whole time, so the
  //     sliced path alone was bypassing it -- without this leg a broken median
  //     would look like a broken slice rule
  //   * the splice: 800s assembled from two different runs, with the file's own
  //     `skippedIncompleteSlices` guard silent because the set looked complete
  //   * the refusal: the guard that makes the UNDECLARED default safe, so the
  //     ordinary single-run call needs no ceremony and a multi-run one cannot
  //     quietly do the wrong thing
  const fromRun = (run, tasks, label) => ({ ...samplesFromSummary(summary(tasks), label), run });

  // Three runs of a 2-way sliced package: 200+200, 300+300, 500+500 -> the runs
  // measured 400, 600 and 1000s, so the package's weight is the median 600. The
  // unsliced control rides in the same dataset, fed 100/300/500 across the same
  // three runs, and must answer its own median 300.
  const threeRuns = buildDataset({
    perSummary: [
      fromRun('A', [slicedTask('cli', 0, 200_000, 1, 2)], 'a1'),
      fromRun('A', [slicedTask('cli', 0, 200_000, 2, 2), testTask('ctl', 0, 100_000)], 'a2'),
      fromRun('B', [slicedTask('cli', 0, 300_000, 1, 2)], 'b1'),
      fromRun('B', [slicedTask('cli', 0, 300_000, 2, 2), testTask('ctl', 0, 300_000)], 'b2'),
      fromRun('C', [slicedTask('cli', 0, 500_000, 1, 2)], 'c1'),
      fromRun('C', [slicedTask('cli', 0, 500_000, 2, 2), testTask('ctl', 0, 500_000)], 'c2'),
    ],
    fileCounts: new Map([['cli', 300], ['ctl', 100]]),
    provenance: {},
  });
  check(() => {
    if (threeRuns.packages.cli !== 600) {
      throw new Error(
        `slice: three runs measuring 400/600/1000s recorded ${threeRuns.packages.cli}, expected the ` +
          'median 600 (1000 is the last run read -- the #16473 last-wins ledger)'
      );
    }
  });
  check(() => {
    if (threeRuns.packages.ctl !== 300) {
      throw new Error(
        `slice: the unsliced control recorded ${threeRuns.packages.ctl}, expected its median 300 -- ` +
          'the median rule itself is broken, not just the sliced path'
      );
    }
  });
  check(() => {
    if (threeRuns.skippedIncompleteSlices.length !== 0) {
      throw new Error(
        `slice: every run assembled a complete set, but ${threeRuns.skippedIncompleteSlices.join('; ')} ` +
          'was reported incomplete'
      );
    }
  });

  // The cross-run splice. Run B is complete (300+300); run C fed only 1/2. The
  // ledger must NOT reach into run B for run C's missing slice: the answer is
  // run B's 600 alone, and run C is named as the partial set it is. Keyed
  // without a run this recorded 800s -- a duration no run observed -- and named
  // nothing.
  const spliced = buildDataset({
    perSummary: [
      fromRun('B', [slicedTask('cli', 0, 300_000, 1, 2)], 'b1'),
      fromRun('B', [slicedTask('cli', 0, 300_000, 2, 2)], 'b2'),
      fromRun('C', [slicedTask('cli', 0, 500_000, 1, 2), testTask('ctl', 0, 10_000)], 'c1'),
    ],
    fileCounts: new Map([['cli', 300], ['ctl', 100]]),
    provenance: {},
  });
  check(() => {
    if (spliced.packages.cli !== 600) {
      throw new Error(
        `slice: a set completed ACROSS runs recorded ${spliced.packages.cli}, expected run B's own 600 ` +
          '(800 is B 1/2 + B 2/2 + C 1/2 spliced -- a weight no run measured)'
      );
    }
  });
  check(() => {
    if (!spliced.skippedIncompleteSlices.some((s) => s.includes('cli') && s.includes('run C') && s.includes('2/2'))) {
      throw new Error(
        'slice: run C could not assemble the package and was not named in skippedIncompleteSlices ' +
          `(${spliced.skippedIncompleteSlices.join('; ') || 'empty'})`
      );
    }
  });

  // The refusal that makes the undeclared default honest. Two runs' slices fed
  // as one group is not resolvable -- the summaries carry no run id of their own
  // -- so it is a named error, never the last value read.
  check(() => {
    if (!threw(() =>
      buildDataset({
        perSummary: [
          samplesFromSummary(summary([slicedTask('cli', 0, 300_000, 1, 2)]), 'x1'),
          samplesFromSummary(summary([slicedTask('cli', 0, 500_000, 1, 2)]), 'x2'),
        ],
        fileCounts: new Map([['cli', 300]]),
        provenance: {},
      })
    )) {
      throw new Error('slice: two runs fed as one group were resolved by last-wins instead of refused');
    }
  });
  check(() => {
    let message = '';
    try {
      buildDataset({
        perSummary: [
          samplesFromSummary(summary([slicedTask('cli', 0, 300_000, 2, 2)]), 'x1'),
          samplesFromSummary(summary([slicedTask('cli', 0, 500_000, 2, 2)]), 'x2'),
        ],
        fileCounts: new Map([['cli', 300]]),
        provenance: {},
      });
    } catch (error) {
      message = String(error?.message ?? '');
    }
    // The remedy has to be IN the refusal: a caller who hits this is holding
    // several runs' artifacts and needs to be told the flag, not just told no.
    if (!message.includes('--run') || !message.includes('cli slice 2/2')) {
      throw new Error(`slice: the duplicate-slice refusal does not name the slice and the remedy (${message})`);
    }
  });

  // The MERGE, and the witness rule that bounds it (#16464). No retained run set
  // measures the whole workspace, so a refresh that REPLACED the dataset would
  // demote every cache-hit package to a test-file-count estimate. Carrying is
  // sound only because a cache HIT is evidence the package is unchanged, so the
  // cases below pin the carry AND its boundary: what has a witness carries, what
  // does not is simply absent for the caller to name.
  const priorDataset = { a: 10, cached: 500, vanished: 700 };
  const mergeSummary = summary([
    testTask('a', 0, 12_000),
    { taskId: 'cached#test', task: 'test', package: 'cached', cache: { status: 'HIT' }, execution: { startTime: 0, endTime: 90, exitCode: 0 } },
  ]);
  const mergedSet = buildDataset({
    perSummary: [samplesFromSummary(mergeSummary, 'm')],
    fileCounts: new Map([['a', 6], ['cached', 250], ['vanished', 300]]),
    provenance: {},
    carryFrom: priorDataset,
  });

  // 1. A CARRIED package: weight unchanged, and named.
  check(() => {
    if (mergedSet.packages.cached !== 500) {
      throw new Error(`merge: a cache-hit package was not carried at its previous weight (got ${mergedSet.packages.cached}, expected 500)`);
    }
  });
  check(() => {
    if (!mergedSet.carriedOver.includes('cached')) {
      throw new Error(`merge: the carried package was not named in carriedOver (${mergedSet.carriedOver.join(', ') || 'empty'})`);
    }
  });
  // 2. A freshly MEASURED package takes the new number, and is NOT called carried.
  check(() => {
    if (mergedSet.packages.a !== 12) throw new Error(`merge: a measured package did not take its new weight (${mergedSet.packages.a})`);
  });
  check(() => {
    if (mergedSet.carriedOver.includes('a')) throw new Error('merge: a package measured in this pass was reported as carried');
  });
  // 3. HIT-WITNESSED CARRY versus ABSENT: `vanished` is in the prior dataset but
  //    appears in NO summary, so nothing witnesses that it is unchanged. It must
  //    NOT be carried — this is the case that separates a merge from "keep
  //    whatever was there", and without it the carry would launder a stale
  //    number for a package that may have been deleted, renamed, or gone red.
  check(() => {
    if (Object.hasOwn(mergedSet.packages, 'vanished')) {
      throw new Error(`merge: a package with no cache-hit witness was carried anyway (${mergedSet.packages.vanished})`);
    }
  });
  check(() => {
    if (mergedSet.carriedOver.includes('vanished')) throw new Error('merge: an unwitnessed package was named as carried');
  });
  // 4. No carryFrom at all is the plain replace, and reports an empty list
  //    rather than omitting the field — an absent key and "nothing was carried"
  //    must not read the same way to the caller's coverage check.
  check(() => {
    const plain = buildDataset({
      perSummary: [samplesFromSummary(mergeSummary, 'm')],
      fileCounts: new Map([['a', 6]]),
      provenance: {},
    });
    if (!Array.isArray(plain.carriedOver) || plain.carriedOver.length !== 0) {
      throw new Error(`merge: a run with no --merge-into did not report an empty carriedOver (${JSON.stringify(plain.carriedOver)})`);
    }
  });
  // 5. The merge does NOT rescue a run that measured nothing: an all-cached pass
  //    still refuses, so "everything carried" can never masquerade as a refresh.
  check(() => {
    if (!threw(() =>
      buildDataset({
        perSummary: [samplesFromSummary(summary([testTask('a', 0, 40, 'HIT')]), 'f')],
        fileCounts: new Map([['a', 6]]),
        provenance: {},
        carryFrom: priorDataset,
      })
    )) {
      throw new Error('merge: a pass that measured NOTHING produced a dataset out of carried weights alone');
    }
  });
  // 6. MONOTONE ACCUMULATION: feeding a second run measures more, and a package
  //    measured by the newer run stops being carried and takes its real number.
  check(() => {
    const oneRun = buildDataset({
      perSummary: [{ ...samplesFromSummary(mergeSummary, 'm'), run: 'r1' }],
      fileCounts: new Map([['a', 6], ['cached', 250]]),
      provenance: {},
      carryFrom: priorDataset,
    });
    const twoRuns = buildDataset({
      perSummary: [
        { ...samplesFromSummary(mergeSummary, 'm'), run: 'r1' },
        { ...samplesFromSummary(summary([testTask('cached', 0, 480_000)]), 'n'), run: 'r2' },
      ],
      fileCounts: new Map([['a', 6], ['cached', 250]]),
      provenance: {},
      carryFrom: priorDataset,
    });
    if (oneRun.carriedOver.length !== 1 || twoRuns.carriedOver.length !== 0) {
      throw new Error(
        `merge: accumulation is not monotone — one run carried ${oneRun.carriedOver.length}, two carried ${twoRuns.carriedOver.length} (expected 1 then 0)`
      );
    }
    if (twoRuns.packages.cached !== 480) {
      throw new Error(`merge: the second run measured the package but it kept its carried weight (${twoRuns.packages.cached})`);
    }
  });

  // Workspace resolution, at the depth that actually caught a defect. A
  // one-level scan resolves `packages/*` and returns null for the ~60% of the
  // workspace that lives under `packages/drivers/*`, `packages/services/*` and
  // seven more roots -- silently, as "this package has no test files", which
  // then skews the fallback rate toward whichever half sits at depth 1.
  const nested = packageDirForName('@objectstack/driver-turso');
  check(() => {
    if (nested === null) throw new Error('workspace: a package nested under packages/drivers/ did not resolve');
  });
  check(() => {
    if (path.relative(REPO_ROOT, nested).split(path.sep).length < 3) {
      throw new Error(`workspace: expected a nested path, got ${nested}`);
    }
  });
  check(() => {
    if (countTestFiles(nested) === 0) throw new Error('workspace: the resolved nested package reports no test files');
  });
  const flat = packageDirForName('@objectstack/spec');
  check(() => {
    if (flat === null || path.basename(flat) !== 'spec') throw new Error('workspace: a depth-1 package stopped resolving');
  });

  // -- ENV-CARRIED SLICES (#19278) --------------------------------------------
  //
  // Test Core's slice leg carries k/n in OS_TEST_SHARD, which a summary records
  // only as a sha256 digest in `environmentVariables.configured`. With the
  // digest path dropped, the digest cases below fail: a slice read as a whole
  // package (the #16173 direction), or an unmatched or conflicting digest let
  // through. Three are controls that hold either way -- the passthrough
  // carrier, an empty value, an unrelated variable -- and pin what the digest
  // path must NOT read. Each case was ablated against the code it pins.
  // `sliced` stands in for FILE_SHARDED_PACKAGES so the fixtures keep the short
  // names above; one case reads the REAL maps, and one crosses a map change.
  battery('env-carried slices (#19278)');
  const digestOf = (value) => createHash('sha256').update(value).digest('hex');
  const envTask = (pkg, start, end, value, extra = {}) => ({
    ...testTask(pkg, start, end),
    cliArguments: [],
    environmentVariables: {
      specified: { env: ['OS_TEST_SHARD', 'OS_TEST_TIERS'], passThroughEnv: null },
      configured: [`OS_TEST_SHARD=${value === '' ? '' : digestOf(value)}`],
      inferred: [],
      passthrough: null,
    },
    ...extra,
  });
  const map3 = Object.freeze({ cli: 3 });

  check(() => {
    const r = samplesFromSummary(summary([envTask('cli', 0, 118_073, '2/3')]), 'f', map3);
    const s = r.slices.get('cli');
    if (!s || s.index !== 2 || s.count !== 3) {
      throw new Error(`env slice: an OS_TEST_SHARD digest was read as ${JSON.stringify(s ?? null)}, not 2/3`);
    }
    if (r.samples.get('cli') !== 118.073) throw new Error('env slice: the slice window was not kept as the sample');
  });
  check(() => {
    // The REAL maps, a real package name, digests of the form turbo writes: the
    // defaults ARE the partitioner's live FILE_SHARDED_PACKAGES and
    // PREVIOUS_FILE_SHARDED_PACKAGES. Written for whatever state those maps are
    // in -- every count either names for the CLI must decode its own last
    // slice, and a count neither names must be refused listing exactly their
    // candidates -- so it reds when a default stops being its live map.
    const name = '@objectstack/cli';
    const counts = [];
    for (const map of [FILE_SHARDED_PACKAGES, PREVIOUS_FILE_SHARDED_PACKAGES]) {
      const n = Object.hasOwn(map, name) ? map[name] : 1;
      if (n > 1 && !counts.includes(n)) counts.push(n);
    }
    for (const n of counts) {
      const s = samplesFromSummary(summary([envTask(name, 0, 1000, `${n}/${n}`)]), 'f').slices.get(name);
      if (!s || s.index !== n || s.count !== n) {
        throw new Error(`env slice: the live maps did not resolve ${name} ${n}/${n} (got ${JSON.stringify(s ?? null)})`);
      }
    }
    const stranger = Math.max(1, ...counts) + 1;
    let message = '';
    try {
      samplesFromSummary(summary([envTask(name, 0, 1000, `1/${stranger}`)]), 'f');
    } catch (e) {
      message = e.message;
    }
    const listed =
      counts.flatMap((n) => Array.from({ length: n }, (_, i) => `${i + 1}/${n}`)).join(', ') ||
      'none: neither FILE_SHARDED_PACKAGES nor PREVIOUS_FILE_SHARDED_PACKAGES slices it';
    if (!message.includes(`(${listed})`)) {
      throw new Error(
        `env slice: a ${name} digest of 1/${stranger}, a count neither live map names, was not refused ` +
          `listing (${listed}) (got ${JSON.stringify(message || 'no throw')})`
      );
    }
  });
  check(() => {
    // ACROSS A MAP CHANGE: a run made before it, under a map that cut `cli` in
    // two, read by a generator whose current map slices nothing. Both halves
    // decode against the previous map and are summed WITHIN the run to the
    // whole cost -- the reading the refresh lane needs while every retained
    // run predates the change -- and a count neither map names is still
    // refused. Without the previous map both halves are refused and the run
    // measures nothing.
    const none = Object.freeze({});
    const was2 = Object.freeze({ cli: 2 });
    const legA = samplesFromSummary(summary([envTask('cli', 0, 300_000, '1/2')]), 'a', none, was2);
    const legB = samplesFromSummary(summary([envTask('cli', 0, 433_330, '2/2')]), 'b', none, was2);
    const set = buildDataset({
      perSummary: [{ ...legA, run: 'r' }, { ...legB, run: 'r' }],
      fileCounts: new Map([['cli', 300]]),
      provenance: {},
    });
    if (set.packages.cli !== 733.33 || set.skippedIncompleteSlices.length !== 0) {
      throw new Error(
        `env slice: a pre-change run's two halves did not assemble to 733.33s (got ${set.packages.cli}; ` +
          `incomplete ${JSON.stringify(set.skippedIncompleteSlices)})`
      );
    }
    let message = '';
    try {
      samplesFromSummary(summary([envTask('cli', 0, 1000, '1/3')]), 'c', none, was2);
    } catch (e) {
      message = e.message;
    }
    if (!message.includes('(1/2, 2/2)')) {
      throw new Error(`env slice: a digest neither map names was not refused (got ${JSON.stringify(message || 'no throw')})`);
    }
  });
  check(() => {
    // The passthrough carrier is untouched: the nightly tiers still use it.
    const r = samplesFromSummary(summary([slicedTask('cli', 0, 400_000, 1, 3)]), 'f', map3);
    const s = r.slices.get('cli');
    if (!s || s.index !== 1 || s.count !== 3) throw new Error('env slice: the cliArguments carrier stopped working');
  });
  check(() => {
    // ⛔ The refusal: a digest no candidate matches must never become a sample.
    let message = '';
    try {
      samplesFromSummary(summary([envTask('cli', 0, 118_073, '1/16')]), 'f', map3);
    } catch (e) {
      message = e.message;
    }
    if (!message.includes('matches no slice the partitioner can emit') || !message.includes('1/3, 2/3, 3/3')) {
      throw new Error(`env slice: an unmatched digest was not refused naming its candidates (got ${JSON.stringify(message)})`);
    }
  });
  check(() => {
    // A package the partitioner never slices has NO candidates, so any slice
    // digest on it is refused as well.
    if (!threw(() => samplesFromSummary(summary([envTask('a', 0, 10_000, '1/2')]), 'f', map3))) {
      throw new Error('env slice: a slice digest on a package the partitioner does not slice was accepted');
    }
  });
  check(() => {
    // A refusal is a refusal of the whole summary: buildDataset never sees it.
    if (!threw(() =>
      buildDataset({
        perSummary: [samplesFromSummary(summary([envTask('cli', 0, 400_000, '9/9')]), 'f', map3)],
        fileCounts: new Map([['cli', 300]]),
        provenance: {},
      })
    )) {
      throw new Error('env slice: an unmatched digest reached the dataset');
    }
  });
  check(() => {
    // An empty value is no slice: vitest ignores an empty `shard`.
    const r = samplesFromSummary(summary([envTask('cli', 0, 10_000, '')]), 'f', map3);
    if (r.slices.size !== 0 || r.samples.get('cli') !== 10) {
      throw new Error('env slice: an empty OS_TEST_SHARD was read as a slice');
    }
  });
  check(() => {
    // Other declared variables are not the slice.
    const task = {
      ...testTask('cli', 0, 10_000),
      environmentVariables: { configured: [`OS_TEST_TIERS=${digestOf('queue')}`] },
    };
    if (samplesFromSummary(summary([task]), 'f', map3).slices.size !== 0) {
      throw new Error('env slice: an unrelated configured variable was read as a slice');
    }
  });
  check(() => {
    const agree = envTask('cli', 0, 10_000, '1/3', { cliArguments: ['--shard=1/3'] });
    const s = samplesFromSummary(summary([agree]), 'f', map3).slices.get('cli');
    if (!s || s.index !== 1) throw new Error('env slice: two agreeing carriers were not read as that slice');
    const disagree = envTask('cli', 0, 10_000, '2/3', { cliArguments: ['--shard=1/3'] });
    if (!threw(() => samplesFromSummary(summary([disagree]), 'f', map3))) {
      throw new Error('env slice: two disagreeing carriers were resolved instead of refused');
    }
  });
  check(() => {
    // The load-bearing case, env-carried: three slices are ONE package.
    const ds = buildDataset({
      perSummary: [
        samplesFromSummary(summary([envTask('cli', 0, 400_000, '1/3')]), 'f', map3),
        samplesFromSummary(summary([envTask('cli', 0, 380_000, '2/3')]), 'g', map3),
        samplesFromSummary(summary([envTask('cli', 0, 420_000, '3/3'), testTask('a', 0, 10_000)]), 'h', map3),
      ],
      fileCounts: new Map([['cli', 300], ['a', 5]]),
      provenance: {},
    });
    if (ds.packages.cli !== 1200) {
      throw new Error(`env slice: three env-carried slices summed to ${ds.packages.cli}, expected 1200`);
    }
  });

  // -- MINIMUM EXECUTED RUNS PER PACKAGE (#22014) ----------------------------
  //
  // The pin triage asked for: a refresh carrying fewer than the minimum runs is
  // REPORTED AS PROVISIONAL, never refused and never passed off as a baseline.
  // Every case below fails one of three ways if the rule is dropped -- a short
  // weight not named, a full one named, or the measurement thrown away -- and
  // the counting cases separate RUNS from EXECUTED RUNS, which is the whole
  // defect: the dataset on `main` when this landed carried one run.
  battery('minimum executed runs per package');
  const runOf = (run, tasks) => ({ ...samplesFromSummary(summary(tasks), `${run}`), run });
  const depthSet = (runs, extra = {}) =>
    buildDataset({
      perSummary: runs,
      fileCounts: new Map([['a', 5], ['b', 5], ['cli', 300]]),
      provenance: {},
      ...extra,
    });

  check(() => {
    // The ruled floor is "at least three". Lowering it is a ruling, not a tune.
    if (!(MINIMUM_EXECUTED_RUNS >= 3)) throw new Error(`depth: MINIMUM_EXECUTED_RUNS is ${MINIMUM_EXECUTED_RUNS}, below the ruled three`);
  });
  check(() => {
    // THE DEFECT'S OWN SHAPE: one run, everything executed. Kept, and named.
    const one = depthSet([runOf('37262126122', [testTask('a', 0, 10_000), testTask('b', 0, 20_000)])]);
    if (one.packages.a !== 10 || one.packages.b !== 20) throw new Error('depth: a one-run refresh lost its measurement');
    if (one.provisional.join(',') !== 'a,b') {
      throw new Error(`depth: a one-run refresh was not reported provisional (${JSON.stringify(one.provisional)})`);
    }
  });
  check(() => {
    // Two runs: still short, and the weight is still the median of what exists.
    const two = depthSet([runOf('r1', [testTask('a', 0, 10_000)]), runOf('r2', [testTask('a', 0, 30_000)])]);
    if (two.packages.a !== 20 || two.provisional.join(',') !== 'a') {
      throw new Error(`depth: two runs read ${two.packages.a}, provisional ${JSON.stringify(two.provisional)}`);
    }
  });
  check(() => {
    // Three runs: the control leg. The list is EMPTY and present.
    const three = depthSet([
      runOf('r1', [testTask('a', 0, 10_000)]),
      runOf('r2', [testTask('a', 0, 30_000)]),
      runOf('r3', [testTask('a', 0, 20_000)]),
    ]);
    if (three.packages.a !== 20) throw new Error(`depth: three runs did not median to 20 (${three.packages.a})`);
    if (!Array.isArray(three.provisional) || three.provisional.length !== 0) {
      throw new Error(`depth: a package measured by three runs was reported provisional (${JSON.stringify(three.provisional)})`);
    }
  });
  check(() => {
    // RUNS ARE NOT EXECUTED RUNS. Three runs accumulated, `b` replayed in two
    // of them: `a` has met the minimum, `b` has one reading and is named.
    const mixed = depthSet([
      runOf('r1', [testTask('a', 0, 10_000), testTask('b', 0, 50_000)]),
      runOf('r2', [testTask('a', 0, 11_000), testTask('b', 0, 90, 'HIT')]),
      runOf('r3', [testTask('a', 0, 12_000), testTask('b', 0, 90, 'HIT')]),
    ]);
    if (mixed.provisional.join(',') !== 'b') {
      throw new Error(`depth: three runs were counted as three samples of a package two of them replayed (${JSON.stringify(mixed.provisional)})`);
    }
  });
  check(() => {
    // A failed suite is not an execution that counts either.
    const red = depthSet([
      runOf('r1', [testTask('a', 0, 10_000)]),
      runOf('r2', [testTask('a', 0, 10_000)]),
      runOf('r3', [testTask('a', 0, 500, 'MISS', 1)]),
    ]);
    if (red.provisional.join(',') !== 'a') throw new Error(`depth: a failed run counted toward the minimum (${JSON.stringify(red.provisional)})`);
  });
  check(() => {
    // A sliced package counts a run only when THAT run assembled every slice:
    // two complete runs plus one with a slice missing is two, not three.
    const sliceDepth = depthSet([
      runOf('r1', [slicedTask('cli', 0, 300_000, 1, 2)]),
      runOf('r1', [slicedTask('cli', 0, 300_000, 2, 2)]),
      runOf('r2', [slicedTask('cli', 0, 310_000, 1, 2)]),
      runOf('r2', [slicedTask('cli', 0, 310_000, 2, 2)]),
      runOf('r3', [slicedTask('cli', 0, 320_000, 1, 2), testTask('a', 0, 10_000)]),
    ]);
    if (sliceDepth.packages.cli !== 610 || sliceDepth.provisional[0] !== 'a' || !sliceDepth.provisional.includes('cli')) {
      throw new Error(
        `depth: an incomplete slice set counted toward the minimum (cli ${sliceDepth.packages.cli}, ` +
          `provisional ${JSON.stringify(sliceDepth.provisional)})`
      );
    }
  });
  check(() => {
    // The bar travels with the list, so a reader needs no knowledge of which
    // version of this script wrote the file.
    const withBar = depthSet([runOf('r1', [testTask('a', 0, 10_000)])], { provenance: { measuredAt: 'x' } });
    if (withBar.provenance.minimumRuns !== MINIMUM_EXECUTED_RUNS || withBar.provenance.measuredAt !== 'x') {
      throw new Error(`depth: provenance does not record the bar beside the caller's fields (${JSON.stringify(withBar.provenance)})`);
    }
  });
  check(() => {
    // The rule reads the bar it is given -- a minimum of one makes the same
    // one-run set non-provisional, so the default is what is being pinned above.
    const lax = depthSet([runOf('r1', [testTask('a', 0, 10_000)])], { minimumRuns: 1 });
    if (lax.provisional.length !== 0) throw new Error(`depth: the minimum is not the one passed in (${JSON.stringify(lax.provisional)})`);
  });
  // The carry: a weight moved forward unchanged keeps the depth it was measured at.
  const carryCase = (carryProvisional) =>
    depthSet(
      [
        runOf('r1', [testTask('a', 0, 10_000), testTask('cached', 0, 90, 'HIT')]),
        runOf('r2', [testTask('a', 0, 10_000), testTask('cached', 0, 90, 'HIT')]),
        runOf('r3', [testTask('a', 0, 10_000), testTask('cached', 0, 90, 'HIT')]),
      ],
      { carryFrom: { a: 9, cached: 500 }, carryProvisional }
    );
  check(() => {
    // A prior dataset with NO `provisional` key never recorded a depth (the one
    // this landed on rested on a single run), so its carried weight is not shown
    // to meet the minimum.
    const legacy = carryCase(null);
    if (legacy.packages.cached !== 500 || legacy.provisional.join(',') !== 'cached') {
      throw new Error(`depth: a weight carried from a depth-less dataset was not provisional (${JSON.stringify(legacy.provisional)})`);
    }
  });
  check(() => {
    const met = carryCase([]);
    if (met.provisional.length !== 0) {
      throw new Error(`depth: a weight carried from a dataset that met the minimum was marked provisional (${JSON.stringify(met.provisional)})`);
    }
  });
  check(() => {
    const stillShort = carryCase(['cached']);
    if (stillShort.provisional.join(',') !== 'cached') {
      throw new Error(`depth: a provisional weight lost the mark by being carried (${JSON.stringify(stillShort.provisional)})`);
    }
  });
  check(() => {
    if (!threw(() => carryCase('cached'))) throw new Error('depth: a malformed prior `provisional` was guessed at instead of refused');
  });
  check(() => {
    // The spread table: a measured row carries its run count and min/median/max,
    // a carried row says so instead of inventing numbers, the provisional mark
    // is in the row, and the noisiest package is the first row.
    const runs = [
      runOf('r1', [testTask('a', 0, 10_000), testTask('b', 0, 20_000), testTask('cached', 0, 90, 'HIT')]),
      runOf('r2', [testTask('a', 0, 30_000), testTask('cached', 0, 90, 'HIT')]),
      runOf('r3', [testTask('a', 0, 20_000), testTask('cached', 0, 90, 'HIT')]),
    ];
    const ds = depthSet(runs, { carryFrom: { cached: 500 }, carryProvisional: [] });
    const table = renderSpread({ bySample: collectSamples(runs).bySample, dataset: ds });
    const body = table.split('\n').filter((l) => l.startsWith('| `'));
    if (body.length !== 3) throw new Error(`spread: expected one row per package, got ${body.length}:\n${table}`);
    if (body[0] !== '| `a` | 3 | 10.00 | 20.00 | 30.00 | 3.00× | 37.50 |  |') throw new Error(`spread: the widest row is wrong: ${body[0]}`);
    if (!body.some((l) => l.startsWith('| `b` | 1 | 20.00 | 20.00 | 20.00 | 1.00× | — | provisional |'))) {
      throw new Error(`spread: the provisional row is wrong:\n${table}`);
    }
    if (!body.some((l) => l.startsWith('| `cached` | 0 | carried |'))) throw new Error(`spread: the carried row is wrong:\n${table}`);
    if (!table.includes(`minimum ${MINIMUM_EXECUTED_RUNS}`)) throw new Error('spread: the table does not state the minimum');
  });

  // -- The suite-duration ceilings (#16468) -------------------------------
  //
  // The ruled reading: a package's ceiling is its SLOWEST executed run in the
  // refresh window x 1.25 (not its median, which is the weight), a provisional
  // package gets none, and a refresh never moves a ceiling it already set.
  battery('suite-duration ceilings (#16468)');
  const windowRuns = [
    runOf('r1', [testTask('a', 0, 10_000), testTask('b', 0, 20_000), testTask('cached', 0, 90, 'HIT')]),
    runOf('r2', [testTask('a', 0, 30_000), testTask('cached', 0, 90, 'HIT')]),
    runOf('r3', [testTask('a', 0, 20_000), testTask('cached', 0, 90, 'HIT')]),
  ];
  const ceilingSet = (extra = {}) => depthSet(windowRuns, { carryFrom: { cached: 500 }, carryProvisional: [], ...extra });
  check(() => {
    // The ruled headroom. Changing it is a ruling, not a tune.
    if (CEILING_HEADROOM !== 1.25) throw new Error(`ceilings: CEILING_HEADROOM is ${CEILING_HEADROOM}, not the ruled 1.25`);
  });
  check(() => {
    // THE RULED READING: the window MAXIMUM (30s) x 1.25 = 37.5s, not the
    // median (20s) x 1.25 = 25s -- which the window's own slowest run is over.
    const first = ceilingSet();
    if (first.ceilings.a !== 37.5) throw new Error(`ceilings: a read ${first.ceilings.a}, not its slowest run x 1.25 (37.5)`);
  });
  check(() => {
    // The weights are untouched: `a` still weighs its median.
    if (ceilingSet().packages.a !== 20) throw new Error(`ceilings: the median weight moved (${ceilingSet().packages.a})`);
  });
  check(() => {
    // Provisional: one executed run is not a baseline -- no ceiling, named why.
    const first = ceilingSet();
    if (Object.hasOwn(first.ceilings, 'b') || first.uncapped.b !== 'provisional') {
      throw new Error(`ceilings: a provisional package got ${JSON.stringify(first.ceilings.b)} / ${JSON.stringify(first.uncapped.b)}`);
    }
  });
  check(() => {
    // Carried and not provisional, with nothing to hold: no slowest run exists
    // in this window, so no ceiling, and the reason is named.
    const first = ceilingSet();
    if (Object.hasOwn(first.ceilings, 'cached') || first.uncapped.cached !== 'carried') {
      throw new Error(`ceilings: a carried package got ${JSON.stringify(first.ceilings.cached)} / ${JSON.stringify(first.uncapped.cached)}`);
    }
  });
  check(() => {
    // Every package lands in exactly one of the two maps.
    const first = ceilingSet();
    const names = Object.keys(first.packages);
    const both = names.filter((n) => Object.hasOwn(first.ceilings, n) === Object.hasOwn(first.uncapped, n));
    if (both.length) throw new Error(`ceilings: ${both.join(', ')} is in both maps or in neither`);
  });
  check(() => {
    // HELD, never raised: a prior 30s stays 30s although this window gives 37.5.
    const held = ceilingSet({ carryCeilings: { a: 30 } });
    if (held.ceilings.a !== 30) throw new Error(`ceilings: a refresh raised a held ceiling to ${held.ceilings.a}`);
  });
  check(() => {
    // HELD, never lowered: a quieter window is variance, not a faster suite.
    const held = ceilingSet({ carryCeilings: { a: 100 } });
    if (held.ceilings.a !== 100) throw new Error(`ceilings: a refresh lowered a held ceiling to ${held.ceilings.a}`);
  });
  check(() => {
    // A carried package keeps the ceiling an earlier window gave it, and a
    // ceiling for a package gone from the dataset goes with it.
    const held = ceilingSet({ carryCeilings: { cached: 640, gone: 9 } });
    if (held.ceilings.cached !== 640 || Object.hasOwn(held.uncapped, 'cached')) {
      throw new Error(`ceilings: a carried package lost its held ceiling (${JSON.stringify(held.ceilings)})`);
    }
    if (Object.hasOwn(held.ceilings, 'gone')) throw new Error('ceilings: a ceiling outlived its package');
  });
  check(() => {
    // A malformed prior table is refused, never guessed around.
    if (!threw(() => ceilingSet({ carryCeilings: [30] }))) throw new Error('ceilings: a prior list was read as a map');
    if (!threw(() => ceilingSet({ carryCeilings: { a: -1 } }))) throw new Error('ceilings: a negative prior ceiling was held');
  });
  check(() => {
    // A file-sharded package's ceiling is from its per-run SUMS: the slowest
    // whole run (650s), never the slowest slice (330s).
    const sliceRun = (run, x, y) => [
      runOf(run, [slicedTask('cli', 0, x, 1, 2)]),
      runOf(run, [slicedTask('cli', 0, y, 2, 2)]),
    ];
    const ds = depthSet([...sliceRun('r1', 300_000, 300_000), ...sliceRun('r2', 310_000, 310_000), ...sliceRun('r3', 320_000, 330_000)]);
    if (ds.ceilings.cli !== 812.5) throw new Error(`ceilings: a sliced package read ${ds.ceilings.cli}, not its slowest whole run x 1.25 (812.5)`);
  });
  check(() => {
    // The headroom travels with the table, like the minimum.
    if (ceilingSet().provenance.ceilingHeadroom !== CEILING_HEADROOM) throw new Error('ceilings: provenance does not record the headroom');
  });
  check(() => {
    // Rounding is UP, so the window's slowest run is never over its own line.
    if (ceilingOf([1.0001]) < 1.0001 * CEILING_HEADROOM) throw new Error(`ceilings: rounding put the line under max x headroom (${ceilingOf([1.0001])})`);
    if (!threw(() => ceilingOf([]))) throw new Error('ceilings: an empty reading set produced a ceiling');
  });
  check(() => {
    // The spread table shows a held ceiling this window would have set
    // differently, and a run already over it.
    const held = ceilingSet({ carryCeilings: { a: 25 } });
    const table = renderSpread({ bySample: collectSamples(windowRuns).bySample, dataset: held });
    const row = table.split('\n').find((l) => l.startsWith('| `a` |'));
    if (row !== '| `a` | 3 | 10.00 | 20.00 | 30.00 | 3.00× | 25.00 | held; this window: 37.50; ⚠ a window run is OVER its held ceiling |') {
      throw new Error(`spread: the held row is wrong: ${row}`);
    }
  });

  // -- The refresh diff, its density guard and the per-file budget ---------
  //
  // #22949 ruling E, items 2 and 3. The two fixtures the ruling's acceptance
  // names are the first two cases after the pins: a DENSITY-ONLY rise (the
  // run got denser and every suite in it slowed -- not a finding) and a CODE
  // rise (one package grew against the rest of its run -- a finding). Every
  // other case is a way the first two could be read wrong.
  battery('refresh diff and per-file budget (#22949 E)');
  const diffCounts = new Map(['a', 'b', 'c', 'd', 'e'].map((n) => [n, 5]));
  // A window of `n` identical runs, each executing the packages given as
  // [name, seconds] pairs; `carry` merges into a prior dataset like the lane does.
  const windowOf = (prefix, pairs, n = 3, extra = {}) =>
    buildDataset({
      perSummary: Array.from({ length: n }, (_, i) =>
        runOf(`${prefix}${i + 1}`, pairs.map(([name, s, status = 'MISS']) => testTask(name, 0, s * 1000, status)))
      ),
      fileCounts: diffCounts,
      provenance: { runs: Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`) },
      ...extra,
    });
  // The previous window: four packages executed per run; `a` is 10 of 100 s.
  const priorWindow = windowOf('p', [['a', 10], ['b', 30], ['c', 20], ['d', 40]]);
  // DENSITY ONLY: a fifth package executes in every run (5 per run: 1.25x the
  // previous 4, comparable) and every suite slows 1.3x around it. `a` is up
  // 1.3x, but its share of its runs' executed total FELL (13 of 160 s).
  const denserWindow = windowOf('n', [['a', 13], ['b', 39], ['c', 26], ['d', 52], ['e', 30]]);
  // CODE: the same four packages at the same density, and `a` alone 2.5x.
  const codeWindow = windowOf('n', [['a', 25], ['b', 30], ['c', 20], ['d', 40]]);

  check(() => {
    // "COMPARABLE" IS A NUMBER: two windows are of comparable density when
    // their mean count of executed packages per run (cache replays excluded)
    // is within 1.25x of each other -- the ceiling's own factor, which is
    // also the rise factor and the density guard's. Changing any of the three
    // is a ruling, not a tune.
    if (DENSITY_COMPARABLE_FACTOR !== 1.25 || DENSITY_COMPARABLE_FACTOR !== CEILING_HEADROOM) {
      throw new Error(`diff: "comparable" is ${DENSITY_COMPARABLE_FACTOR}x, not the ruled 1.25x (the ceiling's own factor)`);
    }
    if (RISE_FACTOR !== CEILING_HEADROOM) throw new Error(`diff: the rise factor is ${RISE_FACTOR}, not the ceiling's own ${CEILING_HEADROOM}`);
    if (FILE_BUDGET_SECONDS !== 10) throw new Error(`diff: the per-file budget is ${FILE_BUDGET_SECONDS} s, not objectstack#22998's 10 s`);
  });
  check(() => {
    // The number, on both sides of the line: 20 and 25 executed packages per
    // run are comparable (exactly 1.25x), 20 and 25.1 are not, the order does
    // not matter, and a window that executed nothing is comparable with none.
    if (!densityComparable(20, 25) || !densityComparable(25, 20)) throw new Error('diff: 20 vs 25 (1.25x) read as not comparable');
    if (densityComparable(20, 25.1) || densityComparable(25.1, 20)) throw new Error('diff: 20 vs 25.1 (over 1.25x) read as comparable');
    if (densityComparable(0, 5) || densityComparable(5, 0)) throw new Error('diff: a zero density was comparable');
  });
  check(() => {
    // THE DENSITY-ONLY FIXTURE: a rise, and NOT a finding.
    const d = diffRefresh({ prior: priorWindow, refreshed: denserWindow });
    const a = d.rises.find((r) => r.name === 'a');
    if (!a || a.ratio !== 1.3) throw new Error(`diff: the density-only rise was not listed (${JSON.stringify(d.rises)})`);
    if (a.verdict !== RISE_VERDICTS.densityOnly || d.findings.length !== 0) {
      throw new Error(`diff: a rise explained by density alone was read as ${a.verdict} (findings ${d.findings.length})`);
    }
    if (d.baseline !== null || !d.density.comparable) throw new Error(`diff: 4 vs 5 executed per run was not comparable (${d.baseline})`);
  });
  check(() => {
    // THE CODE FIXTURE: a rise, and a finding -- its share rose with it.
    const d = diffRefresh({ prior: priorWindow, refreshed: codeWindow });
    const a = d.rises.find((r) => r.name === 'a');
    if (!a || a.verdict !== RISE_VERDICTS.finding || d.findings.length !== 1 || d.findings[0].name !== 'a') {
      throw new Error(`diff: a package that grew against its run was not a finding (${JSON.stringify(d.rises)})`);
    }
    if (!(a.shareRatio >= 1.25)) throw new Error(`diff: the finding's share ratio reads ${a.shareRatio}`);
  });
  check(() => {
    // The density tag: one entry per run, newest first as fed, executed count
    // per run -- and the share is the package's seconds over its run's total.
    const tags = priorWindow.density.runs;
    if (tags.map((r) => `${r.run}:${r.executed}`).join(',') !== 'p1:4,p2:4,p3:4') {
      throw new Error(`diff: the density tags read ${JSON.stringify(tags)}`);
    }
    if (priorWindow.density.shares.a !== 0.1 || priorWindow.density.shares.d !== 0.4) {
      throw new Error(`diff: the shares read ${JSON.stringify(priorWindow.density.shares)}`);
    }
  });
  check(() => {
    // REPLAYS EXCLUDED from the tag and from the run's executed total: a HIT
    // beside two executions is a density of 2, and `a`'s share is of 40 s.
    const ds = windowOf('h', [['a', 10], ['b', 30], ['c', 0.09, 'HIT']]);
    if (ds.density.runs[0].executed !== 2 || ds.density.shares.a !== 0.25 || Object.hasOwn(ds.density.shares, 'c')) {
      throw new Error(`diff: a cache replay counted toward the density reading (${JSON.stringify(ds.density)})`);
    }
  });
  check(() => {
    // A run that executed NOTHING carries no tag: it contributed no reading.
    const ds = buildDataset({
      perSummary: [runOf('r1', [testTask('a', 0, 10_000)]), runOf('r2', [testTask('a', 0, 90, 'HIT')])],
      fileCounts: diffCounts,
      provenance: {},
    });
    if (ds.density.runs.map((r) => r.run).join(',') !== 'r1') {
      throw new Error(`diff: a fully replayed run was tagged (${JSON.stringify(ds.density.runs)})`);
    }
  });
  check(() => {
    // A sliced package counts ONCE in a run that assembled every slice, and
    // not at all in a run that could not -- the weight's own rule.
    const ds = buildDataset({
      perSummary: [
        runOf('r1', [slicedTask('cli', 0, 300_000, 1, 2), testTask('a', 0, 10_000)]),
        runOf('r1', [slicedTask('cli', 0, 300_000, 2, 2)]),
        runOf('r2', [slicedTask('cli', 0, 300_000, 1, 2), testTask('a', 0, 10_000)]),
      ],
      fileCounts: new Map([['a', 5], ['cli', 300]]),
      provenance: {},
    });
    if (ds.density.runs.map((r) => `${r.run}:${r.executed}`).join(',') !== 'r1:2,r2:1') {
      throw new Error(`diff: a sliced package was tagged per slice or per partial set (${JSON.stringify(ds.density.runs)})`);
    }
  });
  check(() => {
    // The factor's boundary: 1.25x is a rise, 1.24x is not.
    const at = diffRefresh({ prior: priorWindow, refreshed: windowOf('n', [['a', 12.5], ['b', 30], ['c', 20], ['d', 40]]) });
    const under = diffRefresh({ prior: priorWindow, refreshed: windowOf('n', [['a', 12.4], ['b', 30], ['c', 20], ['d', 40]]) });
    if (!at.rises.some((r) => r.name === 'a') || under.rises.some((r) => r.name === 'a')) {
      throw new Error('diff: the rise boundary is not "up by 1.25x or more"');
    }
  });
  check(() => {
    // THE FIRST DIFF AFTER THIS LANDS: the previous dataset predates ruling E,
    // so nothing is judged -- the code rise is listed as a BASELINE reading,
    // no finding, and the reason says why.
    const { density: _drop, ...legacy } = priorWindow;
    const d = diffRefresh({ prior: legacy, refreshed: codeWindow });
    if (d.findings.length !== 0 || d.rises.some((r) => r.verdict !== RISE_VERDICTS.baseline)) {
      throw new Error(`diff: a diff against a pre-ruling dataset judged a rise (${JSON.stringify(d.rises)})`);
    }
    if (!/before ruling E/.test(d.baseline ?? '')) throw new Error(`diff: the baseline reason is ${JSON.stringify(d.baseline)}`);
  });
  check(() => {
    // NOT COMPARABLE: 6 executed per run against 4 (1.5x). The code rise is a
    // baseline reading, not a finding -- like is compared only with like.
    const busy = windowOf('n', [['a', 25], ['b', 30], ['c', 20], ['d', 40], ['e', 30], ['f', 5]]);
    const d = diffRefresh({ prior: priorWindow, refreshed: busy });
    if (d.findings.length !== 0 || d.density.comparable || !/not of comparable density/.test(d.baseline ?? '')) {
      throw new Error(`diff: windows 1.5x apart in density were compared (${d.baseline})`);
    }
  });
  check(() => {
    // PROVISIONAL: a weight on fewer than three executed runs is not a
    // baseline, so its rise is a reading, not a finding.
    const d = diffRefresh({ prior: priorWindow, refreshed: windowOf('n', [['a', 25], ['b', 30], ['c', 20], ['d', 40]], 2) });
    const a = d.rises.find((r) => r.name === 'a');
    if (a?.verdict !== RISE_VERDICTS.provisional || d.findings.length !== 0) {
      throw new Error(`diff: a provisional rise read as ${a?.verdict}`);
    }
  });
  check(() => {
    // CARRIED: re-confirmed by a cache HIT and executed in no run of this
    // window -- counted, never compared, whatever the weights say.
    const refreshed = windowOf('n', [['a', 25], ['b', 30], ['c', 20], ['d', 0.09, 'HIT']], 3, {
      carryFrom: { d: 40 },
      carryProvisional: [],
    });
    const d = diffRefresh({ prior: priorWindow, refreshed });
    if (d.carried.join(',') !== 'd' || d.rises.some((r) => r.name === 'd') || d.downs.some((r) => r.name === 'd')) {
      throw new Error(`diff: a carried weight was compared (${JSON.stringify(d.carried)})`);
    }
  });
  check(() => {
    // NO PRIOR SHARE: the previous window carried `d`, so it has no share to
    // judge against -- listed, not filed.
    // Four executed per run on both sides of the diff, so the density is
    // comparable and the missing share is the only thing in the way.
    const priorCarried = windowOf('p', [['a', 10], ['b', 30], ['c', 20], ['e', 30], ['d', 0.09, 'HIT']], 3, {
      carryFrom: { d: 40 },
      carryProvisional: [],
    });
    const d = diffRefresh({ prior: priorCarried, refreshed: windowOf('n', [['a', 10], ['b', 30], ['c', 20], ['d', 60]]) });
    const row = d.rises.find((r) => r.name === 'd');
    if (row?.verdict !== RISE_VERDICTS.noShare || d.findings.length !== 0) throw new Error(`diff: an unshared rise read as ${row?.verdict}`);
  });
  check(() => {
    // A malformed `density` was generated, so it is refused, never read.
    for (const density of [{ runs: [], shares: {} }, { runs: [{ run: 'r', executed: 0 }], shares: {} }, { runs: [{ run: 'r', executed: 1 }], shares: 'x' }]) {
      if (!threw(() => diffRefresh({ prior: { ...priorWindow, density }, refreshed: codeWindow }))) {
        throw new Error(`diff: a malformed density was read (${JSON.stringify(density)})`);
      }
    }
  });

  // The per-file half: captures as the lane lays them out, one directory per run.
  const fileRow = (pkg, file, ms, replayed = false, project = null) => ({ pkg, file, project, tests: 1, ms, state: 'pass', replayed });
  const capture = (files) => ({ schema: TIMING_CAPTURE_SCHEMA, shard: '1/6', files, packages: [], cached: [], problems: [] });
  const captureByRun = new Map([
    ['n1', [capture([fileRow('a', 'test/slow.test.ts', 12_000), fileRow('a', 'test/edge.test.ts', 10_000), fileRow('b', 'test/replayed.test.ts', 30_000, true)])]],
    ['n2', [capture([fileRow('a', 'test/slow.test.ts', 11_000), fileRow('c', 'test/c.test.ts', 9_000)])]],
  ]);
  const windowForFiles = windowOf('n', [['a', 25], ['b', 30], ['c', 20], ['d', 0.09, 'HIT']], 3, { carryFrom: { d: 40 }, carryProvisional: [] });
  const files = windowFiles({ byRun: captureByRun, runs: ['n1', 'n2', 'n3'], dataset: windowForFiles });
  check(() => {
    // Over budget means OVER: 12 s is listed with its slowest run, exactly
    // 10 s is not, and the file counts the runs it ran over in.
    if (files.over.length !== 1 || files.over[0].file !== 'test/slow.test.ts' || files.over[0].slowest.run !== 'n1') {
      throw new Error(`files: the over-budget list reads ${JSON.stringify(files.over.map((e) => [e.file, e.slowest]))}`);
    }
    if (files.over[0].runsOver.size !== 2 || files.over[0].runsSeen.size !== 2) throw new Error('files: the run counts are wrong');
  });
  check(() => {
    // A REPLAYED line is a duration from outside the window: left out, counted.
    if (files.over.some((e) => e.file === 'test/replayed.test.ts') || files.replayedRows !== 1) {
      throw new Error('files: a replayed file line was read as a measurement of this window');
    }
  });
  check(() => {
    // Which packages have no per-file reading, and why -- and which run left
    // no capture at all.
    if (files.withoutReading.carried.join(',') !== 'd' || files.withoutReading.noFileLine.join(',') !== 'b') {
      throw new Error(`files: the packages without a reading read ${JSON.stringify(files.withoutReading)}`);
    }
    if (files.runsWithoutCapture.join(',') !== 'n3' || files.runsRead !== 2) throw new Error(`files: a run with no capture was not named`);
  });
  check(() => {
    // The rendered body: the finding with both numbers and its slowest file,
    // its ready Protects line, the file over budget, the reasons -- and the
    // density-only rise is NOT in the seat's list.
    const d = diffRefresh({ prior: priorWindow, refreshed: codeWindow });
    const body = renderRefreshDiff({ diff: d, files });
    if (!body.includes('| `a` | 10.00 | 25.00 | 2.50× |') || !body.includes('`test/slow.test.ts` 12.00 s (run `n1`)')) {
      throw new Error(`render: the finding row is wrong:\n${body}`);
    }
    if (!body.includes('`Protects: a suite weight 10.00 s → 25.00 s (2.50×)')) throw new Error(`render: no Protects line for the finding:\n${body}`);
    if (!body.includes('| `test/slow.test.ts` | `a` | `n1` | 12.00 | 2 / 2 |')) throw new Error(`render: the file row is wrong:\n${body}`);
    if (!body.includes('carried, every run of the window replayed it: `d`')) throw new Error('render: the carried package was not named');
    const densityOnly = renderRefreshDiff({ diff: diffRefresh({ prior: priorWindow, refreshed: denserWindow }), files });
    if (densityOnly.includes('Protects: a ') || !densityOnly.includes('no card this time')) {
      throw new Error(`render: a density-only rise reached the seat's filing list:\n${densityOnly}`);
    }
  });
  check(() => {
    // NOT MEASURED reads as such, never as an empty list; and the body is safe
    // for GitHub's sanitizer: no less-than character anywhere in it.
    const body = renderRefreshDiff({ diff: diffRefresh({ prior: priorWindow, refreshed: codeWindow }), files: null, filesNotMeasured: 'No capture.' });
    if (!body.includes('(10 s of wall, unless the file declares a measured budget with its class): NOT MEASURED') || !body.includes('This is not "no file is over budget"')) {
      throw new Error(`render: a missing per-file reading did not say NOT MEASURED:\n${body}`);
    }
    if (body.includes('<') || renderRefreshDiff({ diff: diffRefresh({ prior: priorWindow, refreshed: codeWindow }), files }).includes('<')) {
      throw new Error('render: the body carries a less-than character, which the GitHub sanitizer can eat with everything after it');
    }
  });
  check(() => {
    // Downs are ONE line, and the down by the factor is named in it.
    const lighter = windowOf('n', [['a', 10], ['b', 20], ['c', 19], ['d', 40]]);
    const body = renderRefreshDiff({ diff: diffRefresh({ prior: priorWindow, refreshed: lighter }), files });
    const lines = body.split('\n').filter((l) => l.startsWith('**Down:**'));
    if (lines.length !== 1 || !lines[0].includes('2 package(s) lighter, 1 by the same factor') || !lines[0].includes('`b` 30.00 → 20.00 s')) {
      throw new Error(`render: the down summary reads ${JSON.stringify(lines)}`);
    }
  });
  check(() => {
    // The captures reader: a foreign schema is a named problem, an absent
    // directory is `present: false`, and the CLI round trip writes the body.
    const dir = mkdtempSync(path.join(tmpdir(), 'os-refresh-diff-'));
    try {
      const caps = path.join(dir, 'captures');
      mkdirSync(path.join(caps, 'n1', '1'), { recursive: true });
      mkdirSync(path.join(caps, 'n2', '1'), { recursive: true });
      writeFileSync(path.join(caps, 'n1', '1', 'shard-1.json'), JSON.stringify(captureByRun.get('n1')[0]));
      writeFileSync(path.join(caps, 'n2', '1', 'shard-1.json'), JSON.stringify({ schema: 'test-timing-capture/999', files: [] }));
      const read = readWindowCaptures(caps);
      if (read.byRun.get('n1').length !== 1 || read.byRun.get('n2').length !== 0 || !read.problems.some((p) => p.includes('test-timing-capture/999'))) {
        throw new Error(`captures: the reader read ${JSON.stringify(read.problems)}`);
      }
      if (readWindowCaptures(path.join(dir, 'absent')).present !== false) throw new Error('captures: an absent directory read as present');
      writeFileSync(path.join(dir, 'prior.json'), JSON.stringify(priorWindow));
      writeFileSync(path.join(dir, 'refreshed.json'), JSON.stringify(codeWindow));
      const outFile = path.join(dir, 'diff.md');
      const quiet = console.error;
      console.error = () => {};
      let code;
      try {
        code = diffMain(['--diff', '--prior', path.join(dir, 'prior.json'), '--refreshed', path.join(dir, 'refreshed.json'), '--captures', caps, '--out', outFile], { packageDir: () => null });
      } finally {
        console.error = quiet;
      }
      const md = readFileSync(outFile, 'utf8');
      if (code !== 0 || !md.includes('**finding**') || !md.includes('`test/slow.test.ts` 12.00 s (run `n1`)')) {
        throw new Error(`cli: --diff exited ${code} and wrote:\n${md}`);
      }
      if (!threw(() => diffMain(['--diff', '--prior', 'x', '--refreshed', 'y', '--bogus', 'z']))) throw new Error('cli: an unknown --diff flag was accepted');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // -- A test file's own measured budget (ruling record 6181973363) ----------
  battery('per-file budget declarations (ruling 6181973363)');
  const [producerClass, wholePackageClass, typeGraphClass] = TEST_BUDGET_CLASSES;
  // The ruled spellings, as LITERALS: a case that read them back out of
  // TEST_BUDGET_CLASSES would still pass with a value deleted from it.
  const ruledClasses = ['spawns the real producer once per single-cause fixture', 'whole-package import', 'compiles the package type graph once'];
  const declare = (seconds, cls = producerClass, reason = 'each case spawns the gate once') =>
    `// test-budget: ${seconds} — ${cls}: ${reason}`;
  // Line 3 of the file is `decl`; `rest` follows the header's blank line 4.
  const fileWith = (decl, rest = "import { it } from 'vitest';\n") => `// Copyright (c) 2026 ObjectStack.\n//\n${decl}\n\n${rest}`;
  // The header of the two spec files the third class was ruled for, with the
  // declaration on line 2, where every declaration in the tree sits.
  const specFileWith = (decl) =>
    `// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.\n${decl}\n\nimport { describe, it, expect } from 'vitest';\nimport ts from 'typescript';\n`;
  const typeGraphLine =
    '// test-budget: 30 — compiles the package type graph once: one ts.createProgram over the published entries, and every probe after the first reads that one program';
  const refusalOf = (fn) => {
    try {
      fn();
    } catch (err) {
      return String(err?.message ?? err);
    }
    return null;
  };
  check(() => {
    // The three classes, spelled as their rulings name them, in order, and no fourth.
    if (
      TEST_BUDGET_CLASSES.length !== 3 ||
      producerClass !== ruledClasses[0] ||
      wholePackageClass !== ruledClasses[1] ||
      typeGraphClass !== ruledClasses[2]
    ) {
      throw new Error(`budget: the classes read ${JSON.stringify(TEST_BUDGET_CLASSES)}`);
    }
  });
  check(() => {
    // The third class (ruling record 6212133431), in the line the ruling
    // writes, under the header of the files it was ruled for: a declared budget.
    const d = readTestBudget(specFileWith(typeGraphLine), 'packages/spec/src/contracts/scoped-context.test.ts');
    if (d?.seconds !== 30 || d.cls !== ruledClasses[2] || d.line !== 2 || !d.reason.startsWith('one ts.createProgram over')) {
      throw new Error(`budget: the third class's declaration read ${JSON.stringify(d)}`);
    }
  });
  check(() => {
    // The two earlier classes still read, in that same header: the third
    // took nothing from them.
    for (const cls of ruledClasses.slice(0, 2)) {
      const d = readTestBudget(specFileWith(declare(40, cls, 'r')), 'f.test.ts');
      if (d?.seconds !== 40 || d.cls !== cls || d.line !== 2) throw new Error(`budget: the class "${cls}" read ${JSON.stringify(d)}`);
    }
  });
  check(() => {
    // A near miss of the third class is REFUSED, never read as a nearby class:
    // the refusal names the file and line, the spelling, and all three classes.
    for (const near of [
      'compiles the package type-graph once',
      'compiles the package type graph',
      'compiles the type graph once',
      'compiles the packages type graph once',
      'Compiles the package type graph once',
      'compiles the package type graph once ',
    ]) {
      const msg = refusalOf(() => readTestBudget(fileWith(declare(30, near)), 'f.test.ts'));
      if (!msg?.startsWith('f.test.ts:3: ') || !msg.includes(`"${near}"`) || !ruledClasses.every((c) => msg.includes(`"${c}"`))) {
        throw new Error(`budget: the near miss "${near}" read as ${msg}`);
      }
    }
  });
  check(() => {
    // Each class parses, in a `//` header and below a header docblock.
    const d = readTestBudget(fileWith(declare(1130)), 'f.test.ts');
    if (d?.seconds !== 1130 || d.cls !== producerClass || d.reason !== 'each case spawns the gate once' || d.line !== 3) {
      throw new Error(`budget: a well-formed declaration read ${JSON.stringify(d)}`);
    }
    const docblock = `// Copyright\n\n/**\n * Every module.\n */\n${declare(60, wholePackageClass, 'imports every module')}\nimport x from 'y';\n`;
    const w = readTestBudget(docblock, 'g.test.ts');
    if (w?.seconds !== 60 || w.cls !== wholePackageClass || w.line !== 6) throw new Error(`budget: a declaration under a docblock read ${JSON.stringify(w)}`);
  });
  check(() => {
    // No declaration is null, and the token in CODE (a string, not a comment line) is no attempt.
    if (readTestBudget(fileWith('// nothing declared'), 'f.test.ts') !== null) throw new Error('budget: a file with no declaration declared one');
    if (readTestBudget(fileWith('//', `const s = '${declare(5, 'x')}';\n`), 'f.test.ts') !== null) {
      throw new Error('budget: a test-budget string in code was read as a declaration');
    }
  });
  check(() => {
    // A class naming none of them is REFUSED, naming the file and the line.
    const msg = refusalOf(() => readTestBudget(fileWith(declare(1130, 'slow by nature')), 'packages/x/a.test.ts'));
    if (!msg?.startsWith('packages/x/a.test.ts:3: ') || !msg.includes('slow by nature')) throw new Error(`budget: a class naming none of them read as ${msg}`);
  });
  check(() => {
    // A number off the 10 s grid, at or under the line, or not a whole number is REFUSED.
    for (const n of ['1135', '10', '0', '0130', '1130.5', '-20']) {
      const msg = refusalOf(() => readTestBudget(fileWith(declare(n)), 'f.test.ts'));
      if (!msg?.startsWith('f.test.ts:3: ')) throw new Error(`budget: the number ${n} read as ${msg}`);
    }
  });
  check(() => {
    // Every near-miss spelling is a REFUSED attempt, never a skipped comment.
    for (const decl of [
      declare(1130, producerClass, ''),
      declare(1130).replace(' — ', ' -- '),
      declare(1130).replace('1130', '1130 s'),
      ` ${declare(1130)}`,
      declare(1130).replace('test-budget', 'Test-Budget'),
      declare(1130).replace('test-budget', 'test budget'),
      `/* ${declare(1130).slice(3)} */`,
      `/**\n * ${declare(1130).slice(3)}\n */`,
    ]) {
      if (!refusalOf(() => readTestBudget(fileWith(decl), 'f.test.ts'))?.startsWith('f.test.ts:')) {
        throw new Error(`budget: the near miss ${JSON.stringify(decl)} was not refused`);
      }
    }
  });
  check(() => {
    // A second declaration, and one below the header, are REFUSED at their own line.
    if (!refusalOf(() => readTestBudget(fileWith(`${declare(1130)}\n${declare(1130)}`), 'f.test.ts'))?.startsWith('f.test.ts:4: ')) {
      throw new Error('budget: a second declaration was not refused');
    }
    if (!refusalOf(() => readTestBudget(fileWith('//', `import x from 'y';\n${declare(1130)}\n`), 'f.test.ts'))?.startsWith('f.test.ts:6: ')) {
      throw new Error('budget: a declaration below the header was not refused');
    }
  });

  // windowFiles with declarations: `gate` declared and under, `over` declared
  // and over in one of its two runs, `plain` undeclared, `gone` not in the
  // tree, `fast` under the line -- and never asked for its declaration.
  const asked = [];
  const declaredStub = (pkg, file) => {
    asked.push(file);
    if (file === 'src/fast.test.ts') throw new Error('the declaration of a file under the line was read');
    if (file === 'src/gone.test.ts') return { absent: 'no file at packages/spec/src/gone.test.ts in this checkout' };
    return file.startsWith('scripts/') ? { seconds: 1130, cls: producerClass, reason: 'r', line: 3 } : null;
  };
  const budgetedFiles = windowFiles({
    byRun: new Map([
      ['m1', [capture([fileRow('spec', 'scripts/gate.test.ts', 900_000), fileRow('spec', 'scripts/over.test.ts', 1_200_000), fileRow('spec', 'src/plain.test.ts', 12_000), fileRow('spec', 'src/gone.test.ts', 15_000), fileRow('spec', 'src/fast.test.ts', 3_000)])]],
      ['m2', [capture([fileRow('spec', 'scripts/gate.test.ts', 950_000), fileRow('spec', 'scripts/over.test.ts', 1_100_000)])]],
    ]),
    runs: ['m1', 'm2'],
    dataset: null,
    declaredBudget: declaredStub,
  });
  const listed = (file) => budgetedFiles.over.find((e) => e.file === file);
  check(() => {
    // Declared and under its budget: NOT listed, and named as held to it.
    if (listed('scripts/gate.test.ts') || !budgetedFiles.declared.some((e) => e.file === 'scripts/gate.test.ts' && e.budgetSeconds === 1130)) {
      throw new Error(`files: a file under its declared budget was listed (${JSON.stringify(budgetedFiles.over.map((e) => e.file))})`);
    }
  });
  check(() => {
    // Declared and over it: listed with its own budget, its runs counted against that budget.
    const e = listed('scripts/over.test.ts');
    if (e?.budgetSeconds !== 1130 || e.runsOver.size !== 1 || e.runsSeen.size !== 2) throw new Error(`files: a file over its declared budget read ${JSON.stringify(e)}`);
  });
  check(() => {
    // Undeclared and over the line: listed as before, against 10 s.
    const e = listed('src/plain.test.ts');
    if (e?.budgetSeconds !== FILE_BUDGET_SECONDS || e.declared !== null || e.runsOver.size !== 1) throw new Error(`files: an undeclared file read ${JSON.stringify(e)}`);
  });
  check(() => {
    // Not in the tree: the 10 s line holds -- listed, and named as unread.
    if (listed('src/gone.test.ts')?.budgetSeconds !== FILE_BUDGET_SECONDS || budgetedFiles.budgetNotRead.map((e) => e.file).join(',') !== 'src/gone.test.ts') {
      throw new Error(`files: a file missing from the tree read ${JSON.stringify(budgetedFiles.budgetNotRead)}`);
    }
  });
  check(() => {
    // Only the files over the line are asked; the stub throws on any other.
    if ([...asked].sort().join(',') !== 'scripts/gate.test.ts,scripts/over.test.ts,src/gone.test.ts,src/plain.test.ts') {
      throw new Error(`files: the declarations asked for were ${JSON.stringify(asked)}`);
    }
  });
  check(() => {
    // The rendered rows: the budget that applied, the files held to theirs, the unread one.
    const body = renderRefreshDiff({ diff: diffRefresh({ prior: priorWindow, refreshed: codeWindow }), files: budgetedFiles });
    for (const want of [
      '| `scripts/over.test.ts` | `spec` | `m1` | 1200.00 (declared 1130) | 1 / 2 |',
      '| `src/plain.test.ts` | `spec` | `m1` | 12.00 | 1 / 1 |',
      '`scripts/gate.test.ts` (`spec`) 950.00 s of its 1130 s',
      '`src/gone.test.ts` (`spec`): no file at packages/spec/src/gone.test.ts in this checkout',
    ]) {
      if (!body.includes(want)) throw new Error(`render: missing ${JSON.stringify(want)}:\n${body}`);
    }
    if (body.includes('<')) throw new Error('render: the body carries a less-than character');
  });
  check(() => {
    // The CLI, from files on disk: a declared file under its budget is held to
    // it; a malformed declaration REFUSES the diff (it throws, so the process
    // exits non-zero and the workflow quotes it), naming the file and the line,
    // with no body written.
    const dir = mkdtempSync(path.join(tmpdir(), 'os-refresh-budget-'));
    try {
      const pkgDir = path.join(dir, 'spec');
      mkdirSync(path.join(pkgDir, 'scripts'), { recursive: true });
      writeFileSync(path.join(pkgDir, 'scripts', 'gate.test.ts'), fileWith(declare(1130)));
      writeFileSync(path.join(pkgDir, 'scripts', 'bad.test.ts'), fileWith(declare(1130, 'slow by nature')));
      writeFileSync(path.join(dir, 'prior.json'), JSON.stringify(priorWindow));
      writeFileSync(path.join(dir, 'refreshed.json'), JSON.stringify(codeWindow));
      const run = (file, ms, out) => {
        const caps = path.join(dir, `captures-${out}`);
        mkdirSync(path.join(caps, 'n1', '1'), { recursive: true });
        writeFileSync(path.join(caps, 'n1', '1', 'shard-1.json'), JSON.stringify(capture([fileRow('spec', file, ms)])));
        const argv = ['--diff', '--prior', path.join(dir, 'prior.json'), '--refreshed', path.join(dir, 'refreshed.json'), '--captures', caps, '--out', path.join(dir, out)];
        const quiet = console.error;
        console.error = () => {};
        try {
          return diffMain(argv, { packageDir: (name) => (name === 'spec' ? pkgDir : null) });
        } finally {
          console.error = quiet;
        }
      };
      const code = run('scripts/gate.test.ts', 900_000, 'held.md');
      const md = readFileSync(path.join(dir, 'held.md'), 'utf8');
      if (code !== 0 || md.includes('| `scripts/gate.test.ts`') || !md.includes('`scripts/gate.test.ts` (`spec`) 900.00 s of its 1130 s')) {
        throw new Error(`cli: a declared file under its budget exited ${code} and wrote:\n${md}`);
      }
      const msg = refusalOf(() => run('scripts/bad.test.ts', 20_000, 'refused.md'));
      if (!msg?.includes(`${path.join('spec', 'scripts', 'bad.test.ts')}:3: `) || existsSync(path.join(dir, 'refused.md'))) {
        throw new Error(`cli: a malformed declaration did not refuse the diff (${msg})`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  check(() => {
    // The third class end to end, from a file on disk through --diff: at the
    // card's slowest CI reading (18.1 s) the file is held to its 30 s and named
    // with its class; read over the 30 s, it is listed against them.
    const dir = mkdtempSync(path.join(tmpdir(), 'os-refresh-type-graph-'));
    try {
      const pkgDir = path.join(dir, 'spec');
      mkdirSync(path.join(pkgDir, 'src', 'integration'), { recursive: true });
      writeFileSync(path.join(pkgDir, 'src', 'integration', 'graph.test.ts'), specFileWith(typeGraphLine));
      writeFileSync(path.join(dir, 'prior.json'), JSON.stringify(priorWindow));
      writeFileSync(path.join(dir, 'refreshed.json'), JSON.stringify(codeWindow));
      const run = (ms, out) => {
        const caps = path.join(dir, `captures-${out}`);
        mkdirSync(path.join(caps, 'n1', '1'), { recursive: true });
        writeFileSync(path.join(caps, 'n1', '1', 'shard-1.json'), JSON.stringify(capture([fileRow('spec', 'src/integration/graph.test.ts', ms)])));
        const argv = ['--diff', '--prior', path.join(dir, 'prior.json'), '--refreshed', path.join(dir, 'refreshed.json'), '--captures', caps, '--out', path.join(dir, out)];
        const quiet = console.error;
        console.error = () => {};
        try {
          return diffMain(argv, { packageDir: (name) => (name === 'spec' ? pkgDir : null) });
        } finally {
          console.error = quiet;
        }
      };
      const heldCode = run(18_100, 'held.md');
      const held = readFileSync(path.join(dir, 'held.md'), 'utf8');
      if (heldCode !== 0 || held.includes('| `src/integration/graph.test.ts`') || !held.includes('`src/integration/graph.test.ts` (`spec`) 18.10 s of its 30 s, compiles the package type graph once')) {
        throw new Error(`cli: a type-graph file under its declared budget exited ${heldCode} and wrote:\n${held}`);
      }
      const overCode = run(31_000, 'over.md');
      const over = readFileSync(path.join(dir, 'over.md'), 'utf8');
      if (overCode !== 0 || !over.includes('| `src/integration/graph.test.ts` | `spec` | `n1` | 31.00 (declared 30) | 1 / 1 |')) {
        throw new Error(`cli: a type-graph file over its declared budget exited ${overCode} and wrote:\n${over}`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // -- Per-task weights, recorded and not read (ruling record 7528888514) ----
  //
  // `taskSeconds` must obey the package weight's rules exactly: a two-task
  // package recorded apart, slices summed WITHIN a run and only then medianed,
  // a cache HIT or failed leg contributing nothing, `--merge-into` carrying a
  // prior row only on the cache-HIT witness -- and its arrival must leave every
  // existing field byte-for-byte as it was (the golden row).
  battery('per-task durations (ruling 7528888514)');
  const taskRun = (run, tasks) => ({ ...samplesFromSummary(summary(tasks), `${run}`), run });
  const slicedRepoTask = (pkg, start, end, index, count) => ({
    ...testRepoTask(pkg, start, end),
    cliArguments: [`--shard=${index}/${count}`],
  });
  const taskSet = (runs, extra = {}) =>
    buildDataset({
      perSummary: runs,
      fileCounts: new Map([['spec', 100], ['ctl', 5], ['cli', 300], ['a', 6], ['cached', 250], ['olds', 20], ['vanished', 30]]),
      provenance: {},
      ...extra,
    });

  // 1. A two-task package is recorded APART, beside an untouched single-task
  //    control; the package weight stays the sum.
  check(() => {
    const r = samplesFromSummary(
      summary([testTask('spec', 0, 400_000), testRepoTask('spec', 0, 53_900), testTask('ctl', 0, 12_000)]),
      'f'
    );
    const spec = r.taskSamples.get('spec');
    if (!spec || spec.get('test') !== 400 || spec.get('test:repo') !== 53.9 || r.samples.get('spec') !== 453.9) {
      throw new Error(`per-task: the two legs were not kept apart (${JSON.stringify([...(spec ?? new Map())])})`);
    }
  });
  const twoTaskSet = taskSet([taskRun('r1', [testTask('spec', 0, 400_000), testRepoTask('spec', 0, 53_900), testTask('ctl', 0, 12_000)])]);
  check(() => {
    const row = twoTaskSet.taskSeconds?.spec;
    if (JSON.stringify(row) !== JSON.stringify({ test: 400, 'test:repo': 53.9 })) {
      throw new Error(`per-task: a two-task package's row reads ${JSON.stringify(row)}, expected { test: 400, test:repo: 53.9 }`);
    }
  });
  check(() => {
    if (JSON.stringify(twoTaskSet.taskSeconds?.ctl) !== JSON.stringify({ test: 12 }) || twoTaskSet.packages.spec !== 453.9) {
      throw new Error(`per-task: the single-task control or the summed weight moved (${JSON.stringify(twoTaskSet.taskSeconds?.ctl)}, ${twoTaskSet.packages.spec})`);
    }
  });

  // 2. Slices summed PER RUN, then medianed across runs -- per task. Three runs
  //    of a 2-slice package whose per-run task sums are 400/40, 600/60 and
  //    1000/100: the median row is 600/60. Pooling the slice windows would
  //    answer 300/30, last-wins 1000/100. A task that ran in only one slice of
  //    a run is that run's whole reading for it.
  const slicedTaskSet = taskSet([
    taskRun('r1', [slicedTask('cli', 0, 200_000, 1, 2), slicedRepoTask('cli', 0, 40_000, 1, 2)]),
    taskRun('r1', [slicedTask('cli', 0, 200_000, 2, 2)]),
    taskRun('r2', [slicedTask('cli', 0, 300_000, 1, 2), slicedRepoTask('cli', 0, 30_000, 1, 2)]),
    taskRun('r2', [slicedTask('cli', 0, 300_000, 2, 2), slicedRepoTask('cli', 0, 30_000, 2, 2)]),
    taskRun('r3', [slicedTask('cli', 0, 500_000, 1, 2), slicedRepoTask('cli', 0, 50_000, 1, 2)]),
    taskRun('r3', [slicedTask('cli', 0, 500_000, 2, 2), slicedRepoTask('cli', 0, 50_000, 2, 2)]),
  ]);
  check(() => {
    const row = slicedTaskSet.taskSeconds?.cli;
    if (JSON.stringify(row) !== JSON.stringify({ test: 600, 'test:repo': 60 })) {
      throw new Error(`per-task: a sliced package's row reads ${JSON.stringify(row)}, expected the per-run-sum median { test: 600, test:repo: 60 }`);
    }
  });
  check(() => {
    if (slicedTaskSet.packages.cli !== 660) throw new Error(`per-task: the sliced weight moved (${slicedTaskSet.packages.cli}, expected 660)`);
  });
  // An incomplete slice set adds no per-task reading either.
  check(() => {
    const s = taskSet([
      taskRun('r1', [slicedTask('cli', 0, 200_000, 1, 2), slicedRepoTask('cli', 0, 40_000, 1, 2), testTask('a', 0, 10_000)]),
    ]);
    if (Object.hasOwn(s.taskSeconds, 'cli') || JSON.stringify(s.taskSeconds.a) !== JSON.stringify({ test: 10 })) {
      throw new Error(`per-task: an incomplete slice set wrote a row (${JSON.stringify(s.taskSeconds)})`);
    }
  });

  // 3. A cache HIT (or a failed leg) in a run contributes NO per-task reading
  //    for that run -- not even for the sibling leg that executed. The r2/r3
  //    `test` windows (9999 s) would move the median if they leaked in.
  const hitTaskSet = taskSet([
    taskRun('r1', [testTask('spec', 0, 400_000), testRepoTask('spec', 0, 40_000)]),
    taskRun('r2', [testTask('spec', 0, 9_999_000), testRepoTask('spec', 0, 40_000, 'HIT')]),
    taskRun('r3', [testTask('spec', 0, 9_999_000), testRepoTask('spec', 0, 40_000, 'MISS', 1)]),
  ]);
  check(() => {
    const row = hitTaskSet.taskSeconds?.spec;
    if (JSON.stringify(row) !== JSON.stringify({ test: 400, 'test:repo': 40 })) {
      throw new Error(`per-task: a run with a cached or failed leg leaked into the row (${JSON.stringify(row)})`);
    }
  });
  check(() => {
    if (hitTaskSet.packages.spec !== 440) throw new Error(`per-task: the weight beside it moved (${hitTaskSet.packages.spec})`);
  });

  // 4. --merge-into: a carried package carries its prior row unchanged on the
  //    cache-HIT witness; a measured one takes the new reading; an unwitnessed
  //    one carries nothing; a carried package whose prior dataset had no row
  //    gets none (never { test: weight }); a malformed prior row is skipped
  //    like a non-numeric prior weight; a non-map prior field is refused.
  const hit = (pkg) => ({ taskId: `${pkg}#test`, task: 'test', package: pkg, cache: { status: 'HIT' }, execution: { startTime: 0, endTime: 90, exitCode: 0 } });
  const carryRuns = () => [taskRun('m', [testTask('a', 0, 12_000), hit('cached'), hit('olds'), hit('bad')])];
  const carryWeights = { a: 10, cached: 500, olds: 300, vanished: 700, bad: 50 };
  const carryRows = { a: { test: 1 }, cached: { test: 450, 'test:repo': 50 }, vanished: { test: 700 }, bad: { test: 'x' } };
  const carriedTaskSet = taskSet(carryRuns(), { carryFrom: carryWeights, carryTaskSeconds: carryRows });
  check(() => {
    if (JSON.stringify(carriedTaskSet.taskSeconds.cached) !== JSON.stringify({ test: 450, 'test:repo': 50 })) {
      throw new Error(`per-task merge: a cache-witnessed package did not carry its prior row (${JSON.stringify(carriedTaskSet.taskSeconds.cached)})`);
    }
  });
  check(() => {
    if (JSON.stringify(carriedTaskSet.taskSeconds.a) !== JSON.stringify({ test: 12 })) {
      throw new Error(`per-task merge: a measured package kept its prior row (${JSON.stringify(carriedTaskSet.taskSeconds.a)})`);
    }
  });
  check(() => {
    for (const name of ['vanished', 'olds', 'bad']) {
      if (Object.hasOwn(carriedTaskSet.taskSeconds, name)) {
        throw new Error(`per-task merge: ${name} got a row it has no witnessed prior row for (${JSON.stringify(carriedTaskSet.taskSeconds[name])})`);
      }
    }
    if (!carriedTaskSet.carriedOver.includes('olds') || carriedTaskSet.packages.olds !== 300) {
      throw new Error('per-task merge: the control -- olds carries its WEIGHT -- did not hold');
    }
  });
  check(() => {
    const noPrior = taskSet(carryRuns(), { carryFrom: carryWeights });
    if (Object.hasOwn(noPrior.taskSeconds, 'cached') || noPrior.packages.cached !== 500) {
      throw new Error(`per-task merge: a prior dataset without the field still produced a carried row (${JSON.stringify(noPrior.taskSeconds)})`);
    }
  });
  check(() => {
    if (!threw(() => taskSet(carryRuns(), { carryFrom: carryWeights, carryTaskSeconds: [] }))) {
      throw new Error('per-task merge: a prior `taskSeconds` that is not a map was accepted');
    }
  });

  // 5. THE GOLDEN ROW: every existing field of a mixed set (two-task, sliced,
  //    cached, carried, failed, provisional) is byte-for-byte what the
  //    generator wrote before `taskSeconds` existed -- this literal was read
  //    from the base commit's own buildDataset on the same input, `note`
  //    aside (a constant). The new field is LAST and documents itself in
  //    `provenance`.
  const goldenTask = (pkg, task, ms, { status = 'MISS', exitCode = 0, shard = null } = {}) => ({
    taskId: `${pkg}#${task}`,
    task,
    package: pkg,
    cache: { status },
    execution: { startTime: 0, endTime: ms, exitCode },
    ...(shard ? { cliArguments: [`--shard=${shard}`] } : {}),
  });
  const goldenSet = buildDataset({
    perSummary: [
      taskRun('r1', [goldenTask('spec', 'test', 400_000), goldenTask('spec', 'test:repo', 53_900), goldenTask('a', 'test', 10_000), goldenTask('cli', 'test', 200_000, { shard: '1/2' }), goldenTask('cached', 'test', 90, { status: 'HIT' })]),
      taskRun('r1', [goldenTask('cli', 'test', 210_000, { shard: '2/2' }), goldenTask('cli', 'test:repo', 20_000, { shard: '2/2' })]),
      taskRun('r2', [goldenTask('spec', 'test', 450_000), goldenTask('spec', 'test:repo', 61_000), goldenTask('a', 'test', 30_000), goldenTask('cli', 'test', 300_000, { shard: '1/2' }), goldenTask('cli', 'test:repo', 30_000, { shard: '1/2' })]),
      taskRun('r2', [goldenTask('cli', 'test', 310_000, { shard: '2/2' })]),
      taskRun('r3', [goldenTask('spec', 'test', 500_000), goldenTask('spec', 'test:repo', 40_000, { status: 'HIT' }), goldenTask('a', 'test', 20_000), goldenTask('b', 'test', 5_000, { exitCode: 1 })]),
    ],
    fileCounts: new Map([['spec', 100], ['a', 10], ['cli', 300], ['cached', 50], ['old', 20]]),
    provenance: { measuredAt: 'golden' },
    carryFrom: { a: 9, cached: 250, old: 40 },
    carryProvisional: ['old'],
    carryCeilings: { cached: 400 },
  });
  const GOLDEN_EXISTING_FIELDS =
    '{"provenance":{"measuredAt":"golden","minimumRuns":3,"ceilingHeadroom":1.25},"secondsPerTestFileFallback":3.412,' +
    '"packages":{"a":20,"cached":250,"cli":535,"spec":482.45},"skippedAsCached":["cached","spec"],"skippedIncompleteSlices":[],' +
    '"carriedOver":["cached"],"provisional":["cli","spec"],"ceilings":{"a":37.5,"cached":400},' +
    '"uncapped":{"cli":"provisional","spec":"provisional"},"density":{"runs":[{"run":"r1","executed":3},' +
    '{"run":"r2","executed":3},{"run":"r3","executed":1}],"shares":{"a":0.0254,"cli":0.5115,"spec":0.4702}}}';
  check(() => {
    const existing = structuredClone(goldenSet);
    delete existing.note;
    delete existing.taskSeconds;
    delete existing.provenance.taskSeconds;
    if (JSON.stringify(existing) !== GOLDEN_EXISTING_FIELDS) {
      throw new Error(`per-task golden: an existing field changed:\n  got      ${JSON.stringify(existing)}\n  expected ${GOLDEN_EXISTING_FIELDS}`);
    }
  });
  check(() => {
    const row = JSON.stringify(goldenSet.taskSeconds);
    const expected = JSON.stringify({ a: { test: 20 }, cli: { test: 510, 'test:repo': 25 }, spec: { test: 425, 'test:repo': 57.45 } });
    if (row !== expected) throw new Error(`per-task golden: taskSeconds reads ${row}, expected ${expected}`);
  });
  check(() => {
    if (Object.keys(goldenSet).at(-1) !== 'taskSeconds' || goldenSet.provenance.taskSeconds !== TASK_SECONDS_PROVENANCE) {
      throw new Error(`per-task golden: the field is not last, or provenance does not describe it (${Object.keys(goldenSet).join(', ')})`);
    }
  });
  check(() => {
    // The provenance names the field's one reader (#36646, A1+ PR 2), so a
    // dataset never says it is unread while the partitioner reads it.
    if (!/Read by the partitioner's serialFloorOf\(\)/.test(TASK_SECONDS_PROVENANCE) || /nothing reads it/.test(TASK_SECONDS_PROVENANCE)) {
      throw new Error('per-task provenance: the text does not name its reader, serialFloorOf() (ruling records 7511834794, 7528888514)');
    }
  });

  // -- `--check-budgets` over a tree (#46483) -------------------------------
  battery('every tracked declaration (#46483)');
  {
    const good = fileWith(declare(30));
    const tree = {
      'a/good.test.ts': good,
      'a/none.test.ts': fileWith('// nothing declared'),
      'a/class.test.ts': fileWith(declare(30, 'one boot for the whole file')),
      'b/grid.spec.tsx': fileWith(declare(45)),
      'b/notes.md': declare(45),
      'b/helper.ts': fileWith(declare(45)),
    };
    const readTree = (names) => testBudgetHeaders(names, (f) => tree[f]);
    check(() => {
      // Every refusal is named, not the first alone, and only test files are asked.
      const r = readTree(Object.keys(tree));
      if (r.files !== 4 || r.declared !== 1 || r.problems.length !== 2) throw new Error(`check-budgets: the tree read ${JSON.stringify(r)}`);
      if (!r.problems[0].startsWith('a/class.test.ts:3: the class "one boot for the whole file"') || !r.problems[1].startsWith('b/grid.spec.tsx:3: ')) {
        throw new Error(`check-budgets: the refusals read ${JSON.stringify(r.problems)}`);
      }
    });
    // The mode end to end, over a real index: `write` is on disk, `track` in it.
    const inRepo = (write, track, fn) => {
      const root = mkdtempSync(path.join(tmpdir(), 'check-budgets-'));
      const git = (...args) => {
        const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`check-budgets fixture: git ${args.join(' ')} failed: ${r.stderr}`);
      };
      try {
        for (const f of write) {
          mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
          writeFileSync(path.join(root, f), tree[f]);
        }
        git('init', '-q');
        if (track.length > 0) git('add', '-f', ...track);
        return fn(root);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    };
    const run = (root) => {
      const lines = [];
      const say = (l) => lines.push(l);
      return { code: checkBudgetsMain({ root, log: say, error: say }), text: lines.join('\n') };
    };
    check(() => {
      const r = inRepo(Object.keys(tree), Object.keys(tree), run);
      if (r.code !== 1 || !r.text.includes('a/class.test.ts:3: ') || !r.text.includes('b/grid.spec.tsx:3: ')) {
        throw new Error(`check-budgets: two bad headers exited ${r.code}: ${r.text}`);
      }
    });
    check(() => {
      // The control: the same tree with the two bad files out of the index is green.
      const r = inRepo(Object.keys(tree), ['a/good.test.ts', 'a/none.test.ts', 'b/notes.md', 'b/helper.ts'], run);
      if (r.code !== 0 || !r.text.includes('1 declaration(s) in 2 tracked test files')) throw new Error(`check-budgets: a clean index exited ${r.code}: ${r.text}`);
    });
    check(() => {
      // No declaration anywhere, and no test file at all, are refusals.
      for (const track of [['a/none.test.ts'], ['b/notes.md']]) {
        const msg = inRepo(track, track, (root) => refusalOf(() => run(root)));
        if (!msg?.includes('nothing was checked')) throw new Error(`check-budgets: an index of ${track} read as ${msg}`);
      }
    });
    check(() => {
      // A tracked test file that is not on disk is a refusal, never a skip.
      const msg = inRepo(['a/good.test.ts', 'a/none.test.ts'], ['a/good.test.ts', 'a/none.test.ts'], (root) => {
        rmSync(path.join(root, 'a/none.test.ts'));
        return refusalOf(() => run(root));
      });
      if (!msg?.includes('ENOENT')) throw new Error(`check-budgets: a missing tracked file read as ${msg}`);
    });
    check(() => {
      // A directory git cannot list is a refusal.
      const msg = refusalOf(() => run(path.join(tmpdir(), 'check-budgets-no-such-directory')));
      if (!msg?.includes('git ls-files failed')) throw new Error(`check-budgets: an unlistable root read as ${msg}`);
    });
  }

  // -- The floor: every declared battery RAN, and ran its cases (#13489) ----
  //
  // Evaluated after every battery has had its chance and BEFORE the verdict, so
  // the success line below can only be printed by a run in which the set of
  // batteries that registered cases EQUALS the set declared. A set difference
  // names WHICH battery stopped; a count says only that something did.
  //
  // It THROWS rather than collecting into a `failures` array because that is
  // how every other assertion in this file reports: the dispatch below turns an
  // unfinished self-test into a non-zero exit, and a floor breach is exactly
  // that -- a self-test that did not run what it claims to run.
  const floorFailures = [];
  const declaredBatteries = Object.keys(SELF_TEST_BATTERIES);
  if (declaredBatteries.length < SELF_TEST_BATTERY_FLOOR) {
    floorFailures.push(
      `SELF_TEST_BATTERIES declares ${declaredBatteries.length} batteries, below the pinned ` +
        `${SELF_TEST_BATTERY_FLOOR} -- a battery deleted from the roster takes its own floor with it.`
    );
  }
  for (const [name, count] of batterySeen) {
    if (declaredBatteries.includes(name)) continue;
    floorFailures.push(
      `self-test battery "${name}" registered ${count} case(s) but is not declared in ` +
        'SELF_TEST_BATTERIES -- a case attributed to no declared battery is one nothing floors.'
    );
  }
  for (const name of declaredBatteries) {
    const count = batterySeen.get(name) ?? 0;
    if (count >= SELF_TEST_BATTERIES[name]) continue;
    floorFailures.push(
      count === 0
        ? `self-test battery "${name}" DID NOT RUN -- 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned. ` +
          'The verdict below would have claimed those cases hold.'
        : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of ` +
          `${SELF_TEST_BATTERIES[name]} -- cases that used to run no longer do.`
    );
  }
  if (floorFailures.length > 0) {
    throw new Error(
      `measure-test-shard-timings self-test floor (${floorFailures.length} breach(es)):\n` +
        floorFailures.map((f) => `  - ${f}`).join('\n') +
        '\n  A battery at or below its floor means cases STOPPED RUNNING -- the battery is the bug, ' +
        'not the number. Find what stopped registering (an early return, a deleted block, a guard ' +
        'that now skips) and restore it.'
    );
  }

  console.log('measure-test-shard-timings: self-test OK');

  return SELF_TEST_VERDICT;
}

// Resolve a package name to its directory, so the fallback rate can be derived
// from a run summary alone -- no `turbo ls` document alongside, and no
// dependency on the cwd the script is called from.
//
// The scan RECURSES rather than reading one level under each root, because the
// workspace is two deep in most of it: pnpm-workspace.yaml lists `packages/*`
// alongside `packages/drivers/*`, `packages/services/*`, `packages/plugins/*`
// and six more. A one-level scan finds 28 of the ~75 packages and silently
// resolves the rest to null -- which here means "no test-file count", which
// means those packages drop out of the median the fallback rate is derived
// from. Wrong rate, no error, and it would skew toward whichever half of the
// workspace happens to sit at depth 1.
const SCAN_SKIP = new Set(['node_modules', 'dist', 'coverage', '.turbo', '.next', 'templates']);
let workspaceDirs = null;
function indexWorkspace(dir, into, depth = 0) {
  if (depth > 3) return;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const pkgJson = path.join(dir, 'package.json');
  if (depth > 0 && existsSync(pkgJson)) {
    try {
      const parsed = JSON.parse(readFileSync(pkgJson, 'utf8'));
      if (typeof parsed.name === 'string' && !into.has(parsed.name)) into.set(parsed.name, dir);
    } catch {
      // a package.json we cannot parse simply contributes no directory
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory() && !SCAN_SKIP.has(entry.name) && !entry.name.startsWith('.')) {
      indexWorkspace(path.join(dir, entry.name), into, depth + 1);
    }
  }
}
function packageDirForName(name) {
  if (workspaceDirs === null) {
    workspaceDirs = new Map();
    for (const root of ['packages', 'apps', 'examples']) {
      indexWorkspace(path.join(REPO_ROOT, root), workspaceDirs);
    }
  }
  return workspaceDirs.get(name) ?? null;
}

// `--diff` (#22949 ruling E): the refresh PR's regression section, from the
// previous dataset, the refreshed one and the window's per-shard captures.
// Exit 0 on every READING -- a finding is a card, never a red -- and non-zero
// only on a refusal (an argument it does not know, a generated field that is
// malformed, or a test file's malformed budget declaration), which the workflow
// quotes into the PR body instead of the section. `packageDir` resolves a
// package name to its directory, so the self-test can point it at a temp dir.
function diffMain(argv, { packageDir = packageDirForName } = {}) {
  let prior = null;
  let refreshed = null;
  let captures = null;
  let out = null;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--diff') continue;
    const value = () => {
      const v = argv[++i];
      if (typeof v !== 'string' || v.length === 0 || v.startsWith('--')) throw new Error(`--diff: ${flag} needs a path`);
      return path.resolve(v);
    };
    if (flag === '--prior') prior = value();
    else if (flag === '--refreshed') refreshed = value();
    else if (flag === '--captures') captures = value();
    else if (flag === '--out') out = value();
    else throw new Error(`--diff: unrecognized argument: ${flag}`);
  }
  if (prior === null || refreshed === null) {
    console.error(
      'usage: measure-test-shard-timings.mjs --diff --prior <dataset> --refreshed <dataset> ' +
        '[--captures <dir of run-id/ capture dirs>] [--out <markdown>]'
    );
    return 1;
  }
  const priorDataset = JSON.parse(readFileSync(prior, 'utf8'));
  const refreshedDataset = JSON.parse(readFileSync(refreshed, 'utf8'));
  const diff = diffRefresh({ prior: priorDataset, refreshed: refreshedDataset });
  let files = null;
  let filesNotMeasured = null;
  let captureProblems = [];
  if (captures === null) {
    filesNotMeasured = 'No capture directory was given (`--captures`), so no per-file capture was read.';
  } else {
    const read = readWindowCaptures(captures);
    captureProblems = read.problems;
    if (!read.present) {
      filesNotMeasured = `No per-file capture was downloaded: ${read.problems[0]}.`;
      captureProblems = [];
    } else {
      // The window is the runs the dataset names; a dataset fed without `--run`
      // names none, and then every run directory present is the window.
      const declared = refreshedDataset.provenance?.runs;
      const runs = Array.isArray(declared) && declared.length > 0 ? declared.map(String) : [...read.byRun.keys()];
      const read2 = windowFiles({
        byRun: read.byRun,
        runs,
        dataset: refreshedDataset,
        declaredBudget: (pkg, file) => declaredBudgetInTree(pkg, file, packageDir),
      });
      if (read2.runsRead === 0) {
        filesNotMeasured = `No per-file capture arrived for any of the window's ${runs.length} run(s).`;
      } else {
        files = read2;
      }
    }
  }
  const markdown = renderRefreshDiff({ diff, files, filesNotMeasured, captureProblems });
  if (out === null) process.stdout.write(markdown);
  else writeFileSync(out, markdown);
  console.error(
    `measure-test-shard-timings --diff: ${diff.rises.length} rise(s) of ${diff.factor}x or more, ` +
      `${diff.findings.length} finding(s)${diff.baseline === null ? '' : ' (BASELINE: none judged)'}; ` +
      `${diff.downs.length} down; ` +
      (files === null
        ? 'files over budget NOT MEASURED'
        : `${files.over.length} file(s) over budget (${files.budgetSeconds} s, or the ${files.declared.length} declared)`) +
      (out === null ? '' : ` -> ${path.relative(REPO_ROOT, out)}`)
  );
  // The whole of every list the body caps, so "in full in this run's job log"
  // is true. Findings are never capped and need no second copy.
  const restRises = diff.rises.filter((r) => r.verdict !== RISE_VERDICTS.finding);
  if (restRises.length > NON_FINDING_RISE_ROWS) {
    console.error('measure-test-shard-timings --diff: every rise that is not a finding:');
    for (const r of restRises) {
      console.error(`  ${r.name}  ${r.before.toFixed(2)}s -> ${r.after.toFixed(2)}s  ${r.ratio.toFixed(2)}x  ${r.verdict}`);
    }
  }
  if (files !== null && files.over.length > FILE_ROWS) {
    console.error('measure-test-shard-timings --diff: every test file over budget:');
    for (const e of files.over) {
      console.error(
        `  ${e.pkg}  ${e.file}${e.project ? ` (${e.project})` : ''}  ${(e.slowest.ms / 1000).toFixed(2)}s` +
          `${e.declared ? ` (declared ${e.declared.seconds}s)` : ''}  run ${e.slowest.run}`
      );
    }
  }
  return 0;
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    if (selfTest() !== SELF_TEST_VERDICT) {
      console.error(
        '\n✗ measure-test-shard-timings self-test: selfTest() returned without reaching its verdict,\n'
          + 'so no success line was printed. Exiting 0 here would report a self-test\n'
          + 'that never finished as a self-test that passed.\n',
      );
      process.exit(1);
    }
    return;
  }
  if (argv.includes('--diff')) {
    process.exitCode = diffMain(argv);
    return;
  }
  if (argv.includes('--check-budgets')) {
    if (argv.length > 1) throw new Error(`--check-budgets takes no other argument: ${argv.join(' ')}`);
    process.exitCode = checkBudgetsMain();
    return;
  }
  let out = DEFAULT_OUT;
  let mergeInto = null;
  // Where the per-package run-to-run spread is written, as Markdown for the
  // refresh PR's body (#22014). Optional, and never into the dataset itself --
  // see renderSpread() for why.
  let spreadOut = null;
  // Each input carries the run it belongs to (#16473). `--run <id>` opens a
  // group and every summary AFTER it belongs to that run, so one CI run's six
  // artifacts are named together the way they are fetched together. Summaries
  // before any `--run` share one implicit group, which is the ordinary
  // single-run refresh; feeding two runs that way is not silently averaged or
  // last-won, it is refused by buildDataset with `--run` named as the remedy.
  const inputs = [];
  let currentRun = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') out = path.resolve(argv[++i]);
    else if (argv[i] === '--merge-into') {
      const value = argv[++i];
      if (typeof value !== 'string' || value.length === 0 || value.startsWith('--')) {
        throw new Error('--merge-into needs the path of the dataset to carry unchanged weights from');
      }
      mergeInto = path.resolve(value);
    } else if (argv[i] === '--spread-out') {
      const value = argv[++i];
      if (typeof value !== 'string' || value.length === 0 || value.startsWith('--')) {
        throw new Error('--spread-out needs the path to write the per-package run-to-run spread table to');
      }
      spreadOut = path.resolve(value);
    } else if (argv[i] === '--run') {
      const value = argv[++i];
      if (typeof value !== 'string' || value.length === 0 || value.startsWith('--')) {
        throw new Error('--run needs a run identifier (the id of the CI run whose summaries follow it)');
      }
      currentRun = value;
    } else if (argv[i].startsWith('--')) throw new Error(`unrecognized argument: ${argv[i]}`);
    else inputs.push({ file: argv[i], run: currentRun });
  }
  if (inputs.length === 0) {
    console.error(
      'usage: measure-test-shard-timings.mjs [--run <id>] <run-summary.json>... ' +
        '[--merge-into <dataset>] [--out <path>] [--spread-out <path>]'
    );
    process.exit(1);
  }

  const perSummary = [];
  for (const { file, run } of inputs) {
    perSummary.push({ ...samplesFromSummary(JSON.parse(readFileSync(file, 'utf8')), file), run });
  }

  // The prior dataset, when a merge was asked for. Read before the file counts,
  // because a carried package needs a count too -- it votes on the fallback rate
  // exactly like a freshly measured one, which is what keeps that rate derived
  // from the numbers actually in the file rather than from a subset of them.
  let carryFrom = null;
  let carryProvisional = null;
  let carryCeilings = null;
  let carryTaskSeconds = null;
  if (mergeInto !== null) {
    const prior = JSON.parse(readFileSync(mergeInto, 'utf8'));
    if (!prior || typeof prior.packages !== 'object' || prior.packages === null) {
      throw new Error(
        `--merge-into ${path.relative(REPO_ROOT, mergeInto)}: expected a dataset with a {packages:{...}} ` +
          'map to carry unchanged weights from. Refusing to merge into a shape this did not write.'
      );
    }
    carryFrom = prior.packages;
    // A carried weight keeps the depth it was measured at (#22014). A prior
    // dataset with no `provisional` key never recorded one, which buildDataset
    // reads as "not shown to meet the minimum" -- null, deliberately not [].
    carryProvisional = Object.hasOwn(prior, 'provisional') ? prior.provisional : null;
    // The ceilings it set are HELD (#16468): a refresh never raises or lowers
    // one. A prior dataset with no `ceilings` key predates them -- nothing to
    // hold, so this refresh sets the first table.
    carryCeilings = Object.hasOwn(prior, 'ceilings') ? prior.ceilings : null;
    // A carried package carries its per-task row on the same witness (ruling
    // record 7528888514). A prior dataset with no `taskSeconds` key predates
    // the field: its carried packages get no row, never an inferred one.
    carryTaskSeconds = Object.hasOwn(prior, 'taskSeconds') ? prior.taskSeconds : null;
  }

  const fileCounts = new Map();
  const needCount = new Set();
  for (const { samples } of perSummary) for (const name of samples.keys()) needCount.add(name);
  if (carryFrom) for (const name of Object.keys(carryFrom)) needCount.add(name);
  for (const name of needCount) {
    const dir = packageDirForName(name);
    fileCounts.set(name, dir ? countTestFiles(dir) : 0);
  }

  const declaredRuns = [...new Set(inputs.map((i) => i.run).filter((r) => r !== null))];
  const dataset = buildDataset({
    perSummary,
    fileCounts,
    carryFrom,
    carryProvisional,
    carryCeilings,
    carryTaskSeconds,
    provenance: {
      measuredAt: new Date().toISOString().slice(0, 10),
      summaries: inputs.map((i) => path.basename(i.file)),
      ...(declaredRuns.length > 0 ? { runs: declaredRuns } : {}),
      // Stated as the two composed rules it actually is (#16473). "median across
      // summaries" was true only of unsliced packages: a file-sharded package's
      // summaries are PARTS of one measurement, not repeats of it, so they are
      // summed within their run first and only the per-run sums are medianed.
      mergeRule:
        'median across runs; a file-sharded package is summed from its slices WITHIN one run ' +
        'first, and a run that cannot assemble every slice contributes no sample for it; a package ' +
        'not measured in this pass keeps its previous weight ONLY when a turbo cache HIT witnesses ' +
        'that its inputs are unchanged, and every such package is named in `carriedOver`',
      // `measuredAt` is the date of THIS pass, and it dates the measured
      // weights. The carried ones were measured earlier and re-confirmed
      // unchanged by a cache HIT today; `carriedOver` names them, which is why a
      // single date is enough and per-package dates are not needed. See the note
      // on `carriedOver` in buildDataset for why the reader forces that choice.
      refresh:
        'node scripts/measure-test-shard-timings.mjs [--run <id>] <run-summary.json>... ' +
        '--merge-into scripts/test-shard-timings.json --out scripts/test-shard-timings.json ' +
        '(summaries: the `test-core-run-summary-<n>-of-<width>` artifacts of any green run, or a local ' +
        '`pnpm exec turbo run test --concurrency=4 --summarize`. ⚠ ONE RUN COVERS ONLY 2-52 of ~71 ' +
        'packages depending on cache warmth, so feed SEVERAL runs -- a `--run <id>` before each ' +
        'run\'s summaries is REQUIRED, so a sliced package is assembled per run and then medianed ' +
        'like every other package -- and `--merge-into` to carry the cache-hit remainder. A package ' +
        'measured by fewer than `minimumRuns` executed runs is named in `provisional`, so feed runs until ' +
        'that list is empty. `.github/workflows/shard-timings-refresh.yml` does all of this weekly.)',
    },
  });
  writeFileSync(out, `${JSON.stringify(dataset, null, 2)}\n`);
  if (spreadOut !== null) {
    writeFileSync(spreadOut, renderSpread({ bySample: collectSamples(perSummary).bySample, dataset }));
  }
  const n = Object.keys(dataset.packages).length;
  const total = Object.values(dataset.packages).reduce((a, b) => a + b, 0);
  console.error(
    `measure-test-shard-timings: ${n} package(s), ${total.toFixed(1)}s total, ` +
      `fallback ${dataset.secondsPerTestFileFallback}s/test-file, ` +
      `${dataset.skippedAsCached.length} skipped as cached -> ${path.relative(REPO_ROOT, out)}`
  );
  // Loud, and on stderr beside the summary line: a file-sharded package that
  // lost a slice is now ESTIMATED rather than measured, and it is the heaviest
  // package in the workspace that this can happen to. Silence here would let a
  // refresh built on five of six artifacts read like a complete one.
  // Named, never inferred (#22014): a provisional weight balances fine and must
  // not be read as a baseline, and the reader who needs to know is the one
  // holding this output, not the one who opens the file next month.
  if (dataset.provisional.length > 0) {
    console.error(
      `measure-test-shard-timings: ${dataset.provisional.length} package weight(s) are PROVISIONAL -- ` +
        `measured by fewer than ${dataset.provenance.minimumRuns} executed runs (or carried from a ` +
        `dataset that never showed they were): ${dataset.provisional.join(', ')}. Feed more runs, or ` +
        'read them as balancing inputs only.'
    );
  }
  // The ceilings (#16468), on the same stderr: how many a package now has, which
  // packages have none and why, and -- the line a reviewer most needs -- any
  // HELD ceiling a run of this very window already went over: a reading, not a
  // red (#22949 ruling E: the ceiling reports on every event; the refresh diff
  // judges regressions), and not a number to absorb either.
  const uncappedNames = Object.entries(dataset.uncapped);
  const bySampleNow = collectSamples(perSummary).bySample;
  const over = Object.entries(dataset.ceilings)
    .filter(([name, ceiling]) => !dataset.provisional.includes(name) && Math.max(...(bySampleNow.get(name) ?? [0])) > ceiling)
    .map(([name, ceiling]) => `${name} (${Math.max(...bySampleNow.get(name)).toFixed(2)}s > ${ceiling}s)`);
  console.error(
    `measure-test-shard-timings: ${Object.keys(dataset.ceilings).length} suite-duration ceiling(s)` +
      `${carryCeilings === null ? ' -- the FIRST table: every one is its slowest executed run x ' + dataset.provenance.ceilingHeadroom : ', the prior ones held'}` +
      `; ${uncappedNames.length} uncapped${uncappedNames.length ? ` (${uncappedNames.map(([n, why]) => `${n}: ${why}`).join(', ')})` : ''}.`
  );
  if (over.length > 0) {
    console.error(
      `measure-test-shard-timings: ⚠ ${over.length} package(s) ran OVER their held ceiling in this window: ` +
        `${over.join(', ')}. A refresh never raises a ceiling; that takes a ruling.`
    );
  }
  if (dataset.skippedIncompleteSlices.length > 0) {
    console.error(
      `measure-test-shard-timings: ⚠ ${dataset.skippedIncompleteSlices.length} package(s) reported an ` +
        'INCOMPLETE set of file-level slices and were left unmeasured (they fall back to the ' +
        `test-file-count estimate): ${dataset.skippedIncompleteSlices.join('; ')}. Feed every shard's ` +
        'summary from ONE green run before trusting this dataset.'
    );
  }
}

// Exports bindings, so an import for those exports alone must run nothing (#10667).
if (isEntrypoint(import.meta.url)) {
  main();
}
