#!/usr/bin/env node
// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.
//
// partition-test-shards -- deterministic, load-balanced split of a `turbo ls`
// package list across the Test Core shard matrix (ci.yml).
//
// Test Core shards BY PACKAGE, not by vitest --shard passthrough, on purpose.
// The dogfood job's file-level sharding works because dogfood is ONE package
// with ~60 test files; applied across the whole workspace it breaks on every
// package with fewer test files than the shard count. Verified on vitest
// 4.1.10 with a 1-file package: `--shard=1/2` AND `--shard=2/2` both fail with
// "--shard <count> must be a smaller than count of test files" -- and adding
// `--passWithNoTests` converts that error into exit 0 with NO files run on
// EITHER shard. Three workspace packages have exactly one test file today, so
// the passthrough route is a silent-coverage-loss machine, not an option.
//
// Each package's weight is its MEASURED `turbo run test` duration, in seconds,
// read from scripts/test-shard-timings.json. Packages are placed heaviest-first
// into the lightest bin (LPT greedy), with all ties broken by name, so every
// shard computes the identical split from the same input without coordinating.
//
// ── WHY NOT TEST-FILE COUNT, WHICH THIS USED TO WEIGH (#10472) ─────────────
//
// The old weight was each package's test-file count, on the theory that fixed
// per-file cost dominates so file count tracks duration. Measured against real
// queue builds, that proxy holds to about +-20% on most packages and is off by
// ~2.8x on ONE of them:
//
//   @objectstack/cli                135 files   548.6s / 474.4s   ~3.5-4.1 s/file
//   @objectstack/spec               414 files   496.4s            ~1.20 s/file
//   @objectstack/service-automation  83 files   118.9s            ~1.43 s/file
//   @objectstack/driver-turso        39 files    53.5s            ~1.37 s/file
//   @objectstack/client              24 files    34.7s            ~1.45 s/file
//   @objectstack/example-showcase    21 files    21.6s            ~1.03 s/file
//
// LPT cannot correct an input that wrong, and the bins were never the defect:
// on a full package list the six file-count bins came out within a file or two
// of each other, and the SAME six shards ran 5.0/6.2/6.3/13.6/6.3/9.0 minutes
// in run 32428961038 -- a 2.7x spread, with one shard setting the whole
// workflow's 14.7-minute wall. An algorithm that balances perfectly is exactly
// as unbalanced as the quantity it is handed.
//
// So the quantity handed to it is now the duration itself. The dataset is
// GENERATED, never hand-written -- see scripts/measure-test-shard-timings.mjs
// for the two refresh paths and for why a cached (replayed) task is refused
// rather than recorded as a ~0s weight.
//
// ⛔ THE HARD LIMIT THAT SURVIVES THE RE-WEIGHTING, AND BOUNDS THE SHARD COUNT.
// Sharding is BY PACKAGE, so a shard can never finish faster than its single
// heaviest package. That floor does not move when the weights get better; what
// moves is that the split now RESPECTS it instead of blundering into it.
// Measured, so it is not a theoretical bound: in run 32352993803 Test Core
// shard 1 took 8m17.77s wall and @objectstack/spec's own suite accounted for
// 8m16.4s of it -- the shard IS that one package. Only splitting such a suite
// below package granularity moves that number (#10149, and #4859's "slowest
// shard <= ~7min" line is still under it for exactly this reason). Raising the
// shard count lowers the mean while that floor stays exactly where it is, so
// past a point MORE shards make the max/mean ratio WORSE, not better. And the
// ratio is what the acceptance bound is written in, so "add shards until it
// balances" is not merely ineffective here -- it moves the number the wrong
// way while looking like progress. #10472 asked for 6 -> 8
// to be considered and the measured answer was no, because spec's 1147s was
// then the floor. #25376 asked again once the CLI was sliced (#22075) and spec's
// 842s repo file was split (#25372), and the answer became yes -- see
// SHARD_COUNT below for both readings. The self-test pins that arithmetic, so
// the next person gets the answer from a failing assertion instead of from a
// CI run.
//
// Run-to-run variance is a SEPARATE and equally large effect, and it is not
// placement: this job's Turbo cache key is namespaced per shard
// (`...-turbo-<job>-<matrix.shard>-...`) and only main `push` runs write it, so
// each shard's cache ages independently. Measured legs of the same shard index
// ranged from 79/79 tasks cached (866ms, ">>> FULL TURBO") to 0/85 cached
// (10m08s). A single build's shard spread therefore says nothing about
// placement on its own -- compare legs at the same cache state or not at all.
//
// Usage:
//   node scripts/partition-test-shards.mjs <turbo-ls.json> --shard N/M \
//     [--exclude <pkg>]...
//   node scripts/partition-test-shards.mjs --check-drift <run-summary.json>... \
//     --event <github.event_name> [--label <text>]
//   node scripts/partition-test-shards.mjs --self-test
//
// `--check-drift` is the half that keeps the dataset honest AFTER it is
// written (#16173). Every Test Core shard already passes `--summarize`, so the
// run it just finished has written the measured truth to `.turbo/runs/`; this
// mode reads that back, compares it to what this script PREDICTED for the same
// packages, raises a `::warning::` past WARN_MEASURED_OVER_PREDICTED, and a
// second one -- DRIFT -- past MAX_MEASURED_OVER_PREDICTED. It is a READING and
// never a red, on every event, `schedule` included: "TIMING IS A READING"
// below carries the ruling and the diagnosis. Without it the dataset
// rots silently in one direction and the only instrument that notices is a
// shard killed by the job timeout -- which is a shard that produced NO reading
// while the rollup read green.
//
// The weight dataset is scripts/test-shard-timings.json, regenerated by
// scripts/measure-test-shard-timings.mjs. It is required, not optional: this
// script refuses to shard rather than fall back to the old file-count proxy.
//
// <turbo-ls.json> is the output of `turbo ls [--affected] --output=json`
// (shape: {packages:{count,items:[{name,path}]}}; `turbo ls` is marked
// experimental, so the payload is asserted loudly in readPackageItems() below
// rather than defaulted around). A document from another writer may also
// state its own slicing in a `sliceAcrossShards` key, and reserve whole
// packages a shard each in an `ownShard` key, neither of which `turbo ls`
// ever writes -- the nightly tiers' does; see readSliceAcrossShards() and
// readOwnShard() below.
// Prints the selected shard's package names, one per line -- possibly zero
// lines, which the caller must treat as "nothing to run", NOT as "no filter":
// a `turbo run test` with no --filter args runs the entire workspace.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

import { isEntrypoint } from './invoked-as.mjs';
import { liveShardTotal } from './ci-shard-matrix.mjs';
import { maskCommentsAndLiterals } from './js-comment-mask.mjs';
import { samplesFromSummary } from './measure-test-shard-timings.mjs';
import { packageListDocument } from './nightly-tiers.mjs';
import { workspacePackages } from './workspace-enumerator.mjs';
import {
  DEFAULT_SUITE_PEAK_GB,
  LEG_PEAK_CAP_GB,
  SUITE_PEAK_GB,
  WHOLE_LEG_CONCURRENCY,
  legPeakGb,
  overCapLegs,
  refineToMemory,
} from './partition-test-shards-memory.mjs';
import { SLICE_REPO_TASK_INDEX, judgeSliceRepoLeg, taskSecondsOfDataset } from './partition-test-shards-split-tasks.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIMINGS_PATH = path.join(REPO_ROOT, 'scripts', 'test-shard-timings.json');

// The Test Core shard count, READ from ci.yml's `test` matrix (its
// full-roster fallback; scripts/ci-shard-matrix.mjs), and the ONLY place
// it is reasoned about. The number lives in the workflow alone: a partitioner
// splitting into a different number of bins than the matrix declares is not a
// red step anywhere -- it is packages that no shard runs -- so this module
// asks the matrix instead of keeping a copy, and an unreadable matrix fails
// the import rather than falling back to a remembered count. ci.yml spells it
// twice more (`--shard N/M` and the attestation's `--total`); the self-test
// below reads those back. scripts/ci/select-shard-timings-run.mjs reads the
// same matrix for its matchers' default (#34710), and only that: the timings
// refresh judges each run at the width that run's own `Test Core (N/M)` jobs
// carry, so a resize leaves the runs from before it readable (#25376).
//
// WHY EIGHT (#25376, 6 -> 8). On the committed dataset (the 2026-10-23
// refresh), bins of predicted test windows, the CLI cut into its 3 slices:
//
//    6 shards -> max 2489s  mean 2488s  ratio 1.00x
//    8 shards -> max 1868s  mean 1866s  ratio 1.00x
//    9 shards -> max 1661s  mean 1659s  ratio 1.00x
//   10 shards -> max 1607s  mean 1493s  ratio 1.08x   <- spec's whole weight is the floor
//
// Eight keeps one count of headroom below the point where the floor binds. Bin
// sums are not wall, though: whole packages share a shard four at a time while
// a CLI slice runs as a serial leg of its own (ci.yml, "Run this shard's
// tests"), so a shard's step reads close to wholeSum / 2.9 + slice. Calibrated
// on merge_group run 40155484566 (59 packages executed, the CLI as 3 slices),
// where it lands within 6.1% of the measured step on the four slowest shards
// (the three carrying a slice and the heaviest whole-package one; it misreads
// the two light shards by up to 24%, which never set the wall), and replayed on
// that run's own list through planRun():
//
//    6 shards -> slowest shard ~1696s (measured 1794s, the shard with a slice)
//    8 shards -> slowest shard ~1436s, -15%
//
// The same model gives -14% on the dataset's full list and -10% on a 21-package
// merge_group run (40157571602), whose CLI slices at 8 carry almost nothing
// beside them. That last figure is the floor this count cannot move: a CLI
// slice (~960-1010s measured) is serial, so past eight the slowest shard is
// the slice and more shards only add runners.
//
// RE-DERIVED AT 10 (#34710, 8 -> 10), on the whole-package leg cap
// (WHOLE_LEG_CAP_SECONDS, pin 3d), not on balance. The 2026-11-16 refresh (PR
// #34314's dataset, measuredAt 2026-11-16) measured 14524s of whole
// packages, the CLI at 2245.53s and spec at 1769.27s, and at eight five shards
// carried ~2195s of whole packages against the 1868s cap. The cap's own rule
// is a wider matrix or a finer slice, never a denser shard, and the count it
// asks for is the whole seconds plus the CLI's 3 slices plus the reader slice's
// closure charge over the cap: (14524 + 2245.53 + 783) / 1868 = 9.4, so ten.
// Through planShards() at the CI split, that dataset's bins and whole legs:
//
//    8 shards -> max 2195s  mean 2194s  ratio 1.00x  whole legs max 2195s  5 past the cap
//    9 shards -> max 1954s  mean 1951s  ratio 1.00x  whole legs max 1954s  6 past the cap
//   10 shards -> max 1769s  mean 1755s  ratio 1.01x  whole legs max 1769s  <- spec alone
//   11 shards -> max 1769s  mean 1596s  ratio 1.11x  whole legs max 1769s
//
// The CLI stays at 3 slices: pin 3c judges the count on serial floors, which
// the shard count does not enter, so FILE_SHARDED_PACKAGES and
// PREVIOUS_FILE_SHARDED_PACKAGES are unchanged and the generator decodes the
// runs made at eight exactly as before. On the committed 2026-11-02 dataset
// ten reads max 1304s, mean 1242s, 1.05x, whole legs at most 1236s.
//
// Ten is again the count where a floor binds: spec's whole weight is the
// heaviest bin, and its whole leg stays 1769s at any width. So spec past
// 1868s is a finer slice's card (OS_TEST_SHARD support in spec and a
// FILE_SHARDED_PACKAGES entry), not an eleventh shard's. In the shard wall
// model (whole sum / WHOLE_LEG_WALL_DIVISOR + slice) the slowest tests step
// on that dataset goes ~1247s -> ~1095s, a CLI slice shard both times.
//
// TWELVE (#36646, 10 -> 12), together with the wall placement (placeByWall()):
// the count is set by the slice shards' WALL, not by balance or the cap. On
// full-plan merge_group runs at ten the slice shards were the slowest Test
// Core jobs, their whole leg running before their serial slice. Placed by
// wall, the whole packages leave the slice shards only while the slice-free
// shards fit them under WHOLE_LEG_CAP_SECONDS, and at ten they do not fit
// comfortably. On the 2026-11-23 dataset (whole packages 13711s):
//
//   10 shards, plain sums -> whole legs 89/1696/1698/1694/870/869/1696/1699/1699/1699s
//   10 shards, by wall    -> whole legs on the seven slice-free shards 1866-1868s (the
//                            density #25968 was reverted at; pin 3f refuses it)
//   12 shards, by wall    -> whole legs 53/0/0 on the slice shards, 1515-1520s on the
//                            nine others; bins max/mean 1.18x, within the 1.3x bound
//
// Replayed through planShards() on the 60 latest green merge_group runs
// (2026-11-28), with a whole-leg fit from their own logs, the slowest Test
// Core job of the 42 that started Test Core reads p50 19.2 -> 18.3 min
// modelled, and the reader slice's shard -- its closure is serial wall -- is
// then the heaviest. Bins are no longer equal sums: the slice shards carry
// their slice and nothing else, which is the point.
//
// FOURTEEN (#36646, 12 -> 14, ruling record 7511834794), moved in one PR with
// the CLI's fourth slice (FILE_SHARDED_PACKAGES) and set by pin 3f, not by
// balance or the cap. A fourth slice shard holds no whole packages, so the
// whole packages go onto one shard fewer, and at twelve pin 3f refuses that.
// On the 2026-12-05 dataset (PR #38701's, measuredAt 2026-11-30; whole
// packages 14722s besides the CLI's 2708.91s), through planShards() at the CI
// split:
//
//   12, CLI x3 -> whole legs 54/0/0 on the slice shards, 1627-1631s on the nine others
//   12, CLI x4 -> 54/0/0/0, then 1832-1835s on eight shards: pin 3f refuses all eight
//   13, CLI x4 -> 54/0/0/0, then 1627-1631s on nine: today's density, no headroom
//   14, CLI x4 -> 54/0/0/0, then 1464-1469s on ten: 306s under pin 3f's 1774.6s
//
// Thirteen is the smallest width pin 3f admits. Fourteen is the ruled one,
// because the next step under that ruling, runtime cut in 2, needs it: per
// analysis 7510314851, CLI x4 with runtime x2 puts whole legs at 1864-1868s at
// thirteen and 1680-1683s at fourteen. At fourteen bins read max/mean 1.16x
// (max 1514s, the reader slice's shard). The model (whole sum /
// WHOLE_LEG_WALL_DIVISOR + slice) puts the slowest tests step at ~966s, down
// from ~1192s at twelve with the CLI at 3. It is blind to runtime's own serial
// task, which it does not split off from runtime's whole leg.
//
// STILL FOURTEEN (#36646, A1+ PR 2): the CLI back at 3 and runtime cut in 2,
// on the 2026-12-14 dataset (PR #41225's; whole packages besides the two
// sliced ones 15249s), through planShards() at the CI split:
//
//   13, CLI x3 + runtime x2 -> whole legs 1863-1868s on eight shards: pin 3f refuses all eight
//   14, CLI x3 + runtime x2 -> 58/0/0/0/0 on the slice shards, 1685-1691s on nine: 83s under 1774.6s
//   14, CLI x4 + runtime x2 -> 1863-1868s on eight: refused, and pin 3c refuses the CLI's 4 anyway
//   15, CLI x4 + runtime x2 -> 1685-1691s on nine
//
// So the ruling's width holds with the CLI at the count pin 3c names, and the
// fifteenth shard the CLI's 4 would need is not added. Bins read max/mean
// 1.18x (max 1700s, the reader slice's shard). Each of runtime's two slices
// lands on a shard of its own, beside no whole package, like the CLI's.
export const SHARD_COUNT = liveShardTotal('test');

// The acceptance bound #10472 set: the slowest shard within ~1.3x the mean.
// It is a RATIO, not a wall-clock target, which is what makes it stable as the
// suite grows -- and what makes "just add more shards" the wrong reflex, since
// more shards shrink the denominator while the heaviest package holds the
// numerator up.
export const MAX_SHARD_OVER_MEAN = 1.3;

// The band pin 3c judges a configured slice count against, as a fraction of
// its limit, on both halves (ruling record 6634084947; see
// sliceCountProblems()). It is the observed noise width of the CLI's median: a
// refresh moves that median by a few percent with no change to the suite, and
// a pin that accepts exactly one count flips on that noise -- every flip reds
// the generated refresh PR until a hand-written lane PR changes this map. It
// bounds only which hand-written count the self-test accepts; no run's split,
// density cap or whole-leg cap reads it.
export const SLICE_COUNT_HYSTERESIS = 0.05;

// The factor a shard's MEASURED test total may exceed its PREDICTED total by
// before `--check-drift` names it DRIFT -- a `::warning::`, never a red (see
// "TIMING IS A READING" below). The durable half of #16173.
//
// Everything above balances a GENERATED dataset, and a generated file that
// nothing re-measures rots in one direction only: suites get slower, the
// numbers stay put, and the shard that drifted heavy reads as perfectly
// balanced on paper right up until the job timeout kills it. That is not a
// hypothesis. The reading this bound is written against, from run 34009395649
// attempt 2 (job 101422473016 is the attempt-1 leg that was killed):
//
//   @objectstack/cli   predicted 458.15s   measured 1231.52s   = 2.69x
//
// -- one package, 68% of a 30-minute wall, on a shard the previous attempt had
// already lost at 30m05s. Every step was green; the split's own max/mean read
// 1.00x, because a perfectly balanced split of stale numbers is still perfectly
// balanced. Nothing in this repo compared a prediction to an outcome, so the
// only instrument that ever noticed was a killed job.
//
// 1.5 is where the two populations actually separate, measured rather than
// picked. On run 34013842594 -- a GREEN merge_group build, so the full package
// list rather than a pull_request's --affected subset -- the six shards ran
// their `Run this shard's tests` step against the same 672s prediction:
//
//   shard 3  462s  0.69x     shard 6  776s  1.15x
//   shard 5  630s  0.94x     shard 4  793s  1.18x
//   shard 2  714s  1.06x     shard 1 1168s  1.74x   <- the one carrying the CLI
//
// Five healthy shards top out at 1.18x and the drifted one sits at 1.74x, on
// the same build, so the gap is not runner noise and one factor separates them
// cleanly. (Those step times include turbo scheduling and any uncached build
// tasks; this gate compares test-task windows only, which is the tighter and
// fairer reading of the same shards.)
//
// 1.5 also satisfies the two ends the bound is answerable to:
//
//   - it must fire well below the 2.69x measured above, or the gate would have
//     been green straight through the incident it exists to catch;
//   - it must sit ABOVE MAX_SHARD_OVER_MEAN, because a dataset accurate to
//     within the balance bound cannot be the thing that breaks balance. Gating
//     tighter than the split's own tolerance reds on drift the partitioner is
//     built to absorb, and a gate that reds on healthy input gets muted.
//
// ⛔ Raising this to absorb a red is the one move that cannot be right: the
// number it would be raised past is a measurement of the dataset being wrong.
export const MAX_MEASURED_OVER_PREDICTED = 1.5;

// The WARNING tier under that red (#16465): past this factor `--check-drift`
// raises a `::warning::` annotation on the shard and the step stays green.
// One quantity, two thresholds -- the same measured/predicted ratio over the
// same executed windows, so the warning is the red's early half and never a
// second rule. A shard past MAX_MEASURED_OVER_PREDICTED gets the red alone.
//
// ⚠ It is NOT MAX_SHARD_OVER_MEAN, though both read 1.3 today. That one bounds
// the predicted bins against EACH OTHER (max/mean of one split); this one bounds
// one shard's measurement against ITS OWN prediction. Neither is derived from
// the other, so moving one never moves the other -- which is why this is its
// own constant rather than a reference to that one.
//
// Why 1.3, and why a warning rather than a red:
//
//   - it sits ABOVE the healthy population the red was measured against (the
//     five healthy shards of run 34013842594 topped out at 1.18x), so a green
//     dataset does not raise it;
//   - it sits AT the split's own balance tolerance, which is the point the
//     docblock above names as where drift stops being something the
//     partitioner absorbs -- past it the dataset is due a refresh, not yet
//     wrong enough to block anyone;
//   - it is a warning by ruling: one red rule per signal, and that rule is the
//     1.5x above. The self-test pins the band between the two as non-empty, so
//     the warning cannot be made unreachable by moving either end.
export const WARN_MEASURED_OVER_PREDICTED = 1.3;

// ── TIMING IS A READING, NEVER A RED: BOTH TIMING GATES REPORT ON EVERY EVENT ──
//
// Ruling (#22949, letter E, item 1; the maintainer's word 「22949 同意」):
//   https://github.com/objectstack-ai/objectstack/issues/22949#issuecomment-6125775640
// It retires the `schedule`-only red that letter C2
// (https://github.com/objectstack-ai/objectstack/issues/22949#issuecomment-6119186511)
// left in place: the density problem C2 took off the queue lives on `schedule` too.
//
// The diagnosis, in two sentences. A wall-clock reading on a shared runner
// measures the run's load as much as the code: the same package reads 82 s on a
// quiet hour (most packages replayed) and 209 s on a busy one (the whole
// workspace executing), 2.56x, while the ceiling formula (window max x 1.25) allows 2.0x of weight.
// The baseline window was mostly quiet-density and every event, `schedule`
// included, meets both densities, so busy hours red the same near-ceiling
// packages whatever their code does: density, not code.
//
// So both timing gates -- this script's `--check-drift` and
// scripts/check-test-suite-ceilings.mjs, which share the one rule below -- take
// the run's event (`--event "$GITHUB_EVENT_NAME"` in ci.yml) and, on EVERY
// event: print the same table, raise each reading past its bound as a
// `::warning::` annotation, and exit 0.
//
// "The red" in the comments above names the DRIFT bound; since this ruling it
// is the upper warning tier and fails nothing. Regression detection for the
// wall moves to the dataset refresh's diff (the refresh lane, E2, #23059) and
// to the per-file budget; neither is this file's.
//
// A REFUSAL is not a timing reading and stays red on every event: a missing or
// empty `--event` (a step that lost its event would otherwise be mis-wired and
// say nothing), a malformed ceiling table or raise record, a dataset or run
// summary that does not parse. None of those varies with runner load.
//
// There is no graded mode left to select, so there is no event constant: a
// `TIMING_GRADED_EVENT` that no event matches would keep an exit-1 branch
// nothing can reach, and a dead branch reads as a switch somebody may flip.
// Grading a timing again is a new ruling and a new edit, not a flag.
export function timingGateMode(event) {
  if (typeof event !== 'string' || event.trim() === '') {
    throw new Error(
      `the run's event is ${JSON.stringify(event ?? null)}. The timing gates report on every event, but ` +
        'each step is wired to say which one it read, so a missing event is a mis-wired step: pass ' +
        '`--event "$GITHUB_EVENT_NAME"`. A missing event is refused rather than guessed.'
    );
  }
  return 'report';
}

/** The one line both timing gates print to say what mode this run is in. */
export function timingModeNote(event) {
  timingGateMode(event);
  return (
    `report only on every event, this \`${event}\` run included: a wall-clock reading on a shared runner ` +
    "measures the run's load as much as the code, so a reading past its bound is a warning and the step exits 0"
  );
}

// ── SHARDING ONE PACKAGE BELOW PACKAGE GRANULARITY (#16173) ────────────────
//
// The floor argument at the top of this file is not a caveat, it is a wall: a
// shard can never finish faster than its single heaviest package, so once ONE
// package exceeds MAX_SHARD_OVER_MEAN x the mean, no shard count meets the
// bound and pin 3 says so by name. The remedy is to split that suite below
// package granularity, the shape the Dogfood job has run since #4859: vitest's
// own `--shard=k/n` applied to ONE named package (carried to it in
// `OS_TEST_SHARD` rather than as a passthrough since #19278 -- see SLICE_ENV
// below; the argument that follows is about vitest's shard, not the carrier).
// The objection this file records against passthrough is specific and it does
// not reach here -- `--shard` on a package with fewer test files than the shard
// count hard-fails on vitest 4, and `--passWithNoTests` converts that into
// running NOTHING. That is fatal WORKSPACE-WIDE, where three packages own one
// test file each. Applied to one package with hundreds of them it cannot arise,
// and `sliceCountFor` below refuses the configuration in which it could.
//
// HOW n IS DERIVED, AND WHAT HOLDS EACH HALF (#22075). A slice runs as a SERIAL
// leg of its own, after its shard's whole-package leg, so what decides n is not
// the bins' summed weight -- slicing redistributes weight and never moves the
// mean -- but the run's SERIAL FLOOR: no run finishes before its heaviest
// single task, and a package past MAX_SHARD_OVER_MEAN x the next-heaviest
// serial task in the list IS that floor, alone. n is the SMALLEST integer at
// which one slice sits within MAX_SHARD_OVER_MEAN x the heaviest serial task of
// every OTHER package on the committed dataset's full list (serialFloorOf: a
// package that runs `test` and `test:repo` as two concurrent turbo tasks
// counts half its weight, since the dataset holds their sum). Meeting it, and
// being the smallest that does, are both pin 3c: every slice past the first
// costs the shard that carries it a turbo leg of its own and a build of the
// package's whole closure (ci.yml, "Build the sliced package's dependency
// closure"), and buys nothing once another task is the floor -- so an n that
// n - 1 could replace is refused, and n = 2 that 1 could replace means retire
// the entry.
//
// THE HISTORY, IN ONE LINE PER TURN. Sliced at 2 on a reading of 1231.52s
// against a stale 458.15s entry (run 34009395649); retired (#21487, #21758) and
// re-derived on the refresh that measured the CLI whole (#21826: 1702.69s
// against a 1630.22s mean, "fits whole until ~2234s") -- every one of those
// derivations solved the bound on BIN SUMS, on which a shard holding one
// 1739s suite and a shard holding thirty packages summing 1772s read the same.
// They are not the same: the second runs its packages four at a time and the
// first runs one suite with nothing to overlap it. Measured on the 14 runs
// after the 21-run dataset refresh (040184752c), the job holding the whole CLI
// ran 20.5-39.1 minutes while every other Test Core job finished within 20.8.
// #22415 then graded the split on a shard-WALL model and placed each slice at
// four times its weight; that pushed the remaining whole packages onto three
// shards at ~2641s of predicted windows each, their windows inflated 1.5-1.9x
// under the denser concurrency, and the drift step below redded on full runs
// until it was reverted (806b03e2ae).
//
// RE-DERIVED ON THE SERIAL FLOOR (#22075), on the same 21-run dataset (the
// CLI's median 1738.88s). The heaviest other serial task on the full list is
// `@objectstack/spec`'s, half of its 1146.69s `test` + `test:repo` sum:
// 573.35s, so a slice must sit within 1.3 x 573.35 = 745.35s.
//
//   n = 1   1738.88s   2.33x the next floor   the CLI IS the run's floor
//   n = 2    869.44s   1.52x                  still the floor
//   n = 3    579.63s   1.01x                  meets -- spec's task is the floor
//
// So n = 3, and pin 3c held it there. Slices are placed at their PLAIN weight
// (partition() is unchanged), so every bin keeps the density the whole-package
// split had -- see densityCap() for the hard limit on that and its pin.
//
// RE-DERIVED AT 4 (#25870), on the 14-run refresh of 2026-10-26 (newest run
// 40272142430): the CLI at 2697.45s. `@objectstack/spec` (1168.98s) and
// `@objectstack/runtime` (793.70s) each run as two tasks, so the heaviest
// other serial task is `@objectstack/metadata-protocol`'s 670.12s, and a slice
// must sit within 1.3 x 670.12 = 871.16s.
//
//   n = 3    899.15s   1.34x                  still the floor -- pin 3c refused 3
//   n = 4    674.36s   1.01x                  meets -- metadata-protocol is the floor
//
// Placement stays the plain-sum LPT above. #25968 placed slices by a wall model
// instead, emptied the slice shards of whole packages, piled ~2141s of four-wide
// work onto each of four shards (with objectql and plugin-security sharing one)
// and turned load-sensitive tests red in the merge queue until #26077 reverted
// it. Pin 3d (WHOLE_LEG_CAP_SECONDS, LOAD_SENSITIVE_APART) holds that line.
//
// RE-DERIVED AT 2 (#29777), on the refresh of 2026-11-02 (PR #28978's
// dataset, carried here byte for byte): the CLI shrank to 1432.04s. `spec`
// (1008.78s) and `runtime` (987.16s) each run as two tasks, so the heaviest
// other serial task is still `@objectstack/metadata-protocol`'s, now 566.50s,
// and a slice must sit within 1.3 x 566.50 = 736.45s.
//
//   n = 1   1432.04s   2.53x                  the CLI IS the run's floor
//   n = 2    716.02s   1.26x                  meets -- metadata-protocol is the floor
//
// The margin is 20s (finding #29826), inside the CLI's own run-to-run spread
// (1339-1493s), so pin 3c judges both halves against a 5% band
// (SLICE_COUNT_HYSTERESIS): this count holds up to 1546s, and a raised count of
// 3 would hold down to 1399s. The whole split is now balanced, so the
// density cap equals the 8-shard mean; the slice that reads built declarations
// is admitted by closureAllowance() (#29777 ruling B).
//
// RAISED TO 3 (#25870), on the same dataset, inside that band. Both counts pass
// pin 3c at 1432.04s (2's slice 716.02s is within 773.27s; 3's n - 1 slice,
// 716.02s, is above the 699.63s LOWER edge), so the band admits the choice and
// the shard wall makes it. A slice runs as its shard's serial leg AFTER the
// whole-package leg (ci.yml, "Run this shard's tests"), so it adds to that
// shard's wall at full weight while the whole leg runs four wide. Measured over
// the 79 full-plan runs (57 merge_group, 22 schedule) on 2026-11-04..08 where
// all eight shards ran green, the two slice shards were the slowest:
//
//   Test Core (4/8)  median job 19.4 min   313s whole leg + 873s cli 2/2
//   Test Core (1/8)  median job 16.8 min    43s whole leg + 766s cli 1/2
//   the other six    median job 9.3-14.8 min, no slice
//
// (leg medians from 112 shard logs of 14 of those runs). The CLI measured
// ~1640s alone there, 766 + 873, against its 1432.04s weight -- so at the next
// refresh 2 leaves the band ("Raise it to 3") and 3 stays inside it. Cut 3
// ways the slices land on three shards that hold neither spec's nor runtime's
// suite (shards 1, 7 and 8 on the full list: the reader slice beside 291s of
// whole packages, the other two beside ~1075s), and the slowest CLI shard's
// tests step, modelled as whole sum / WHOLE_LEG_WALL_DIVISOR + slice with the
// slices cut from measured per-file times, falls from ~1164s to ~977s (the
// model reads ~10% high on today's 4/8). Its job median goes ~19.4 -> ~16.4
// min; that shard stays the slowest, ~1.5 min above runtime's 3/8.
// 4 and 5 would close that gap and pin 3c refuses both (4: "Lower it to 3";
// 5: "Lower it to 4"), because it reads a slice beside the other packages' heaviest task rather than
// after the shard's whole leg; re-grounding the pin is a ruled gate's change,
// not this count's.
//
// RAISED TO 4 (#36646, ruling record 7511834794), on the refresh of 2026-12-05
// (PR #38701's dataset, measuredAt 2026-11-30): the CLI at 2708.91s. `spec`
// (1290.78s) and `runtime` (1127.64s) each run as two tasks, so the heaviest
// other serial task is now `@objectstack/plugin-security`'s 713.08s, and a
// slice must sit within 1.3 x 713.08 = 927.00s.
//
//   n = 3    902.97s   1.27x   meets: 3 still passes
//   n = 4    677.23s   0.95x   passes: its n - 1 slice (902.97s) is above the 880.65s LOWER edge
//
// Both counts pass pin 3c, so the band admits either and the ruling picks 4. A
// run's NEEDED target for any other configured package is 1.3 x the heaviest
// other serial task among the decisions already made. With the CLI at 3 that
// task is a 903s slice; at 4 it is plugin-security's 713s. That target, 927s,
// is the one runtime's single `test` task (~1080s per reading 7508904410) can
// exceed, but only once serialFloorOf() reads per-task weights; while it splits
// runtime's 1127.64s evenly (563.82s), NEEDED would refuse a runtime entry.
// The fourth slice shard carries no whole packages, so it lands together with
// the fourteen-shard matrix (SHARD_COUNT); at twelve it would put eight whole
// legs inside pin 3f.
//
// LOWERED TO 3, WITH RUNTIME CUT IN 2 (#36646, A1+ PR 2: ruling records
// 7511834794 and 7528888514), on the refresh of 2026-12-14 (PR #41225's
// dataset, carried here byte for byte, the first with `taskSeconds`). Two
// things change at once, and they are one unit. serialFloorOf() reads a whole
// package's heaviest task from its row, and pin 3c judges each sliced package
// against the others AFTER their configured slicing (sliceCountProblems()).
// The rows that decide: the CLI 2578.26s (one task); runtime 1551.14s as
// `test` 1459.62s + `test:repo` 91.52s; spec `test:repo` 938.61s (+ `test`
// 750.69s); plugin-auth 862.33s. With the CLI at 3 and runtime at 2, the
// heaviest serial task besides either is spec's `test:repo`, so both are
// judged against 1.3 x 938.61 = 1220.19s (LOWER edge 1159.18s):
//
//   CLI      n = 2   1289.13s   past the 1281.20s RAISE edge
//            n = 3    859.42s   meets; its n - 1 slice is above the LOWER edge
//            n = 4    644.57s   "Lower it to 3": 859.42s is under 1159.18s
//   runtime  whole   1459.62s   its `test` task, above the LOWER edge
//            n = 2    775.57s   meets
//
// The old pin refused the CLI's 4 on this dataset as well ("Lower it to 3",
// against plugin-auth's 862.33s), so 4 -> 3 comes with the refresh, sliced
// runtime or not. NEEDED admits both, in name order: the CLI at 2578.26s
// against 1.3 x runtime's 1459.62s task (1897.51s); then runtime at 1459.62s
// against 1.3 x spec's `test:repo` (1220.19s), a 19.6% lead -- split evenly it
// read 775.57s and stayed whole. Runtime's `test:repo` runs on one slice
// (SLICE_REPO_TASK_INDEX). Fourteen shards still hold (the SHARD_COUNT
// docblock): whole legs at most 1691.13s.
//
// ⛔ THE COUNT IS CONFIGURED; WHETHER A RUN SLICES IS DECIDED BY THAT RUN. A
// pull_request or merge_group run splits its own affected set, so planShards()
// asks, of the run's own list, whether a configured package is that run's
// floor (NEEDED), whether its slices land on distinct shards (SPREADS), and
// whether the sliced split keeps every shard within the density cap (WITHIN
// CAP); it slices only when all three hold and runs the package whole
// otherwise, printing the decision in "Compute this shard's package set". The
// count is not derived per run because the generator decodes a slice from the
// sha256 of its `OS_TEST_SHARD` value against the counts this map names
// (measure-test-shard-timings.mjs `sliceOfEnvironment`), so a free per-run
// count would make every count up to SHARD_COUNT decodable.
//
// ⛔ Slicing is a SCHEDULING fact, not a measurement one: the dataset keeps
// holding each package's WHOLE cost, and the division by n happens here. That
// is what keeps a refresh comparable across a change to this map, and it is why
// measure-test-shard-timings.mjs has to reassemble a package's slices before it
// records one -- see `sliceOfCliArguments` there. A change to this map is also
// a change to what that generator can DECODE, which is why the map it replaced
// is kept below.
export const FILE_SHARDED_PACKAGES = Object.freeze({
  '@objectstack/cli': 3,
  '@objectstack/runtime': 2,
});

// THE MAP AS IT STOOD BEFORE ITS LAST CHANGE, read only by the generator's
// slice-digest matcher (measure-test-shard-timings.mjs `sliceOfEnvironment`).
//
// A run summary records a slice only as the sha256 of its `OS_TEST_SHARD`
// value, and the matcher decodes that digest against the slices the
// partitioner can emit, refusing the whole summary when nothing matches. So a
// run made BEFORE a change to the map above -- slices the map no longer emits
// -- is refused, and while every retained run predates the change, the
// refresh lane can measure nothing at all. That is not hypothetical: on the
// change that emptied the map, the lane's pull_request rehearsal (run
// 37074888579) refused all ten eligible hourly runs on main and regenerated
// nothing.
//
// With the outgoing map here, a pre-change slice decodes EXACTLY -- by hash
// equality, against this closed map, never by guessing a count -- and is then
// summed within its run like any slice, so a run that cannot assemble the
// package still contributes nothing (`skippedIncompleteSlices`). A digest
// matching neither map is refused as before.
//
// Set it to the OUTGOING map in the same PR that changes FILE_SHARDED_PACKAGES.
// Its only readers are run summaries, which ci.yml keeps for four days on a
// scheduled run and one day otherwise (`retention-days` on
// `test-core-run-summary-*`, #25771), so four days after that PR lands no
// retained summary predates the change and this map decodes nothing.
// The outgoing map of #22075's third round was empty -- the runs before it
// carried no slice. #25870 raised the CLI from 3 slices to 4; #29777 lowered
// it from 4 to 2; #25870 raised it again from 2 to 3; #36646 raised it from 3
// to 4, then lowered it from 4 to 3 and added runtime at 2, so this holds the
// CLI at 4. Runtime has no entry here: no run before that change sliced it.
export const PREVIOUS_FILE_SHARDED_PACKAGES = Object.freeze({
  '@objectstack/cli': 4,
});

// ── THE SLICE THAT READS BUILT DECLARATIONS CARRIES THEIR CLOSURE (#25870) ──
//
// A Test Core shard builds its dependency closure without `.d.ts`
// (`OS_SKIP_DTS=1`) unless it tests a package whose tests compile against
// built declarations (ci.yml "Choose this shard's declaration build",
// DTS_READERS). The CLI is one, and only a handful of its files read them;
// its vitest config pins those files into one slice (DECLARATION_READER_FILES
// and DeclarationReaderSequencer in packages/cli/vitest.config.ts), so only the
// shard carrying that slice builds declarations, and every other CLI slice's
// shard skips them. This map names that slice per package.
//
// That shard then pays a closure the other slice shards do not: measured on
// spec-touching pull_request run 40423632426, "Build this shard's dependency
// closure" took 4.2-5.8 min on the shards that kept declarations against
// 0.5-0.9 min on the ones that skipped them, so ~4.5 min
// (DECLARATION_CLOSURE_WALL_SECONDS). It is serial wall, before the tests, and
// the bins here are sums of test seconds that a shard's whole leg runs four at
// a time -- a shard's step reads close to wholeSum / 2.9 + slice (the
// SHARD_COUNT docblock's calibration). So the slice is charged the closure
// in that unit, 270s x 2.9: the whole-package seconds that take as long on its
// shard as the closure does. Charged anything less, LPT gives that shard back
// most of the whole leg the closure displaces, and it stays the slowest shard
// by the difference; charged this, its shard and the other slice shards came
// out equal in the wall model under partition()'s plain-sum placement. Under
// placeByWall() (#36646), which every split carrying a slice now takes, a
// slice shard carries no whole package while the slice-free shards fit them,
// so nothing is left to give back: the reader slice's shard is the heaviest
// modelled shard, by its closure (wallOfBin() counts the charge / divisor as
// serial wall).
//
// ⛔ Packing weight only: the charge is no test load, so wholeLegProblems()
// (pin 3d) grades the whole legs it moves exactly as before -- the whole
// packages the reader slice's shard gives up land on the other shards, and
// WHOLE_LEG_CAP_SECONDS and LOAD_SENSITIVE_APART still bound where they land.
// The self-test reads ci.yml's DTS_READERS / DTS_READER_SLICE and the CLI
// config's DECLARATION_READER_SLICE back against this map, so the three
// spellings of the index cannot drift apart.
//
// A WHOLE package that reads declarations keeps them on its shard too
// (`@objectstack/metadata` today), and a second shard building them would hand
// back the minutes the slice pin saved. So in a run that carries the reader
// slice, every whole package in DECLARATION_READER_PACKAGES rides with it, onto
// the one shard that builds declarations anyway (`rideWith`, partition()). A
// run with no reader slice -- the CLI whole, or not in the run -- charges and
// moves nothing, and splits as it always did.
export const DECLARATION_READER_SLICES = Object.freeze({
  '@objectstack/cli': 1,
});
export const DECLARATION_READER_PACKAGES = Object.freeze(['@objectstack/cli', '@objectstack/metadata']);
export const DECLARATION_READERS = Object.freeze({
  slices: DECLARATION_READER_SLICES,
  packages: DECLARATION_READER_PACKAGES,
});
export const NO_DECLARATION_READERS = Object.freeze({ slices: Object.freeze({}), packages: Object.freeze([]) });
export const DECLARATION_CLOSURE_WALL_SECONDS = 270;
export const WHOLE_LEG_WALL_DIVISOR = 2.9;
export const DECLARATION_CLOSURE_CHARGE_SECONDS = DECLARATION_CLOSURE_WALL_SECONDS * WHOLE_LEG_WALL_DIVISOR;

// What an item weighs in a bin: its test seconds plus any closure it is charged.
export function packedWeight(item) {
  return item.weight + (item.closure ?? 0);
}

// The three spellings of the reader slice, judged against each other. Pure:
// `ciYml` is the workflow's text, `configSources` maps each package
// DECLARATION_READER_SLICES names to its vitest config's text (or null). Read
// back, in order: ci.yml's DTS_READERS names exactly DECLARATION_READER_PACKAGES;
// its DTS_READER_SLICE is the index every DECLARATION_READER_SLICES entry names;
// each such package's vitest config pins the same index through the sequencer,
// in code position; and every package that is both sliced (`sliced`) and a
// reader has a reader slice -- without one its slices past the first skip the
// declarations its readers need, wherever sha1 puts them.
export function judgeDeclarationReaders({
  ciYml,
  configSources,
  slices = DECLARATION_READER_SLICES,
  packages = DECLARATION_READER_PACKAGES,
  sliced = FILE_SHARDED_PACKAGES,
}) {
  const problems = [];
  const readersAt = /^\s*DTS_READERS='([^']*)'\s*$/m.exec(ciYml);
  const sliceAt = /^\s*DTS_READER_SLICE='([1-9]\d*)'\s*$/m.exec(ciYml);
  if (!readersAt) problems.push("ci.yml: no `DTS_READERS='...'` line in \"Choose this shard's declaration build\"");
  if (!sliceAt) problems.push("ci.yml: no `DTS_READER_SLICE='N'` line in \"Choose this shard's declaration build\"");
  if (readersAt) {
    const named = readersAt[1].split(/\s+/).filter(Boolean).sort();
    const here = [...packages].sort();
    if (named.join(' ') !== here.join(' ')) {
      problems.push(`ci.yml DTS_READERS is [${named.join(', ')}] but DECLARATION_READER_PACKAGES is [${here.join(', ')}]`);
    }
  }
  for (const [name, index] of Object.entries(slices)) {
    if (!packages.includes(name)) problems.push(`${name}: has a reader slice but is not in DECLARATION_READER_PACKAGES`);
    if (sliceAt && Number(sliceAt[1]) !== index) {
      problems.push(`${name}: DECLARATION_READER_SLICES says slice ${index}, ci.yml DTS_READER_SLICE says ${sliceAt[1]}`);
    }
    const source = configSources.get(name) ?? null;
    if (source === null) {
      problems.push(`${name}: no vitest config to read its DECLARATION_READER_SLICE from`);
      continue;
    }
    const code = maskCommentsAndLiterals(source);
    const pinned = /\bconst\s+DECLARATION_READER_SLICE\s*=\s*([1-9]\d*)\s*;/.exec(code);
    if (!pinned || Number(pinned[1]) !== index) {
      problems.push(
        `${name}: its vitest config pins its readers to slice ${pinned ? pinned[1] : '(none)'}, ` +
          `DECLARATION_READER_SLICES says ${index}`
      );
    }
    if (!/\bsequencer\s*:\s*DeclarationReaderSequencer\b/.test(code)) {
      problems.push(`${name}: its vitest config does not install DeclarationReaderSequencer as \`sequence.sequencer\``);
    }
  }
  for (const name of packages) {
    if ((sliced[name] ?? 1) > 1 && !Object.hasOwn(slices, name)) {
      problems.push(
        `${name}: sliced ${sliced[name]} ways and a declaration reader, but it has no reader slice, so ` +
          'its slices past the first skip the declarations its tests read'
      );
    }
  }
  return problems;
}

// judgeDeclarationReaders() on the live tree's vitest configs, against the
// workflow text the caller read (the self-test hands in the ci.yml it already
// reads for pin 2, so this module names no workflow path of its own).
export function declarationReaderProblems(ciYml, root = REPO_ROOT) {
  const dirOf = new Map(workspacePackages(root).map(({ dir, manifest }) => [manifest?.name, dir]));
  const configSources = new Map();
  for (const name of Object.keys(DECLARATION_READER_SLICES)) {
    const dir = dirOf.get(name);
    const file = dir === undefined ? undefined : VITEST_CONFIG_NAMES.find((f) => existsSync(path.join(root, dir, f)));
    configSources.set(name, file ? readFileSync(path.join(root, dir, file), 'utf8') : null);
  }
  return judgeDeclarationReaders({ ciYml, configSources });
}

// The item grammar. A shard item is a package (`@objectstack/cli`) or a SLICE
// of one (`@objectstack/cli 1/2`), and this pair of functions is the only place
// that spelling is written or read -- ci.yml builds the turbo invocation from
// it and check-test-completeness.mjs joins its scheduled list through it, so a
// second reader would be a second grammar.
//
// A space is the separator on purpose: npm package names cannot contain one
// (and `#` and `:` are both turbo task syntax, which `--filter` would try to
// interpret).
const SLICE_SPEC = /^(\S+)\s+([1-9]\d*)\/([1-9]\d*)$/;

export function formatShardItem(name, slice) {
  return slice ? `${name} ${slice.index}/${slice.count}` : name;
}

export function parseShardItem(line) {
  const text = String(line).trim();
  const m = SLICE_SPEC.exec(text);
  if (!m) return { name: text, slice: null };
  const [, name, index, count] = m;
  if (Number(index) > Number(count)) {
    throw new Error(`shard item ${JSON.stringify(text)}: slice index exceeds its count`);
  }
  return { name, slice: { index: Number(index), count: Number(count) } };
}

// How many file-level slices a package is split into, and the ONE place the map
// is consulted. `fileCount` is optional because the two callers know different
// things: weighItems() has the package directory and can enforce the vitest
// floor, while the dataset-level balancing pins have only names and weights.
//
// ⛔ The floor is a REFUSAL, not a clamp. Silently reducing n to the file count
// would hand back a split that balances a quantity CI cannot run, which is the
// #16173 failure shape one level up: a number that reads right and is not.
//
// `sliced` is the live map everywhere but the self-test, which hands in a
// fixture so the mechanism stays pinned while the live map slices nothing.
export function sliceCountFor(name, fileCount = null, sliced = FILE_SHARDED_PACKAGES) {
  const n = Object.hasOwn(sliced, name) ? sliced[name] : 1;
  if (n > 1 && fileCount !== null && fileCount < n) {
    throw new Error(
      `${name} is configured for ${n} file-level slices but owns ${fileCount} test file(s). ` +
        'vitest --shard hard-fails when the shard count exceeds the file count, and ' +
        '--passWithNoTests turns that failure into running NOTHING on every slice. ' +
        'Lower FILE_SHARDED_PACKAGES for this package, or stop slicing it.'
    );
  }
  return n;
}

// ── A SLICE MUST REACH THE SUITE IT SLICES (#19278) ────────────────────────
//
// Test Core hands a slice to its package as `OS_TEST_SHARD=k/n` in the
// environment of that slice's own turbo run -- no longer as a `-- --shard=k/n`
// passthrough, which turbo folds into the hash of every task in the run and
// which therefore needed `--only`, which in turn dropped the build closure out
// of the test task's hash (#18671). Two halves must both hold for the value to
// arrive, and missing either one is SILENT: the slice's run goes green having
// run the WHOLE suite, on every shard that carries a slice, because vitest
// never hears of a shard.
//
//   1. turbo.json declares it in the `env` of the package's `test` task. turbo
//      2.10 runs in strict env mode and strips an undeclared variable before
//      the task's shell sees it -- and the declaration is also what puts the
//      slice into the task hash, so `1/2` and `2/2` never share a cache entry.
//      A `<package>#test` entry REPLACES the generic `test` task for that
//      package, so the declaration is read from the one that applies.
//   2. the package's vitest config reads it into vitest's `shard`. vitest
//      4.1.11 reads no shard variable of its own.
//
// ⛔ A SPELLING check, the check-tier-file-adoption idiom: it proves both halves
// are wired, never that vitest honours them. That was measured on the change
// that introduced the variable (the same small file set under unset / 1/2 /
// 2/2: 6 files, then two disjoint 3s whose union is the 6). The read is looked
// for in code position only -- comments and literals are masked first -- so a
// config that merely MENTIONS the variable in prose does not satisfy it.
export const SLICE_ENV = 'OS_TEST_SHARD';
const SLICE_READ = new RegExp(`\\bshard\\s*:\\s*process\\.env\\.${SLICE_ENV}\\b`);
const VITEST_CONFIG_NAMES = Object.freeze([
  'vitest.config.ts',
  'vitest.config.mts',
  'vitest.config.cts',
  'vitest.config.js',
  'vitest.config.mjs',
  'vitest.config.cjs',
]);

// The verdict for one sliced package, from what was read. Pure, so the
// self-test pins every direction without a tree to break. Returns the
// problems, empty when both halves are wired.
export function judgeSliceWiring(name, { configFile, configSource, turbo, packageTurboJson = false }) {
  const problems = [];
  if (packageTurboJson) {
    problems.push(
      `${name}: carries its own turbo.json, whose task merge this check does not model -- ` +
        'teach judgeSliceWiring() to read it before trusting a green here.'
    );
  }
  const tasks = turbo?.tasks ?? {};
  const own = `${name}#test`;
  const where = Object.hasOwn(tasks, own) ? `turbo.json tasks["${own}"]` : 'turbo.json tasks.test';
  const def = Object.hasOwn(tasks, own) ? tasks[own] : tasks.test;
  if (!def) {
    problems.push(`${name}: turbo.json defines no \`test\` task that applies to it.`);
  } else if (!Array.isArray(def.env) || !def.env.includes(SLICE_ENV)) {
    problems.push(
      `${name}: ${where}.env does not declare ${SLICE_ENV}. turbo's strict env mode strips it ` +
        'before vitest starts, so every slice of this package runs its WHOLE suite, green.'
    );
  }
  // The other half of "`test:repo` runs whole, on one slice" (the ci.yml half
  // is judgeSliceRepoLeg()): the slice leg runs `test:repo` under the same
  // OS_TEST_SHARD as `test`, so a `test:repo` task that declared the variable
  // would run its repo project at k/n on that one slice -- and the other
  // slices of it would run nowhere, green. Contract review of PR #41369, S1.
  const ownRepo = `${name}#test:repo`;
  const repoWhere = Object.hasOwn(tasks, ownRepo) ? `turbo.json tasks["${ownRepo}"]` : 'turbo.json tasks["test:repo"]';
  const repoDef = Object.hasOwn(tasks, ownRepo) ? tasks[ownRepo] : tasks['test:repo'];
  if (Array.isArray(repoDef?.env) && repoDef.env.includes(SLICE_ENV)) {
    problems.push(
      `${name}: ${repoWhere}.env declares ${SLICE_ENV}. The slice leg runs \`test:repo\` on one slice ` +
        'only, under that slice\'s value, so the repo project would run one slice of its files and the ' +
        'rest on no shard, green. `test:repo` must not declare it.'
    );
  }
  if (configSource == null) {
    problems.push(
      `${name}: no vitest config (${VITEST_CONFIG_NAMES.join(' / ')}) to read ${SLICE_ENV} -- ` +
        'vitest reads no shard variable itself, so every slice would run the WHOLE suite.'
    );
  } else if (!SLICE_READ.test(maskCommentsAndLiterals(configSource))) {
    problems.push(
      `${name}: ${configFile} never reads ${SLICE_ENV} into vitest's \`shard\` ` +
        `(\`shard: process.env.${SLICE_ENV}\`, in code rather than a comment) -- every slice ` +
        'of this package would run its WHOLE suite, green.'
    );
  }
  return problems;
}

// Both halves, read from the tree, for every package FILE_SHARDED_PACKAGES
// names. `judged` is returned beside the problems so a caller can tell "every
// sliced package is wired" apart from "no package was looked at".
export function sliceWiringProblems(root = REPO_ROOT, sliced = FILE_SHARDED_PACKAGES) {
  const turbo = JSON.parse(readFileSync(path.join(root, 'turbo.json'), 'utf8'));
  const dirOf = new Map(workspacePackages(root).map(({ dir, manifest }) => [manifest?.name, dir]));
  const problems = [];
  let judged = 0;
  for (const name of Object.keys(sliced)) {
    const dir = dirOf.get(name);
    if (dir === undefined) {
      problems.push(`${name}: named in FILE_SHARDED_PACKAGES, but no workspace package carries that name.`);
      continue;
    }
    const file = VITEST_CONFIG_NAMES.find((f) => existsSync(path.join(root, dir, f)));
    problems.push(
      ...judgeSliceWiring(name, {
        configFile: file ? `${dir}/${file}` : null,
        configSource: file ? readFileSync(path.join(root, dir, file), 'utf8') : null,
        turbo,
        packageTurboJson: existsSync(path.join(root, dir, 'turbo.json')),
      })
    );
    judged++;
  }
  return { problems, judged };
}

// A sliced split package's `test:repo` runs on exactly one slice, and the
// dataset's per-task rows are checked at load: both live in
// partition-test-shards-split-tasks.mjs (this file is over 1,000 lines, os-dev.md's
// large-file rule), re-exported here for the self-test and for readers that
// name this file.
export { SLICE_REPO_TASK_INDEX, judgeSliceRepoLeg, taskSecondsOfDataset };

// Expand weighed packages into shard items, splitting a file-sharded package's
// WHOLE weight evenly across its slices. Every downstream consumer -- partition,
// balanceOf, the balancing pins -- sees one flat list of `{name, weight}` whose
// `name` is the item's printed label, so nothing below has to know that some
// items are slices.
//
// `tasks` rides along for serialFloorOf(): how many concurrent turbo tasks the
// package's suite runs as (testTaskCount). A slice is weighed as one task at
// its share of the weight. A caller that knows no manifest -- the fixtures --
// passes none and is weighed as a single-task suite. `taskSeconds` (the
// dataset's per-task row, when it has one) rides along on a WHOLE item for the
// same reader; a slice does not carry it.
//
// `closure` rides along on the one slice DECLARATION_READER_SLICES names: the
// declaration closure that slice's shard builds and no other slice's does. It
// is packing weight only (packedWeight), never test weight, so `weight` --
// what serialFloorOf(), the slice-count derivation and the drift step read --
// is the same with or without it. `rideWith` names that slice on each whole
// package of DECLARATION_READER_PACKAGES, when the expansion carries the slice.
// `readers` is the live pair everywhere but the fixtures and a run whose
// document states its own slicing (planRun()).
export function expandSlices(items, readers = DECLARATION_READERS) {
  const readerSlices = readers.slices;
  const out = [];
  for (const it of items) {
    const count = it.sliceCount ?? sliceCountFor(it.name);
    if (count === 1) {
      out.push({
        name: it.name,
        weight: it.weight,
        pkg: it.name,
        slice: null,
        tasks: it.tasks ?? 1,
        ...(it.taskSeconds ? { taskSeconds: it.taskSeconds } : {}),
      });
      continue;
    }
    const readerIndex = Object.hasOwn(readerSlices, it.name) ? readerSlices[it.name] : null;
    for (let index = 1; index <= count; index++) {
      const slice = { index, count };
      out.push({
        name: formatShardItem(it.name, slice),
        weight: it.weight / count,
        pkg: it.name,
        slice,
        tasks: 1,
        ...(index === readerIndex ? { closure: DECLARATION_CLOSURE_CHARGE_SECONDS } : {}),
      });
    }
  }
  const anchor = out.find((i) => i.closure !== undefined);
  if (anchor) {
    for (const i of out) {
      if (!i.slice && readers.packages.includes(i.name)) i.rideWith = anchor.name;
    }
  }
  return out;
}

// How many turbo tasks a package's suite runs as on a Test Core shard: 2 for a
// package that declares a `test:repo` script beside `test` (ci.yml runs
// `turbo run test test:repo`, and the two schedule concurrently), 1 otherwise.
// The dataset holds their SUM per package (measure-test-shard-timings.mjs
// SAMPLED_TASKS), so this is what lets serialFloorOf() see that such a
// package's heaviest serial task is shorter than its weight.
export function testTaskCount(manifest) {
  return manifest?.scripts && Object.hasOwn(manifest.scripts, 'test:repo') ? 2 : 1;
}

// testTaskCount() for every workspace package, by name: the dataset-level pins
// have names and weights only, and must weigh the floor the way a real run does.
export function workspaceTestTaskCounts(root = REPO_ROOT) {
  return new Map(workspacePackages(root).map(({ manifest }) => [manifest?.name, testTaskCount(manifest)]));
}

// The longest single task an item can put on a shard's critical path. A slice
// is one task of its own, at its share of the package's weight. A whole package
// is its HEAVIEST measured task when the dataset carries the package's
// `taskSeconds` row (per-task floors, #36646 ruling record 7511834794, built
// under ruling record 7528888514), and otherwise -- a dataset or a package with
// no row -- its weight split evenly across the turbo tasks its suite runs as
// (testTaskCount), as before. The even split misread the one package that
// matters most: on the 2026-12-14 dataset `@objectstack/runtime` weighs
// 1551.14s as `test` 1459.62s + `test:repo` 91.52s, so its floor is 1459.62s,
// where an even split read 775.57s and NEEDED refused to slice it.
//
// ⛔ The row is read, never inferred: a package without one is NOT given
// { test: weight } (the generator's own rule, taskSecondsOf()), and a row with
// no finite non-negative entry is refused at load (loadTimings()).
export function serialFloorOf(item) {
  if (item.slice) return item.weight;
  const row = item.taskSeconds;
  if (row && Object.keys(row).length > 0) return Math.max(...Object.values(row));
  return item.weight / (item.tasks ?? 1);
}

// Two slices of the same package must never share a bin, and this asserts it
// rather than assuming it. LPT gives it for free in every arrangement measured
// here -- equal-weight slices are placed consecutively into distinct lightest
// bins -- but "for free" is a property of the weights, not of the algorithm,
// and the day it stops holding the damage is silent in both directions: ci.yml
// would run one turbo invocation per slice against the SAME package on one
// runner (serialising what the split exists to spread), while the completeness
// join, which keys reported packages by name, could not tell the second slice
// from the first. A refusal here costs a red partition step naming the bin.
export function assertSlicesSpread(bins) {
  for (const [i, bin] of bins.entries()) {
    const seen = new Set();
    for (const label of bin.names) {
      const { name, slice } = parseShardItem(label);
      if (!slice) continue;
      if (seen.has(name)) {
        throw new Error(
          `bin ${i + 1} holds more than one slice of ${name} (${bin.names.join(', ')}) -- ` +
            'file-level slices of one package must land on different shards or the split ' +
            'spreads nothing. Refusing to shard.'
        );
      }
      seen.add(name);
    }
  }
  return bins;
}

// THE SLICE-COUNT DERIVATION -- pin 3c, both halves (#22075). For every package
// `sliced` names, against the heaviest serial task of every OTHER package in
// `packages` (the committed dataset's full list, as CI bins it), each of those
// cut the way `sliced` configures it:
//
//   MEETS     one slice, weight / n, is within `bound` x that task -- the
//             package is no longer the list's serial floor on its own;
//   SMALLEST  at n - 1 it is not -- otherwise the slices past n - 1 cost a
//             turbo leg and a closure build each, and buy nothing. At n - 1 = 1
//             the package runs whole, and what it puts on the path is its own
//             serialFloorOf() -- its heaviest task where the dataset has the
//             row -- not its summed weight.
//
// Each half is read through the SLICE_COUNT_HYSTERESIS band, so a count is
// refused only once the dataset is past that band on the side it names.
//
// RE-GROUNDED (#36646, ruling record 7511834794, A1+): the others are judged
// AFTER their configured slicing, not whole. Judged whole, a second sliced
// package was always the first one's floor and the first was always the
// second's -- the pin could hold exactly one sliced package, and read
// `@objectstack/runtime: 2` as "Retire the entry" beside a whole CLI it never
// runs beside. Judged as configured, each package meets the floor the run it is
// part of actually has. Band, fixtures and messages are unchanged.
//
// The FILE_SHARDED_PACKAGES docblock has the arithmetic on today's dataset.
// Why the serial floor and not the bins: slicing redistributes weight and never
// moves the mean, so a bin-sum bound reads the same at every n -- it is the
// quantity on which the whole CLI already "fit" while the job holding it ran
// twice as long as any other.
//
// Two shapes are problems before any arithmetic, because nothing can derive
// the count they claim: a named package the dataset carries no weight for, and
// a count below 2 -- 1 is no slicing at all, and 0 would make expandSlices emit
// NO item for the package, a package no shard runs. Such an entry is judged
// whole when it is one of the OTHERS, since that is how a run would carry it.
//
// Both halves judge against a band of SLICE_COUNT_HYSTERESIS around the limit
// (ruling record 6634084947), not the limit itself: RAISE refuses only a slice
// past (1 + h) x limit, LOWER only an n - 1 slice at or under (1 - h) x limit,
// and a count inside the band passes. The count a RAISE names is still the
// smallest that meets the bare limit, so a raised count lands with margin.
//
// `packages` is whole-package `{name, weight, tasks?, taskSeconds?}`. `judged`
// is returned beside the problems so a caller can tell "every sliced package
// is derived" apart from "no package was looked at".
export function sliceCountProblems(
  packages,
  sliced = FILE_SHARDED_PACKAGES,
  bound = MAX_SHARD_OVER_MEAN,
  hysteresis = SLICE_COUNT_HYSTERESIS
) {
  const byName = new Map(packages.map((p) => [p.name, p]));
  const configuredCount = (name) => {
    const n = Object.hasOwn(sliced, name) ? sliced[name] : 1;
    return Number.isInteger(n) && n >= 2 ? n : 1;
  };
  const problems = [];
  let judged = 0;
  for (const [name, n] of Object.entries(sliced)) {
    if (!Number.isInteger(n) || n < 2) {
      problems.push(
        `${name}: FILE_SHARDED_PACKAGES gives it ${JSON.stringify(n)} slices -- an entry slices at least 2 ways. ` +
          'Remove the entry to run the package whole.'
      );
      continue;
    }
    if (!byName.has(name)) {
      problems.push(
        `${name}: FILE_SHARDED_PACKAGES slices it ${n} ways, but the dataset carries no weight for it, ` +
          'so nothing derives that count.'
      );
      continue;
    }
    judged++;
    const pkg = byName.get(name);
    const weight = pkg.weight;
    const others = expandSlices(
      packages.filter((p) => p.name !== name).map((p) => ({ ...p, sliceCount: configuredCount(p.name) })),
      NO_DECLARATION_READERS
    );
    const floor = Math.max(0, ...others.map(serialFloorOf));
    const [whole] = expandSlices([{ ...pkg, sliceCount: 1 }], NO_DECLARATION_READERS);
    const pathAt = (count) => (count === 1 ? serialFloorOf(whole) : weight / count);
    const limit = bound * floor;
    const raiseAbove = (1 + hysteresis) * limit;
    const lowerAtOrBelow = (1 - hysteresis) * limit;
    const band = `${+(hysteresis * 100).toFixed(2)}%`;
    const meets = (count) => pathAt(count) <= limit;
    if (pathAt(n) > raiseAbove) {
      let enough = n + 1;
      while (!meets(enough)) enough++;
      problems.push(
        `${name}: sliced ${n} ways at ${weight}s, one slice is ${pathAt(n).toFixed(2)}s -- past ${bound}x ` +
          `the heaviest other serial task (${floor.toFixed(0)}s, so ${limit.toFixed(2)}s) by more than its ${band} ` +
          `band (${raiseAbove.toFixed(2)}s), so the package is still the list's serial floor on its own. ` +
          `Raise it to ${enough}.`
      );
    } else if (pathAt(n - 1) <= lowerAtOrBelow) {
      const fewer =
        n - 1 === 1
          ? `run whole (${pathAt(1).toFixed(2)}s on its serial path)`
          : `at ${n - 1} one slice (${pathAt(n - 1).toFixed(2)}s)`;
      problems.push(
        `${name}: sliced ${n} ways at ${weight}s, but ${fewer} ` +
          `already sits within ${bound}x the heaviest other serial task (${floor.toFixed(0)}s, so ` +
          `${limit.toFixed(2)}s) with more than its ${band} band to spare (${lowerAtOrBelow.toFixed(2)}s). ` +
          `${n - 1 === 1 ? 'Retire the entry' : `Lower it to ${n - 1}`}: ` +
          'a slice count a smaller one could replace is one no pin can hold.'
      );
    }
  }
  return { problems, judged };
}

// What a run was predicted to spend on a package it just ran. A shard runs
// exactly one slice of a file-sharded package -- the slices are placed in
// distinct bins, asserted in main() -- so the prediction to compare a measured
// window against is the dataset's whole-package entry divided by the slice
// count. Charging a slice the whole package's entry would read as a ~n x
// under-run and, worse, dilute a real overshoot elsewhere on the same shard
// into a ratio that stays under the bound.
//
// `sliceCount` is passed in by `--check-drift` from what the SUMMARY says the
// run actually was, not from FILE_SHARDED_PACKAGES. The two agree on a Test Core
// shard, and only the observed one is right anywhere else: a developer running
// the suite locally runs the CLI whole, and charging that whole run a half-sized
// prediction would report a 2x drift that is purely this function's arithmetic.
// The config remains the default for callers with no run in hand.
export function predictedSecondsFor(name, timings, sliceCount = sliceCountFor(name)) {
  return timings.packages[name] / sliceCount;
}

// Where a `packages.items[].path` actually points.
//
// The document has two writers -- `turbo ls`, which emits repo-relative paths,
// and `--union-into` in check-cross-package-test-inputs.mjs -- so the base this
// resolves against must be stated, not inherited. `process.cwd()` is the base
// you get by saying nothing, and it is the one base that can be wrong: CI runs
// this from the repo root, so a relative entry happens to land on the right
// directory, and the day something runs it from anywhere else countTestFiles()
// reads nothing, returns 0, and the partitioner absorbs the zero without
// complaint. Measured before this was pinned -- same document, same tree, cwd
// `/`: `shard 1/1: 1/1 packages, weight 0`. That failure mode is not a red
// step, it is a shard matrix that quietly stops balancing.
//
// `path.resolve` is also the reason this stays correct for both conventions:
// given an already-absolute entry it returns that entry unchanged, so an old
// document written by the previous absolute-path union step still resolves to
// the same directory it always did.
export function packageDir(itemPath) {
  return path.resolve(REPO_ROOT, itemPath);
}

const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', '.turbo', '.next']);

export function countTestFiles(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0; // package path missing locally -- weight 0, still assigned
  }
  let n = 0;
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) n += countTestFiles(path.join(dir, e.name));
    } else if (TEST_FILE.test(e.name)) {
      n++;
    }
  }
  return n;
}

// The measured dataset, read once. Absent or unreadable is a REFUSAL, not a
// fallback to the old file-count weighting: a partitioner that silently
// reverted to the proxy would re-open #10472's imbalance while every step
// stayed green, which is precisely the failure class this file is built
// against. A missing dataset is a five-second fix; an invisible re-imbalance
// cost a 14.7-minute critical path for as long as nobody measured it.
let timingsCache = null;
export function loadTimings(timingsPath = TIMINGS_PATH) {
  if (timingsCache && timingsCache.path === timingsPath) return timingsCache.value;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(timingsPath, 'utf8'));
  } catch (cause) {
    throw new Error(
      `${timingsPath}: the measured per-package test durations could not be read (${cause.message}). ` +
        'Regenerate with scripts/measure-test-shard-timings.mjs -- see its header for the two ' +
        'refresh paths. Refusing to shard on an unmeasured weight.'
    );
  }
  const packages = parsed?.packages;
  const rate = parsed?.secondsPerTestFileFallback;
  if (!packages || typeof packages !== 'object' || Array.isArray(packages)) {
    throw new Error(`${timingsPath}: expected {packages:{"<name>":<seconds>}} -- got ${JSON.stringify(packages)}`);
  }
  if (typeof rate !== 'number' || !(rate > 0)) {
    throw new Error(`${timingsPath}: secondsPerTestFileFallback must be a positive number, got ${JSON.stringify(rate)}`);
  }
  for (const [name, seconds] of Object.entries(packages)) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
      throw new Error(`${timingsPath}: ${name} is weighed ${JSON.stringify(seconds)}, which is not a duration`);
    }
  }
  const taskSeconds = taskSecondsOfDataset(parsed?.taskSeconds, packages, timingsPath);
  timingsCache = { path: timingsPath, value: { packages, rate, taskSeconds } };
  return timingsCache.value;
}

// One package's weight, in seconds, and the ONE place the measured/estimated
// distinction is made.
//
// A package the dataset has never seen -- a brand new one, or one added since
// the last refresh -- is ESTIMATED from its test-file count at the dataset's
// own median seconds-per-file, not dropped and not weighed zero. Zero is the
// dangerous answer here: it is a real weight for a package with no tests, so a
// weight-0 unmeasured package is indistinguishable from a correctly-empty one,
// and a new heavy suite would pile onto whichever bin happened to be lightest
// while reading as free. The estimate is the old proxy, used only where there
// is nothing better, and `report` counts how often that happens so a dataset
// drifting out of date is visible in the CI log rather than inferred later.
export function weighPackage(name, dir, timings) {
  if (Object.hasOwn(timings.packages, name)) {
    return { seconds: timings.packages[name], measured: true };
  }
  return { seconds: countTestFiles(dir) * timings.rate, measured: false };
}

// Turn `turbo ls` items into weighted items, and the ONLY path that decides
// what a package weighs in a real run.
//
// It is exported and factored out of main() for one reason: the self-test can
// then assert on the SAME code the shards run. The pins that only exercised
// partition() could not see a revert of the weight SOURCE -- partition is
// handed weights and respects them faithfully whatever they mean, so a main()
// that went back to passing test-file counts would satisfy every one of them
// while re-opening #10472 exactly. The end-to-end pin in selfTest() below
// calls THIS function, which is why it can tell duration from count.
//
// `weighed` carries each package's CONFIGURED slice count and its turbo task
// count; whether this run uses the slice count is planShards()' call, so main()
// hands `weighed` there. `weighted` is the configured expansion, kept for the
// callers that grade the map itself.
//
// `sliced` is the live map everywhere but the self-test (see sliceCountFor).
export function weighItems(items, excluded, timings, label = 'package list', sliced = FILE_SHARDED_PACKAGES) {
  const weighed = [];
  let estimated = 0;
  for (const it of items) {
    if (typeof it?.name !== 'string' || typeof it?.path !== 'string') {
      throw new Error(`${label}: package entry missing name/path: ${JSON.stringify(it)}`);
    }
    if (excluded.has(it.name)) continue;
    const dir = packageDir(it.path);
    const { seconds, measured } = weighPackage(it.name, dir, timings);
    if (!measured) estimated++;
    // The vitest file-count floor is checked HERE and only here, because this is
    // the one weighing path that knows where the package lives. `sliceCountFor`
    // throws rather than clamping -- see its header.
    const sliceCount = Object.hasOwn(sliced, it.name)
      ? sliceCountFor(it.name, countTestFiles(dir), sliced)
      : 1;
    // The per-task row rides only on a MEASURED package: an estimated one has
    // no measurement to split, and serialFloorOf() falls back for it.
    const row = measured ? timings.taskSeconds?.[it.name] : undefined;
    weighed.push({
      name: it.name,
      weight: seconds,
      sliceCount,
      tasks: testTaskCount(readManifest(dir)),
      ...(row ? { taskSeconds: row } : {}),
    });
  }
  return { weighed, weighted: expandSlices(weighed), estimated, packages: weighed.length };
}

// A package directory's manifest, or null where there is none to read -- the
// same missing-locally case countTestFiles() weighs as 0 and still assigns.
function readManifest(dir) {
  try {
    return JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
}

// LPT greedy: heaviest package into the currently lightest bin. Deterministic:
// input order never matters because both the package sort and the bin choice
// break ties explicitly (by name / by lowest bin index). An item weighs its
// packedWeight(): its test seconds, plus the declaration closure on the one
// slice charged it (DECLARATION_READER_SLICES). An item that `rideWith`s that
// slice goes into the slice's bin, straight after it (DECLARATION_READER_PACKAGES);
// a rider whose slice is not in `items` is placed like any other item.
export function partition(items, shardCount) {
  const present = new Set(items.map((i) => i.name));
  const rides = (it) => it.rideWith !== undefined && present.has(it.rideWith);
  const byWeight = (a, b) => packedWeight(b) - packedWeight(a) || a.name.localeCompare(b.name, 'en');
  const sorted = items.filter((i) => !rides(i)).sort(byWeight);
  const riders = items.filter(rides).sort(byWeight);
  const bins = Array.from({ length: shardCount }, () => ({ total: 0, names: [] }));
  const put = (it, at) => {
    bins[at].names.push(it.name);
    bins[at].total += packedWeight(it);
  };
  for (const it of sorted) {
    let best = 0;
    for (let i = 1; i < bins.length; i++) {
      if (bins[i].total < bins[best].total) best = i;
    }
    put(it, best);
    for (const r of riders) if (r.rideWith === it.name) put(r, best);
  }
  return bins;
}

// ── THE WHOLE-PACKAGE LEG IS CAPPED, AND TWO SUITES NEVER SHARE IT (#25870) ──
//
// A shard runs its whole packages four at a time, so a heavy whole leg is not
// only a long step: every test in it runs beside three other suites, and the
// tests with a per-test wall budget feel that. #25968 placed bins by a wall
// model, moved the whole packages off the slice shards, and left four shards
// at ~2141s of whole-package seconds each, with `@objectstack/objectql` and
// `@objectstack/plugin-security` on one of them. Full merge_group Test Core
// builds then went red 5 times in 27 (0 in 19 before), every red a
// load-sensitive test: objectql hook-run-as on cold import, plugin-security
// shipped-sets past its 5s budget, and the cli hook-timeout CONTROL. #26077
// reverted it; the 10 full queue builds after the revert were green. Pins 2-3c
// grade bin SUMS and slice counts, and 2141s passed every one of them.
//
// So two facts are held on the committed dataset's full list, as CI splits it:
//
//   WHOLE_LEG_CAP_SECONDS  no shard's whole-package sum (its slices excluded)
//                          exceeds 1868s -- the heaviest whole leg the queue
//                          has run green: shard 7/8 of the plain-sum layout on
//                          the 2026-10-23 dataset (8 shards at a 1866s mean),
//                          0 red in 19 full builds before #25968 and 10 after
//                          #26077. 2141s is what went red. ⛔ Raising this
//                          number needs a merge-queue red-rate reading at the
//                          new figure, not a balance figure: the shard wall
//                          model cannot see co-run contention.
//   LOAD_SENSITIVE_APART   these packages are never whole on the same shard.
//                          They are the two whose tests went red under load in
//                          #26074; the third red was a CLI slice, which runs
//                          alone after its shard's whole leg.
//
// When a refresh grows the whole legs past the cap, the remedy is a wider
// matrix or a finer slice, never a denser shard.
export const WHOLE_LEG_CAP_SECONDS = 1868;
// 95% of it: where pin 3f calls the committed dataset's whole legs too near the
// cap, and so also as far as the memory repair may fill one. Held to the cap
// alone, the repair itself took a leg past this line on 107 of 210 copies of
// the dataset with every duration moved by up to 5%, and placement by seconds on
// none (#39940), so a timings refresh would have gone red for a wider matrix.
export const WHOLE_LEG_NEAR_CAP_SECONDS = 0.95 * WHOLE_LEG_CAP_SECONDS;
export const LOAD_SENSITIVE_APART = Object.freeze(['@objectstack/objectql', '@objectstack/plugin-security']);

// `items` carry the weights the bins were filled from (planShards()' items).
// A member of `apart` that is in no bin is a problem too: a pin on a pair the
// split no longer carries would hold by testing nothing.
export function wholeLegProblems(bins, items, { cap = WHOLE_LEG_CAP_SECONDS, apart = LOAD_SENSITIVE_APART } = {}) {
  const weight = new Map(items.map((i) => [i.name, i.weight]));
  const wholes = bins.map((b) => b.names.filter((n) => !parseShardItem(n).slice));
  const sums = wholes.map((names) => names.reduce((sum, n) => sum + (weight.get(n) ?? 0), 0));
  const problems = [];
  sums.forEach((sum, i) => {
    if (sum > cap) {
      problems.push(
        `shard ${i + 1}/${bins.length} carries ${sum.toFixed(0)}s of whole packages, past the ${cap}s cap ` +
          `(${wholes[i].length} packages run four at a time beside each other)`
      );
    }
  });
  const shardOf = new Map();
  for (const name of apart) {
    const at = wholes.findIndex((names) => names.includes(name));
    if (at === -1) {
      problems.push(`${name} is not a whole package in this split, so the pair it belongs to is not graded -- re-derive LOAD_SENSITIVE_APART`);
      continue;
    }
    const other = shardOf.get(at);
    if (other) problems.push(`${other} and ${name} share shard ${at + 1}/${bins.length}`);
    else shardOf.set(at, name);
  }
  return { sums, problems };
}

// The one summary statistic #10472's acceptance criterion is written in.
// `floor` is the heaviest single package: sharding is BY PACKAGE, so no split
// at any shard count can put max below it, and comparing it to the mean says
// whether the bound is even reachable before anyone tries to reach it.
export function balanceOf(bins, items = null) {
  const totals = bins.map((b) => b.total);
  const sum = totals.reduce((a, b) => a + b, 0);
  const mean = sum / bins.length;
  const max = Math.max(...totals);
  const floor = items ? Math.max(0, ...items.map((i) => i.weight)) : null;
  return { totals, sum, mean, max, min: Math.min(...totals), ratio: mean === 0 ? 1 : max / mean, floor };
}

// ── THE DENSITY CAP: NO SHARD CARRIES MORE THAN THE SPLIT PROVEN GREEN (#22075) ─
//
// A shard runs its whole packages four at a time, and each package's window
// stretches with how much else shares the runner. The dataset's windows were
// measured on shards carrying about the density the whole-package split gives
// the full list, so a split that packs MORE predicted windows onto a shard
// predicts windows the runner will not deliver. Measured, both sides:
//
//   whole-package split, ~1772s per shard   drift step <= 1.21x on full runs
//     (main push 37888117205, Test Core (6/6): 2136.1s measured vs 1766.1s)
//   #22415's split, ~2641s on three shards  drift step 1.52-1.62x, RED, on 5 of
//     7 full runs (main push 37894048074, Test Core (6/6): 3992.4s vs 2467.1s;
//     objectql 1.91x, plugin-security 1.82x, rest 1.70x on that one shard)
//
// So the cap is the densest bin of the WHOLE-package split of the committed
// dataset's full list -- the split this partitioner computed before any slicing
// (partition() of the unsliced items, exactly as it ran before #22075), at the
// run's shard count -- and it is DERIVED here on every call, never typed: a
// dataset refresh moves it with the windows it is a statement about. On today's
// dataset it is 1772.65s (bins 1771/1773/1772/1772/1772/1771s).
//
// ⛔ Density is never traded for balance. planShards() takes a slicing only
// when the sliced split keeps every shard within this cap, and the self-test
// pins the committed dataset's full list, split as CI splits it, within it --
// both judged with the declaration-closure allowance below (closureAllowance())
// when the split carries the reader slice, and with no allowance otherwise.
//
// `packages` is whole-package `{name, weight}`, CI's exclusions already applied.
export function densityCap(packages, shardCount = SHARD_COUNT) {
  const whole = packages.map((p) => ({ name: p.name, weight: p.weight }));
  return balanceOf(partition(whole, shardCount)).max;
}

// The cap for a real run: the dataset's full list minus the packages the
// caller excludes (`--exclude`, the same flag ci.yml hands this script), at
// the run's own shard count.
export function densityCapOf(timings, excluded, shardCount) {
  const packages = Object.entries(timings.packages)
    .filter(([name]) => !excluded.has(name))
    .map(([name, weight]) => ({ name, weight }));
  return densityCap(packages, shardCount);
}

// LPT can overshoot the cap by a second or two on a near-full list, purely by
// where its last small items fall: on today's dataset the CLI cut 2 or 4 ways
// lands its densest bin at 1773.23s / 1773.16s against the 1772.65s cap, while
// 3 lands at 1772.63s. A cap that a refresh could breach by that noise would
// stop the full list slicing on roughly every other refresh, so a sliced split
// that overshoots is REPAIRED rather than refused: whole packages (never a
// slice, so the slices stay spread) move or swap out of the densest bin while
// that strictly lowers it, until every bin is within the cap or no move helps.
//
// Deterministic (candidates in bin and item order, the first strictly best
// kept), and it terminates: every accepted move lowers the sum of squared bin
// totals. A split already within the cap comes back unchanged.
//
// ⛔ A whole package that rides with the declaration-reading slice (`rideWith`,
// DECLARATION_READER_PACKAGES) stays put like the slice itself: moved off, it
// would take declarations to a second shard, which then builds the closure the
// slice pin exists to build once.
export function refineToCap(bins, items, cap) {
  const weightOf = new Map(items.map((i) => [i.name, i.weight]));
  const present = new Set(items.map((i) => i.name));
  const fixed = new Set(
    items.filter((i) => i.slice || (i.rideWith !== undefined && present.has(i.rideWith))).map((i) => i.name)
  );
  const movable = (name) => !fixed.has(name);
  const out = bins.map((b) => ({ total: b.total, names: [...b.names] }));
  const EPSILON = 1e-9;
  for (let step = 0; step < 10_000; step++) {
    let h = 0;
    for (let i = 1; i < out.length; i++) if (out[i].total > out[h].total) h = i;
    if (out[h].total <= cap) break;
    let best = null;
    const consider = (newMax, to, give, take) => {
      if (newMax < out[h].total - EPSILON && (best === null || newMax < best.newMax - EPSILON)) {
        best = { newMax, to, give, take };
      }
    };
    for (const give of out[h].names) {
      if (!movable(give)) continue;
      const w = weightOf.get(give);
      for (let to = 0; to < out.length; to++) {
        if (to === h) continue;
        consider(Math.max(out[h].total - w, out[to].total + w), to, give, null);
        for (const take of out[to].names) {
          if (!movable(take)) continue;
          const d = w - weightOf.get(take);
          if (d > 0) consider(Math.max(out[h].total - d, out[to].total + d), to, give, take);
        }
      }
    }
    if (best === null) break;
    const { to, give, take } = best;
    out[h].names.splice(out[h].names.indexOf(give), 1);
    out[h].total -= weightOf.get(give);
    out[to].names.push(give);
    out[to].total += weightOf.get(give);
    if (take !== null) {
      out[to].names.splice(out[to].names.indexOf(take), 1);
      out[to].total -= weightOf.get(take);
      out[h].names.push(take);
      out[h].total += weightOf.get(take);
    }
  }
  return out;
}

// ── THE CAP'S DECLARATION-CLOSURE ALLOWANCE (ruling record 6596963071) ─────
//
// The reader slice's closure charge (DECLARATION_CLOSURE_CHARGE_SECONDS) is
// packing weight, and LPT spends it by moving that much whole-package work off
// the reader slice's shard onto the others. The density cap above is the densest
// bin of a split that carries no such charge, so when that split is balanced --
// the sliced package sits below the mean, and the cap IS the mean -- no split
// carrying the charge can come back within it, at any slice count: the charge
// alone lifts the other shards by about charge / (shards - 1). Measured on the
// 2026-11-02 refresh at 8 shards (the CLI 1432.04s, the mean 1455.81s): the
// cap read 1455.81s, and the CLI cut 2, 3 and 4 ways put its densest shard at
// 1552.68s / 1552.77s / 1552.63s, so the full list ran the CLI whole, a 1432s
// serial task, against ~500-570s on every other shard. On every dataset before
// it the cap was the CLI's own whole bin, which no slicing approaches, so the
// charge and the cap had never met.
//
// So a candidate split that CARRIES the reader slice is judged against the cap
// plus that displacement: DECLARATION_CLOSURE_CHARGE_SECONDS / (shardCount - 1),
// 111.86s at 8 shards, 87.00s at 10 (#34710), 71.18s at 12 (#36646). It is the
// charge's own arithmetic -- the density the closure pin already chose to
// move -- and nothing else: a split with no reader slice (the package whole, a
// run without it, a document that states its own slicing) is judged against
// the bare cap, and a split denser than the cap plus the charge's share is
// still refused, by name (renderSliceDecision()). A one-shard run displaces
// nothing and is allowed nothing.
export function closureAllowance(items, shardCount) {
  return shardCount > 1 && items.some((i) => i.closure !== undefined)
    ? DECLARATION_CLOSURE_CHARGE_SECONDS / (shardCount - 1)
    : 0;
}

// ── A SLICE'S SHARD CARRIES NO WHOLE LEG WHILE THE OTHERS HAVE ROOM (#36646) ──
//
// partition() places a slice at its plain weight, so every bin comes out with
// the same SUM -- and a slice shard's sum is not its wall. Its whole packages
// run first, four at a time, and the slice runs after them as a serial leg of
// its own (ci.yml, "Run this shard's tests"), so its tests step reads close to
// wholeSum / WHOLE_LEG_WALL_DIVISOR + slice, while a shard with no slice reads
// its whole leg alone. Measured on the 12 full-plan merge_group Test Core runs
// sampled 2026-11-25..28 at ten shards (os-dev-report 7232799392 on #36646):
// the slice shards' whole leg read p50 287 s and their slice leg p50 887 s, a
// tests step of p50 1016 s against 722 s on the whole-only shards, and the
// slowest shard of a full run was a slice shard. On the 2026-11-23 dataset the
// plain-sum split left 870 s and 869 s of whole packages on two slice shards.
//
// So a split that carries a slice is placed by MODELLED WALL, wallOfBin():
//
//   1. the slice items first, heaviest first, each into the bin of least
//      modelled wall that holds no slice of the same package (ties to the
//      lowest index) -- with the riders of the reader slice beside it, as in
//      partition();
//   2. then the whole packages, heaviest first, each into the bin of least
//      modelled wall among the bins it FITS: its whole leg stays within
//      WHOLE_LEG_CAP_SECONDS and it does not join the other member of
//      LOAD_SENSITIVE_APART. A package that fits no bin goes to the bin of
//      least modelled wall that keeps the pair apart, and then to the least
//      of all; pin 3d grades the committed dataset's split against both.
//
// A bin with no slice has wall wholeSum / divisor, so among those step 2 is
// LPT on sums, as before; a bin with a slice starts a slice ahead, so a whole
// package lands on one only once every slice-free bin it fits is heavier in
// wall. ⛔ This is NOT #25968's wall-model placement, reverted by #26077: that
// one moved the whole packages off the slice shards with no cap and left four
// shards at ~2141 s of whole packages; here the cap bounds every whole leg
// first, and the matrix width is what makes the slice-free bins roomy (the
// SHARD_COUNT docblock's twelve and fourteen). A split with no slice is the plain LPT split
// it always was, byte for byte; the density-cap repair (refineToCap) still
// runs after either placement.
export function wallOfBin(bin, weightOf, divisor = WHOLE_LEG_WALL_DIVISOR) {
  let whole = 0;
  let serial = 0;
  for (const name of bin.names) {
    const it = weightOf.get(name);
    if (it.slice) serial += it.weight + (it.closure ?? 0) / divisor;
    else whole += it.weight;
  }
  return whole / divisor + serial;
}

export function placeByWall(
  items,
  shardCount,
  { legCap = WHOLE_LEG_CAP_SECONDS, apart = LOAD_SENSITIVE_APART, divisor = WHOLE_LEG_WALL_DIVISOR } = {}
) {
  const present = new Set(items.map((i) => i.name));
  const byName = new Map(items.map((i) => [i.name, i]));
  const rides = (it) => it.rideWith !== undefined && present.has(it.rideWith);
  const byWeight = (a, b) => packedWeight(b) - packedWeight(a) || a.name.localeCompare(b.name, 'en');
  const riders = items.filter(rides).sort(byWeight);
  const slices = items.filter((i) => i.slice && !rides(i)).sort(byWeight);
  const wholes = items.filter((i) => !i.slice && !rides(i)).sort(byWeight);
  const bins = Array.from({ length: shardCount }, () => ({ total: 0, names: [], whole: 0, pkgs: new Set(), wall: 0 }));
  const put = (it, at) => {
    const bin = bins[at];
    bin.names.push(it.name);
    bin.total += packedWeight(it);
    if (it.slice) bin.pkgs.add(it.pkg);
    else bin.whole += it.weight;
    bin.wall = wallOfBin(bin, byName, divisor);
  };
  const least = (candidates) => {
    let best = -1;
    for (const i of candidates) if (best === -1 || bins[i].wall < bins[best].wall) best = i;
    return best;
  };
  const all = bins.map((_, i) => i);
  const placeWithRiders = (it, at) => {
    put(it, at);
    for (const r of riders) if (r.rideWith === it.name) put(r, at);
  };
  for (const it of slices) {
    const spread = all.filter((i) => !bins[i].pkgs.has(it.pkg));
    placeWithRiders(it, least(spread.length > 0 ? spread : all));
  }
  const apartOf = (it) => (apart.includes(it.name) ? apart.filter((n) => n !== it.name) : []);
  for (const it of wholes) {
    const others = apartOf(it);
    const keepsApart = all.filter((i) => !others.some((n) => bins[i].names.includes(n)));
    const fits = keepsApart.filter((i) => bins[i].whole + it.weight <= legCap);
    placeWithRiders(it, least(fits.length > 0 ? fits : keepsApart.length > 0 ? keepsApart : all));
  }
  return bins.map(({ total, names }) => ({ total, names }));
}

// The split placement by seconds gives: a split with no slice is partition(),
// the plain LPT split it always was, byte for byte; a split that carries one is
// placeByWall(), then refineToCap() against the density cap.
export function placeBySeconds(items, shardCount, cap = Infinity) {
  if (!items.some((i) => i.slice)) return partition(items, shardCount);
  const bins = placeByWall(items, shardCount);
  return Number.isFinite(cap) ? refineToCap(bins, items, cap) : bins;
}

// The split a run actually runs: placement by seconds, then the memory repair
// (refineToMemory(), #39940), which only touches a split whose suites could hold
// more than one runner has. The repair is bounded by the split it starts from --
// its slowest modelled wall and, where it is finite, the density cap -- so
// memory is never bought with a slower run.
export function placeItems(items, shardCount, cap = Infinity, { peaks = SUITE_PEAK_GB } = {}) {
  const bins = placeBySeconds(items, shardCount, cap);
  const byName = new Map(items.map((i) => [i.name, i]));
  return refineToMemory(bins, items, {
    peaks,
    densest: cap,
    slowest: Math.max(...bins.map((b) => wallOfBin(b, byName))) * WHOLE_LEG_WALL_DIVISOR,
    legCap: WHOLE_LEG_NEAR_CAP_SECONDS,
    apart: LOAD_SENSITIVE_APART,
  });
}

// ── WHETHER THIS RUN SLICES: THE RUN'S OWN PACKAGE LIST (#22075) ─────────────
//
// FILE_SHARDED_PACKAGES says how many slices a package is cut into; this says
// whether THIS run cuts it. A pull_request or merge_group run splits its
// affected set, not the dataset, so the question is asked of the run's own
// packages, in three halves:
//
//   NEEDED      the package, whole, is the run's serial floor on its own: its
//               heaviest task is past `bound` x the heaviest serial task of
//               every OTHER package in the run (past that one, slicing cannot
//               lower the run's floor, because that one becomes it);
//   SPREADS     its slices land on distinct shards at this run's shard count,
//               which is what makes them run in parallel at all;
//   WITHIN CAP  the sliced split keeps every shard within the density cap
//               (densityCap), plus closureAllowance() when the split carries
//               the reader slice, repaired by refineToCap() where LPT
//               overshoots; the final placement is repaired against the same.
//
// All three => sliced at the configured count. Any one fails => whole, and the
// decision says which. Packages are decided in name order, each against the
// decisions already made. Returns the items, the split main() runs (placed the
// way the decision was judged) and one decision per configured package present
// in the run, which main() prints.
export function planShards(
  weighed,
  shardCount,
  { bound = MAX_SHARD_OVER_MEAN, cap = Infinity, readers = DECLARATION_READERS } = {}
) {
  const chosen = new Map(weighed.map((p) => [p.name, 1]));
  const expandWith = (name, n) =>
    expandSlices(
      weighed.map((p) => ({ ...p, sliceCount: p.name === name ? n : chosen.get(p.name) })),
      readers
    );
  const decisions = [];
  const configured = weighed
    .filter((p) => (p.sliceCount ?? 1) > 1)
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
  for (const pkg of configured) {
    const wholeItems = expandWith(pkg.name, 1);
    const own = serialFloorOf(wholeItems.find((i) => i.pkg === pkg.name));
    const otherFloor = Math.max(0, ...wholeItems.filter((i) => i.pkg !== pkg.name).map(serialFloorOf));
    const target = bound * otherFloor;
    const needed = own > target;
    let spreads = false;
    let densest = null;
    let allowance = 0;
    if (needed) {
      const candidate = expandWith(pkg.name, pkg.sliceCount);
      allowance = closureAllowance(candidate, shardCount);
      const bins = placeItems(candidate, shardCount, cap + allowance);
      try {
        assertSlicesSpread(bins);
        spreads = true;
      } catch {
        spreads = false;
      }
      densest = Math.max(...bins.map((b) => b.total));
    }
    const withinCap = densest !== null && densest <= cap + allowance;
    const count = needed && spreads && withinCap ? pkg.sliceCount : 1;
    chosen.set(pkg.name, count);
    decisions.push({ name: pkg.name, configured: pkg.sliceCount, count, needed, spreads, withinCap, own, target, densest, cap, allowance });
  }
  const items = expandSlices(weighed.map((p) => ({ ...p, sliceCount: chosen.get(p.name) })), readers);
  return { items, bins: placeItems(items, shardCount, cap + closureAllowance(items, shardCount)), decisions };
}

// One line per decision, for the shard log: what the run chose and why. The
// declaration-closure allowance is named whenever it was part of the verdict --
// a refusal past it, or a slicing only it admitted -- and left out when the bare
// cap already decided, so the line never claims a cap the split did not meet.
export function renderSliceDecision(d) {
  const floor = `whole ${d.own.toFixed(0)}s against ${d.target.toFixed(0)}s, ${MAX_SHARD_OVER_MEAN}x the heaviest other serial task`;
  const capText = Number.isFinite(d.cap) ? `${d.cap.toFixed(2)}s density cap` : 'no density cap';
  const allowed =
    Number.isFinite(d.cap) && (d.allowance ?? 0) > 0 ? ` plus its ${d.allowance.toFixed(2)}s declaration-closure allowance` : '';
  let why;
  if (!d.needed) why = `not the run's floor: ${floor}`;
  else if (!d.spreads) why = `${floor}, but ${d.configured} slices cannot spread across this run's shards`;
  else if (!d.withinCap) why = `${floor}, but sliced the densest shard would carry ${d.densest.toFixed(2)}s, past the ${capText}${allowed}`;
  else why = `${floor}; densest shard ${d.densest.toFixed(2)}s, within the ${capText}${d.densest > d.cap ? allowed : ''}`;
  return `${d.name}: ${d.count > 1 ? `sliced x${d.count}` : 'whole'} (${why})`;
}

// Compare what a shard was PREDICTED to cost against what it actually cost.
//
// The comparison is over the INTERSECTION of two sets, and both restrictions
// are load-bearing:
//
//   - a package measured on this shard but absent from the dataset contributes
//     to NEITHER total. Its weight came from the test-file-count estimate in
//     weighPackage(), so calling the estimate wrong would red on a brand-new
//     package rather than on a rotted dataset entry. It is named in
//     `unpredicted` instead, because a shard full of estimates is its own
//     (quieter) signal that a refresh is due.
//   - a package in the dataset but not in this summary contributes to neither
//     either. A shard runs a subset -- of the six bins, and on a pull_request
//     of `turbo ls --affected` on top of that -- so charging a shard for
//     packages it never ran would make the ratio a function of the diff.
//
// Cache hits and failed suites never reach here: the measurements come from
// samplesFromSummary(), which drops both. That is deliberate reuse rather than
// a second reader -- the generator's ~0s-for-a-replayed-suite hazard is the
// same hazard here, pointing the other way (a cached shard would read as
// enormously FASTER than predicted and quietly vouch for a rotted dataset).
// `sliced` is the live map everywhere but the self-test (see sliceCountFor); it
// only answers for a package the caller observed nothing about.
export function driftReport(
  measured,
  timings,
  factor = MAX_MEASURED_OVER_PREDICTED,
  observedSlices = null,
  sliced = FILE_SHARDED_PACKAGES
) {
  const rows = [];
  const unpredicted = [];
  let predictedTotal = 0;
  let measuredTotal = 0;
  for (const [name, seconds] of measured) {
    if (!Object.hasOwn(timings.packages, name)) {
      unpredicted.push(name);
      continue;
    }
    // Through predictedSecondsFor, never the raw dataset entry: a shard that
    // ran one SLICE of a file-sharded package was predicted one slice's cost.
    // When the caller observed the run's own slice spec, that wins over the
    // configured one -- `observedSlices` present but silent about a package
    // means the summaries show it running WHOLE, which is a fact about the run.
    const predicted = observedSlices
      ? predictedSecondsFor(name, timings, observedSlices.get(name)?.count ?? 1)
      : predictedSecondsFor(name, timings, sliceCountFor(name, null, sliced));
    predictedTotal += predicted;
    measuredTotal += seconds;
    rows.push({ name, predicted, measured: seconds, overshoot: seconds - predicted });
  }
  unpredicted.sort((a, b) => a.localeCompare(b, 'en'));
  // Sorted by ABSOLUTE overshoot, not by ratio: the reader of a red verdict
  // wants the package that cost the shard its minutes, and a 0.1s package that
  // came in at 5x its 0.02s entry is noise wearing the biggest ratio.
  rows.sort((a, b) => b.overshoot - a.overshoot || a.name.localeCompare(b.name, 'en'));
  // `predictedTotal > 0` is the guard against a verdict of Infinity, which is
  // what a shard carrying only zero-weight entries would otherwise produce --
  // a red naming no cause. Zero measured packages is the same state and reads
  // the same way: NOT MEASURED is not a pass, and it is not a failure either.
  const measurable = rows.length > 0 && predictedTotal > 0;
  const ratio = measurable ? measuredTotal / predictedTotal : null;
  const drifted = measurable && ratio > factor;
  return {
    rows,
    unpredicted,
    predictedTotal,
    measuredTotal,
    ratio,
    measurable,
    drifted,
    // The warning BAND, exclusive of the red: a drifted shard is reported by
    // the red alone, so one shard never carries two verdicts. Strict `>` like
    // the red, so a reading exactly at WARN_MEASURED_OVER_PREDICTED is green.
    warned: measurable && !drifted && ratio > WARN_MEASURED_OVER_PREDICTED,
  };
}

// The four verdicts `--check-drift` can print, rendered without printing them,
// so the self-test can read what a runner will receive. `out` is stdout, where
// the runner parses workflow commands; the annotation is the warning tier's
// ONLY effect, so it is pinned here rather than trusted to the caller.
//
// A workflow-command message is one line: `%`, CR and LF are escaped the way
// the runner un-escapes them, so a package name or label can never end the
// annotation early or start a second command.
export function escapeWorkflowCommandMessage(text) {
  return String(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

//
// `event` is the run's (ci.yml passes `$GITHUB_EVENT_NAME`) and is named in the
// mode line. On every event a DRIFT prints its text, becomes one `::warning::`
// annotation, and exits 0 (see "TIMING IS A READING"); a missing event is
// refused before any verdict is rendered.
export function renderDriftVerdict(report, label, event) {
  timingGateMode(event);
  const skipped =
    report.unpredicted.length === 0
      ? ''
      : ` ${report.unpredicted.length} package(s) carry no dataset entry and were excluded ` +
        `(estimated, not predicted): ${report.unpredicted.join(', ')}.`;

  if (!report.measurable) {
    return {
      verdict: 'NOT MEASURED',
      exitCode: 0,
      out: [],
      err: [
        `shard-timing-drift: NOT MEASURED -- ${label} finished no test task that was both a cache ` +
          'MISS and carried a dataset entry, so this run says nothing about whether ' +
          `scripts/test-shard-timings.json is still true.${skipped}`,
      ],
    };
  }

  const head =
    `${report.measuredTotal.toFixed(1)}s measured vs ${report.predictedTotal.toFixed(1)}s predicted ` +
    `across ${report.rows.length} package(s) = ${report.ratio.toFixed(2)}x ` +
    `(warning past ${WARN_MEASURED_OVER_PREDICTED}x, DRIFT past ${MAX_MEASURED_OVER_PREDICTED}x)`;
  const ratioOf = (r) => (r.predicted > 0 ? `${(r.measured / r.predicted).toFixed(2)}x, ` : '');
  const worst = report.rows
    .slice(0, 5)
    .map(
      (r) =>
        `    ${r.name}: predicted ${r.predicted.toFixed(1)}s, measured ${r.measured.toFixed(1)}s ` +
        `(${ratioOf(r)}${r.overshoot >= 0 ? '+' : ''}${r.overshoot.toFixed(1)}s)`
    )
    .join('\n');
  const note = `\n  ${timingModeNote(event)}.`;

  if (report.drifted) {
    const text =
      `shard-timing-drift: DRIFT -- ${label}, ${head}.${skipped}\n` +
      '  Heaviest overshoots:\n' +
      `${worst}\n` +
      '  scripts/test-shard-timings.json no longer describes this workspace, so the shard split\n' +
      '  is balancing a quantity that is not the runtime. Refresh it -- see\n' +
      '  scripts/measure-test-shard-timings.mjs for the two refresh paths -- and ⛔ do NOT\n' +
      '  hand-edit the dataset or raise this bound to absorb the gap. Expect the refresh to red\n' +
      "  this script's own balance pins if a single suite has outgrown the acceptance bound:\n" +
      '  that is those pins working, and the remedy they name is splitting that suite below\n' +
      `  package granularity, never a different shard count.${note}`;
    const top = report.rows[0];
    return {
      verdict: 'DRIFT',
      exitCode: 0,
      out: [
        `::warning title=Test Core shard timing drift::${escapeWorkflowCommandMessage(
          `${label}: ${head}, past the drift bound. Heaviest overshoot: ${top.name}, predicted ` +
            `${top.predicted.toFixed(1)}s, measured ${top.measured.toFixed(1)}s. Report only, on every event ` +
            `(this is a \`${event}\` run): a shard's wall measures the run's load as much as the dataset, so ` +
            'this is a reading, not a failure. Refresh scripts/test-shard-timings.json ' +
            '(see scripts/measure-test-shard-timings.mjs).'
        )}`,
      ],
      err: [text],
    };
  }

  if (report.warned) {
    const top = report.rows[0];
    return {
      verdict: 'WARN',
      exitCode: 0,
      out: [
        `::warning title=Test Core shard timing drift::${escapeWorkflowCommandMessage(
          `${label}: ${head}. Heaviest overshoot: ${top.name}, predicted ${top.predicted.toFixed(1)}s, ` +
            `measured ${top.measured.toFixed(1)}s. scripts/test-shard-timings.json is drifting from the ` +
            'runtime; refresh it before it reaches the drift bound (see scripts/measure-test-shard-timings.mjs). ' +
            'Not a failure: this step stays green on every event.'
        )}`,
      ],
      err: [`shard-timing-drift: WARN -- ${label}, ${head}.${skipped}\n  Heaviest overshoots:\n${worst}${note}`],
    };
  }

  return {
    verdict: 'OK',
    exitCode: 0,
    out: [],
    err: [`shard-timing-drift: OK -- ${label}, ${head}.${skipped}${note}`],
  };
}

// Reads the package list out of a `turbo ls --output=json` payload, asserting
// two independent properties. They fail for different reasons and both are
// loud, because the failure this whole file guards against is the quiet one --
// a shard that tested nothing and went green.
//
//   SHAPE -- `packages.items` must be an array. `turbo ls` is experimental, so
//            an upgrade that renames or restructures this becomes a red step
//            naming the cause rather than an empty shard.
//   SIZE  -- when the payload carries turbo's own `packages.count`, it must
//            equal `items.length`. turbo never breaks this itself (measured on
//            2.10.10: the bare, `--filter` and `--affected` forms all agree),
//            so a payload that DOES has been hand-mutated or truncated between
//            turbo and here and is not trustworthy about how many packages
//            this shard is meant to see. There is exactly one such mutator in
//            this repo -- `--union-into` in check-cross-package-test-inputs.mjs,
//            which appends the cross-package scans the dependency graph cannot
//            reach -- and it maintains `count`. This assertion is what makes
//            that a checked fact instead of a convention: it wrote a `count: 0`
//            document alongside two items for as long as nobody looked.
//
// A payload carrying NO `count` is accepted on purpose. The field is redundant
// with the array, so its ABSENCE cannot mis-shard anything, while its
// DISAGREEMENT can; requiring it would turn a turbo upgrade that merely dropped
// a field nobody reads into a red Test Core on every PR. Note this is a
// redundancy check, not lenient parsing -- a `count` that is present and wrong
// is rejected, never repaired.
export function readPackageItems(parsed, listPath) {
  const items = parsed?.packages?.items;
  if (!Array.isArray(items)) {
    throw new Error(
      `${listPath}: expected \`turbo ls --output=json\` shape {packages:{items:[...]}} -- ` +
        'did an experimental-command upgrade change the output?'
    );
  }
  const count = parsed.packages.count;
  if (count !== undefined && count !== items.length) {
    throw new Error(
      `${listPath}: packages.count is ${JSON.stringify(count)} but packages.items holds ` +
        `${items.length} -- the payload contradicts itself about its own size, so it has ` +
        'been hand-mutated or truncated since `turbo ls` wrote it. Refusing to shard it.'
    );
  }
  return items;
}

// ── A DOCUMENT MAY STATE ITS OWN SLICING: `sliceAcrossShards` ────────────────
//
// FILE_SHARDED_PACKAGES is Test Core's map: its count is derived against Test
// Core's six shards and its queue-tier dataset (pin 3c), and the timing
// generator decodes Test Core's slices against it. A run that is NOT Test Core,
// with a shard count of its own, states its slicing in the document it hands
// this script instead:
//
//   { "packages": { "count": 1, "items": [...] }, "sliceAcrossShards": ["@objectstack/cli"] }
//
// Each named package is cut into as many slices as the run has shards -- the N
// of the run's own `--shard k/N`, less the shards `ownShard` reserves (below)
// -- and FILE_SHARDED_PACKAGES does not apply to that run at all: the document states the run's slicing in full. planShards()
// still decides every named package per run (NEEDED / SPREADS / WITHIN CAP) and
// weighItems() still enforces the vitest file floor, so a named package that
// cannot be cut runs whole or is refused, never cut into slices vitest cannot
// run.
//
// The one writer today is `scripts/nightly-tiers.mjs --packages`, for the
// nightly tiers (test-nightly-tiers.yml), whose heavy tier-owning package must
// land one slice on every shard it shares or the shards past the first run
// nothing. Why
// the count is the run's N and never a number carried here or a borrowed map:
// while the nightly read Test Core's map it lost its second shard twice, with
// no step red either time. 9ff74285 retired the CLI's entry, and from the next
// night the second shard ran nothing while the first carried the whole e2e
// tier (one slice each ran 1196s / 1168s on 2026-10-01; from 2026-10-04 the
// one shard's test step ran 2361-2615s on seven of eight green nights).
// 59194834 brought the entry back at 3, which cannot spread over two shards,
// so the CLI stayed whole until the first shard was killed at its 45-minute
// limit. A count derived from the run's own N cannot drift from the matrix
// that runs it.
//
// `turbo ls` never writes this key, so a Test Core document reads `null` here
// and its run slices by FILE_SHARDED_PACKAGES byte for byte as before. Present,
// the key is asserted loudly -- an array of distinct package names, each one an
// item of the same document -- because a name that matches no item would slice
// nothing while reading as configured.
export const SLICE_ACROSS_SHARDS_KEY = 'sliceAcrossShards';

export function readSliceAcrossShards(parsed, items, listPath) {
  if (parsed === null || typeof parsed !== 'object' || !Object.hasOwn(parsed, SLICE_ACROSS_SHARDS_KEY)) {
    return null;
  }
  const names = parsed[SLICE_ACROSS_SHARDS_KEY];
  if (!Array.isArray(names) || names.some((n) => typeof n !== 'string' || n === '')) {
    throw new Error(
      `${listPath}: ${SLICE_ACROSS_SHARDS_KEY} must be an array of package names, got ` +
        `${JSON.stringify(names)}. Refusing to shard on a slicing nobody can read.`
    );
  }
  const listed = new Set(items.map((it) => it?.name));
  const seen = new Set();
  for (const name of names) {
    if (seen.has(name)) {
      throw new Error(`${listPath}: ${SLICE_ACROSS_SHARDS_KEY} names ${name} twice. Refusing to shard.`);
    }
    if (!listed.has(name)) {
      throw new Error(
        `${listPath}: ${SLICE_ACROSS_SHARDS_KEY} names ${name}, which packages.items does not list -- ` +
          'a slicing that matches no package slices nothing. Refusing to shard.'
      );
    }
    seen.add(name);
  }
  return names;
}

// The run's slice map from the document's names: N ways each, where N is the
// run's shard count. A one-shard run cuts nothing -- every package runs whole on
// the one shard there is.
export function sliceMapForRun(names, shardCount) {
  if (shardCount < 2) return Object.freeze({});
  return Object.freeze(Object.fromEntries(names.map((name) => [name, shardCount])));
}

// ── A DOCUMENT MAY RESERVE A SHARD: `ownShard` ───────────────────────────────
//
//   { ..., "sliceAcrossShards": ["@objectstack/cli"], "ownShard": ["@objectstack/example-showcase"] }
//
// Each package `ownShard` names runs whole, ALONE, on a shard of its own -- the
// last shards of the run, in the document's order -- and every other item is
// planned over the shards left: N - k of them, so a `sliceAcrossShards` package
// is cut N - k ways, not N. The reservation is the document's word, never a
// weight: it is for a package whose shard pays a cost no weight here models.
// The one writer is `scripts/nightly-tiers.mjs --packages`, for the showcase
// browser smoke, whose shard also builds the Console SPA and installs Chromium
// (test-nightly-tiers.yml, "Prepare the showcase browser smoke") and builds the
// example's own closure. Measured on run 41277375892 shard 1 (2026-11-01): that
// preparation took 9m39s, and the shard was killed at its 45-minute limit while
// still building the showcase's closure after its CLI slice's 33m13s leg -- a
// cost its 48s queue-tier weight puts at nothing. Placed by weight it lands
// beside the first CLI slice at every shard count (LPT breaks the tie by name).
//
// Asserted loudly, as `sliceAcrossShards` is: an array of distinct names, each
// listed by the document, none also named by `sliceAcrossShards` (a package is
// cut or kept alone, never both), and fewer than the run's shards, so at least
// one shard is left for everything else. A reserved package that the run then
// excludes or drops is refused in planRun(): its shard would run nothing.
export const OWN_SHARD_KEY = 'ownShard';

export function readOwnShard(parsed, items, listPath, acrossShards, shardCount) {
  if (parsed === null || typeof parsed !== 'object' || !Object.hasOwn(parsed, OWN_SHARD_KEY)) return [];
  const names = parsed[OWN_SHARD_KEY];
  if (!Array.isArray(names) || names.some((n) => typeof n !== 'string' || n === '')) {
    throw new Error(
      `${listPath}: ${OWN_SHARD_KEY} must be an array of package names, got ${JSON.stringify(names)}. ` +
        'Refusing to shard on a reservation nobody can read.'
    );
  }
  const listed = new Set(items.map((it) => it?.name));
  const seen = new Set();
  for (const name of names) {
    if (seen.has(name)) throw new Error(`${listPath}: ${OWN_SHARD_KEY} names ${name} twice. Refusing to shard.`);
    if (!listed.has(name)) {
      throw new Error(
        `${listPath}: ${OWN_SHARD_KEY} names ${name}, which packages.items does not list -- ` +
          'a shard reserved for no package runs nothing. Refusing to shard.'
      );
    }
    if (acrossShards !== null && acrossShards.includes(name)) {
      throw new Error(
        `${listPath}: ${name} is named by both ${OWN_SHARD_KEY} and ${SLICE_ACROSS_SHARDS_KEY} -- ` +
          'a package is cut across shards or kept alone on one, never both. Refusing to shard.'
      );
    }
    seen.add(name);
  }
  if (names.length > 0 && names.length >= shardCount) {
    throw new Error(
      `${listPath}: ${OWN_SHARD_KEY} reserves ${names.length} shard(s) of a ${shardCount}-shard run, ` +
        'leaving none for the other packages. Raise the run\'s shard count. Refusing to shard.'
    );
  }
  return names;
}

// ── THE `ui/` TREE IS TEST UI'S, NOT TEST CORE'S (#25697) ──────────────────
//
// Once objectui's tree sits under `ui/` (objectstack#25677) its packages are
// workspace members, so `turbo ls` lists them and every Test Core shard would
// receive some. They have their own matrix in ci.yml (Test UI), and Test Core
// cannot run them: its closure builds under OS_SKIP_DTS, and the ui packages
// compile against built declarations (TS7016), while the ui ROOT package's
// `test` script is objectui's whole-suite vitest -- measured on the verification
// branch, shard 1 ran it for 38 minutes. So members whose directory is `ui` or
// under it are dropped from the document here, BY PATH: the `ui/` tree is the
// unit the import defined, and a scope test (`@object-ui/*`) would miss the
// root package, which carries another name. A document with no `ui/` member
// comes back unchanged, so today's split is byte-identical.
//
// The segment is spelled bare: a literal with no path separator is no
// dispatch-gates watch hint, so this declares no `ui/**` population.
const UI_TREE = 'ui';

export function inUiTree(itemPath) {
  return itemPath === UI_TREE || itemPath.startsWith(`${UI_TREE}/`);
}

// `turbo ls` writes repo-relative paths and an older union writer absolute ones
// (packageDir() above), so the test runs on the path relative to the repo. An
// entry with no string path is kept: weighItems() refuses it, naming it.
export function withoutUiTree(items) {
  const underUi = (it) =>
    typeof it?.path === 'string' && inUiTree(path.relative(REPO_ROOT, packageDir(it.path)).split(path.sep).join('/'));
  const kept = items.filter((it) => !underUi(it));
  return { kept, dropped: items.length - kept.length };
}

// The split a real run computes, and the ONE path that computes it: main() runs
// it and prints the result, and the self-test drives the same function on the
// nightly's live document, so a pin on it cannot be a pin on a second copy of
// main()'s logic. Its steps run in main()'s historical order -- the document's
// shape, then the dataset, the weights, the density cap and the plan -- so a run
// that refuses still refuses with the same message it always did.
export function planRun(parsed, listPath, shardCount, { excluded = new Set(), timings = null } = {}) {
  const listed = readPackageItems(parsed, listPath);
  const acrossShards = readSliceAcrossShards(parsed, listed, listPath);
  const ownShard = readOwnShard(parsed, listed, listPath, acrossShards, shardCount);
  const { kept: items, dropped: uiTree } = withoutUiTree(listed);
  const dataset = timings ?? loadTimings();
  // Everything but the `ownShard` packages is planned over the shards they
  // leave; with no reservation that is the whole run, as before.
  const sharedCount = shardCount - ownShard.length;
  const own = new Set(ownShard);
  const sliced = acrossShards === null ? FILE_SHARDED_PACKAGES : sliceMapForRun(acrossShards, sharedCount);
  const { weighed: all, estimated, packages } = weighItems(items, excluded, dataset, listPath, sliced);
  const weighed = all.filter((p) => !own.has(p.name));
  // The cap is the whole-package split of the dataset's full list, not of this
  // run's list (densityCap): the density proven green is a fact about the
  // dataset, and the run's own list is what is graded against it.
  const cap = densityCapOf(dataset, new Set([...excluded, ...own]), sharedCount);
  // A document that states its own slicing is no Test Core run, and its shards
  // skip no declarations (test-nightly-tiers.yml sets no OS_SKIP_DTS), so no
  // slice of it is charged the declaration closure and nothing rides with one.
  const readers = acrossShards === null ? DECLARATION_READERS : NO_DECLARATION_READERS;
  const { items: shared, bins: placed, decisions } = planShards(weighed, sharedCount, { cap, readers });
  const reserved = ownShard.map((name) => {
    const p = all.find((w) => w.name === name);
    if (!p) {
      throw new Error(
        `${listPath}: ${OWN_SHARD_KEY} reserves a shard for ${name}, which this run does not weigh ` +
          '(excluded, or under ui/) -- that shard would run nothing. Refusing to shard.'
      );
    }
    return { name, weight: p.weight, pkg: name, slice: null, tasks: p.tasks };
  });
  const weighted = [...shared, ...reserved];
  const bins = assertSlicesSpread([...placed, ...reserved.map((it) => ({ total: packedWeight(it), names: [it.name] }))]);
  return { bins, weighted, decisions, estimated, packages, cap, acrossShards, ownShard, uiTree };
}

// -- The self-test's own battery roster and floor (#13489) ------------------
//
// `--self-test` reaching its verdict used to be this self-test's ONLY success
// condition, so "every case held" and "the cases never ran" printed the same
// line. Closed the way PR #13487 validated on check-doc-authoring: what is
// pinned is the registered NAMES, not a number. Every section opens with
// `battery('<name>')`, every assertion is attributed to the battery most
// recently opened, and the floor requires the OPENED set to equal the DECLARED
// set with each battery at or above its own count.
//
// This file's assertions are bare `throw`s rather than calls to an assertion
// helper, so they are counted by the `check(() => { ... })` THUNK: the existing
// `if (...) throw ...` is carried into the thunk verbatim and the condition is
// never touched. Routing these through a boolean helper instead would mean
// inverting 36 failure conditions by hand, and a dropped `!` yields an
// assertion that still registers its case and still passes -- invisible to the
// very floor being installed here.
//
// The counts are a FLOOR, not an equality -- adding cases is ordinary work and
// must not red. A battery BELOW its floor means cases stopped running; the
// remedy is to find what stopped registering.
const SELF_TEST_BATTERIES = Object.freeze({
  'coverage + determinism': 2,
  'LPT balance bound': 1,
  'the two heaviest packages must not share a bin': 1,
  'degenerate inputs': 2,
  'payload assertions: the cross-writer count/items invariant': 9,
  'path resolution: the silent weight-0 cwd defect': 5,
  // 3 of these 25 are the end-to-end inversion pin, which runs only while the
  // dataset still carries both packages of its inversion pair. That guard is
  // silent today: drop either package in a timings refresh and the pin stops
  // testing anything. Flooring at the measured count makes that loud, and the
  // remedy is the one the pin itself names -- pick a new inversion pair from
  // the dataset -- never lowering this number.
  // 16 of these 33 are pins 3b and 3c, the file-level slicing's (#16173), and
  // every one of them runs unconditionally: 3c's fixtures and 3b's cut of the
  // heaviest package do not depend on what the live map slices. 4 of the 16 are
  // 3c's band fixtures (SLICE_COUNT_HYSTERESIS): 2 in-band passes, 2 refusals;
  // 4 hold its re-ground (#36646): two packages sliced together, both halves,
  // and a per-task row on another package and on the sliced one.
  'the balancing pins (#10472)': 33,
  // 1 grades the committed dataset's split; 4 are fixtures, both directions.
  'the whole-package leg cap and the load-sensitive pair (#25870)': 5,
  // 4 grade the committed dataset and the live tree, 1 drives planRun() on
  // both document shapes, 11 are fixtures (7 of the three spellings, 3 of the
  // placement, 1 of the cap repair).
  'the declaration-reading slice carries the closure (#25870)': 16,
  // 3 grade the committed dataset as CI splits it, 5 are fixtures.
  'a split that carries a slice is placed by wall (#36646)': 8,
  // 3 read the committed dataset, the peak table and ci.yml, 7 are fixtures.
  'no shard holds more suites at once than a runner has memory for (#39940)': 10,
  'predicted-vs-measured drift (#16173)': 9,
  'drift warning tier under the red (#16465)': 12,
  'file-level slice items (#16173)': 20,
  // 4 of these 15 read ci.yml's slice leg back: `test:repo` on exactly one slice (#36646).
  'file-level slices reach vitest through OS_TEST_SHARD (#19278)': 15,
  // 4 of these 22 are the declaration-closure allowance (ruling record
  // 6596963071): 1 unit, 3 on the frozen 2026-11-02 shape; 4 are the per-task
  // floors (#36646): the reader, NEEDED on a row, the load check, the live row.
  'density cap and the per-run slice decision (#22075)': 22,
  'the drift step reports on every event, `schedule` included, and refuses a missing event': 8,
  // The nightly tiers state their own slicing (`sliceAcrossShards`). 6 of these
  // 17 read the live tree: 3 read test-nightly-tiers.yml back (the matrix, the
  // invocation, the preparation step), and 3 drive the nightly's own document
  // at that workflow's shard count.
  'a document states its own slicing: the nightly tiers': 17,
  // 1 absent-key identity, 7 refusals, 2 placements, 1 control, 1 exclusion.
  'a document reserves a shard of its own: ownShard': 12,
  // Members under `ui/` are Test UI's: dropped by path, the rest unperturbed.
  'the `ui/` tree is Test UI\'s, not Test Core\'s (#25697)': 6,
});

// DELETING an entry silences that battery's floor exactly as effectively as
// zeroing it, so the roster's own size is pinned too.
const SELF_TEST_BATTERY_FLOOR = 20;

// The key an assertion is filed under when no battery is open. It is not a
// declared battery, so it reds by the same set difference rather than silently
// inflating whichever battery happened to run last.
const UNATTRIBUTED_BATTERY = '(no battery open)';

// Returned by `selfTest()` only after its verdict is printed. The dispatch
// refuses anything else: a `return` that leaves the function above that line
// prints nothing and still exits 0 — a self-test that never finished, reported
// as one that passed (#13798).
const SELF_TEST_VERDICT = 'partition-test-shards self-test reached its verdict';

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
  // The thunk every assertion in this body now runs inside. It COUNTS a case
  // and then runs the case unchanged: the `if (...) throw ...` inside each
  // thunk is the one that was already there, carried in verbatim modulo
  // indentation. Nothing inverts a condition, so the failure mode a boolean
  // helper would have introduced here -- a dropped `!`, an assertion that still
  // registers and still passes -- cannot arise. The throw still propagates:
  // this file fails fast on the FIRST broken assertion, as it always has.
  const check = (fn) => {
    registerCase();
    fn();
  };
  const mk = (name, weight) => ({ name, weight });
  // Coverage + determinism: every package lands in exactly one bin, and two
  // runs over differently-ordered input agree.
  battery('coverage + determinism');
  const items = [mk('e', 1), mk('a', 9), mk('c', 4), mk('b', 9), mk('d', 3)];
  const shuffled = [items[2], items[4], items[0], items[3], items[1]];
  const a = partition(items, 2);
  const b = partition(shuffled, 2);
  const flatA = a.flatMap((bin) => bin.names).sort();
  check(() => {
    if (flatA.join() !== 'a,b,c,d,e') throw new Error(`coverage: got ${flatA.join()}`);
  });
  check(() => {
    if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error('determinism: input order changed the split');
  });
  // LPT balance bound: bin spread never exceeds the heaviest single weight.
  battery('LPT balance bound');
  const totals = a.map((bin) => bin.total);
  check(() => {
    if (Math.max(...totals) - Math.min(...totals) > 9) throw new Error(`balance: totals ${totals}`);
  });
  // The two 9s must not share a bin.
  battery('the two heaviest packages must not share a bin');
  const binOfA = a.findIndex((bin) => bin.names.includes('a'));
  const binOfB = a.findIndex((bin) => bin.names.includes('b'));
  check(() => {
    if (binOfA === binOfB) throw new Error('balance: both heaviest packages in one bin');
  });
  // Degenerate inputs: empty list, more shards than packages.
  battery('degenerate inputs');
  const empty = partition([], 2);
  check(() => {
    if (empty.some((bin) => bin.names.length > 0)) throw new Error('empty input produced packages');
  });
  const sparse = partition([mk('only', 5)], 3);
  check(() => {
    if (sparse.flatMap((bin) => bin.names).join() !== 'only') throw new Error('sparse input lost the package');
  });

  // Payload assertions. The document reaching this script has two writers --
  // `turbo ls` and `--union-into` in check-cross-package-test-inputs.mjs -- so
  // "count agrees with items" is a cross-script invariant; this is its reading
  // half (the writing half is that script's own `--self-test`).
  battery('payload assertions: the cross-writer count/items invariant');
  const threw = (fn) => {
    try {
      fn();
      return false;
    } catch {
      return true;
    }
  };
  const doc = (packages) => ({ packageManager: 'pnpm9', packages });
  const two = [{ name: 'a', path: 'p' }, { name: 'b', path: 'q' }];
  check(() => {
    if (readPackageItems(doc({ count: 2, items: two }), 'f').length !== 2) throw new Error('payload: a consistent list was rejected');
  });
  check(() => {
    if (readPackageItems(doc({ items: two }), 'f').length !== 2) throw new Error('payload: a list with no count was rejected');
  });
  check(() => {
    if (readPackageItems(doc({ count: 0, items: [] }), 'f').length !== 0) throw new Error('payload: a legitimately empty list was rejected');
  });
  // The exact document `--union-into` used to write: two items, count still 0.
  check(() => {
    if (!threw(() => readPackageItems(doc({ count: 0, items: two }), 'f'))) throw new Error('payload: count 0 beside 2 items was accepted');
  });
  check(() => {
    if (!threw(() => readPackageItems(doc({ count: 3, items: two }), 'f'))) throw new Error('payload: an over-count was accepted');
  });
  check(() => {
    if (!threw(() => readPackageItems(doc({ count: '2', items: two }), 'f'))) throw new Error('payload: a non-numeric count was accepted');
  });
  check(() => {
    if (!threw(() => readPackageItems(doc({ count: 2 }), 'f'))) throw new Error('payload: a missing items array was accepted');
  });
  check(() => {
    if (!threw(() => readPackageItems(doc({ count: 0, items: {} }), 'f'))) throw new Error('payload: a non-array items was accepted');
  });
  check(() => {
    if (!threw(() => readPackageItems({}, 'f'))) throw new Error('payload: a document with no packages key was accepted');
  });

  // Path resolution. `it.path` reaches this script in two conventions and the
  // weight it produces must not depend on where the process happens to stand.
  // The cwd leg is the one that matters: it is the exact measurement that made
  // this a defect rather than a style question, and it fails SILENTLY (weight 0,
  // package still assigned) rather than loudly, so nothing but an assertion can
  // hold it.
  battery('path resolution: the silent weight-0 cwd defect');
  check(() => {
    if (packageDir('packages/spec') !== path.join(REPO_ROOT, 'packages', 'spec')) {
      throw new Error('path: a repo-relative entry did not resolve against the repo root');
    }
  });
  const absolute = path.join(REPO_ROOT, 'packages', 'spec');
  check(() => {
    if (packageDir(absolute) !== absolute) {
      throw new Error('path: an already-absolute entry was not left alone');
    }
  });
  const hereWeight = countTestFiles(packageDir('packages/spec'));
  check(() => {
    if (hereWeight === 0) throw new Error('path: fixture package `packages/spec` has no test files to weigh');
  });
  const cwdBefore = process.cwd();
  try {
    process.chdir(path.parse(REPO_ROOT).root);
    check(() => {
      if (packageDir('packages/spec') !== absolute) {
        throw new Error('path: resolution moved with the cwd');
      }
    });
    check(() => {
      if (countTestFiles(packageDir('packages/spec')) !== hereWeight) {
        throw new Error('path: weight changed with the cwd -- the silent weight-0 regression is back');
      }
    });
  } finally {
    process.chdir(cwdBefore);
  }

  // ── THE BALANCING PINS (#10472) ─────────────────────────────────────────
  //
  // Everything above pins that the split is a correct, deterministic, total
  // cover of its input. None of it noticed that the six bins it produced ran
  // 5.0/6.2/6.3/13.6/6.3/9.0 minutes, because a perfectly-balanced split of the
  // WRONG quantity satisfies every one of those assertions. These pin the
  // quantity and the outcome.
  battery('the balancing pins (#10472)');

  // 1. The weight is TIME, not file count -- stated as a case where the two
  //    answers DIFFER, which is the only kind of case that can catch a revert.
  //    Read the four items as four packages with the same test-file count, one
  //    of them 6x slower per file. Weighed by count they are four equal items,
  //    so any balanced split puts two in each bin and `slow` shares one.
  //    Weighed by time, `slow` outweighs the other three together and lands
  //    alone. Asserting it is alone asserts the weight is duration.
  const byTime = partition(
    [mk('slow', 600), mk('x', 100), mk('y', 100), mk('z', 100)],
    2
  );
  const slowBin = byTime.find((bin) => bin.names.includes('slow'));
  check(() => {
    if (slowBin.names.length !== 1) {
      throw new Error(`weight: the 600s package was co-scheduled with ${slowBin.names.join('+')} -- is the weight a count again?`);
    }
  });

  // 2. The committed dataset, split at the shard count CI actually uses, meets
  //    the acceptance bound. This is the pin that fails when a suite grows
  //    heavy enough to re-imbalance the matrix, and it fails on the PR that
  //    refreshes the timings rather than three weeks later in a queue build.
  const ciYml = readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  // The pin has to bin what CI actually bins, so the exclusions come from the
  // workflow rather than from a second list here. Without this the pin has a
  // live trap in it: @objectstack/dogfood is a ~7.5-minute suite that Test Core
  // never runs (the dedicated Dogfood job does), and the day someone refreshes
  // the dataset from a local run that forgot `--filter=!@objectstack/dogfood`,
  // the balance assertion would fail over a package no shard was ever going to
  // execute.
  const ciExcludes = new Set([...ciYml.matchAll(/--exclude\s+(@[\w./-]+)/g)].map((m) => m[1]));
  check(() => {
    if (ciExcludes.size === 0) throw new Error('ci.yml: no --exclude found for the partitioner invocation');
  });
  const timings = loadTimings();
  // Through planShards(), because that is the item list -- and the split -- CI
  // runs. Reading the dataset's packages straight into the pin would grade a
  // shape no shard runs: the CLI reaches the partitioner as file-level slices
  // whenever a run's own list makes it the floor (#22075), and a pin that still
  // weighs it whole would red on the change that slices it and go green on a
  // revert that removes the slicing. The task counts come from the workspace
  // manifests, as weighItems() reads them in a real run, and the density cap is
  // the one main() derives for a full run.
  const taskCounts = workspaceTestTaskCounts();
  const datasetPackages = Object.entries(timings.packages)
    .filter(([name]) => !ciExcludes.has(name))
    .map(([name, weight]) => ({
      ...mk(name, weight),
      tasks: taskCounts.get(name) ?? 1,
      ...(timings.taskSeconds[name] ? { taskSeconds: timings.taskSeconds[name] } : {}),
    }));
  const datasetCap = densityCap(datasetPackages);
  const datasetPlan = planShards(
    datasetPackages.map((p) => ({ ...p, sliceCount: sliceCountFor(p.name) })),
    SHARD_COUNT,
    { cap: datasetCap }
  );
  const datasetItems = datasetPlan.items;
  check(() => {
    if (datasetItems.length < 20) {
      throw new Error(`dataset: only ${datasetItems.length} package(s) measured -- that is not the workspace`);
    }
  });
  const real = datasetPlan.bins;
  const balance = balanceOf(real, datasetItems);
  check(() => {
    if (balance.ratio > MAX_SHARD_OVER_MEAN) {
      throw new Error(
        `balance: at ${SHARD_COUNT} shards the heaviest bin is ${balance.ratio.toFixed(2)}x the mean ` +
          `(${balance.max.toFixed(0)}s vs ${balance.mean.toFixed(0)}s), past the ${MAX_SHARD_OVER_MEAN}x bound. ` +
          'Bins: ' + balance.totals.map((t) => t.toFixed(0)).join('/') + 's.'
      );
    }
  });

  // 3. The bound is REACHABLE at this shard count -- the arithmetic #10472
  //    asked about when it floated 6 -> 8. No split can put the heaviest bin
  //    below the heaviest single package, so once that package exceeds
  //    1.3x the mean, raising the shard count cannot help and every further
  //    shard makes it worse by shrinking the mean. Pinning it here means the
  //    next person to reach for more shards gets the answer from a failing
  //    assertion naming the floor, not from a CI run that quietly misses the
  //    target.
  check(() => {
    if (balance.floor > MAX_SHARD_OVER_MEAN * balance.mean) {
      throw new Error(
        `balance: the heaviest single package is ${balance.floor.toFixed(0)}s against a ${balance.mean.toFixed(0)}s mean, ` +
          `so NO split at ${SHARD_COUNT} shards can meet ${MAX_SHARD_OVER_MEAN}x. Splitting that suite below package ` +
          'granularity, not a different shard count, is the only thing that moves this.'
      );
    }
  });

  // 3b. THE SLICES A SPLIT CARRIES ARE SPREAD (#16173). main() asserts it on
  //     every real run; the first case grades the committed dataset as CI
  //     splits it, and first proves that split carries a slice to look at. The
  //     second cuts the dataset's heaviest package in two and grades THAT split
  //     -- real weights, a real slice pair, whatever the map says.
  check(() => {
    if (!datasetItems.some((i) => i.slice)) {
      throw new Error(
        'slice spread: the committed dataset, split as CI splits it, carries no slice -- ' +
          (datasetPlan.decisions.map(renderSliceDecision).join('; ') || 'FILE_SHARDED_PACKAGES configures none')
      );
    }
    assertSlicesSpread(real);
  });
  const heaviest = datasetPackages.reduce((m, p) => (p.weight > m.weight ? p : m));
  const cutItems = expandSlices(datasetPackages.map((p) => ({ ...p, sliceCount: p === heaviest ? 2 : 1 })));
  check(() => {
    const cut = partition(cutItems, SHARD_COUNT);
    const halves = [1, 2].map((index) => formatShardItem(heaviest.name, { index, count: 2 }));
    const bins = halves.map((label) => cut.findIndex((bin) => bin.names.includes(label)));
    if (bins.includes(-1)) {
      throw new Error(`slice spread: cutting ${heaviest.name} in two produced no ${halves.join(' + ')} pair to grade`);
    }
    assertSlicesSpread(cut);
  });

  // 3c. THE SLICE COUNT IS DERIVED, NOT REMEMBERED (#16173, #22075). Pins 2
  //     and 3 grade bin sums, which read the same at every slice count -- so
  //     neither can fail because a count is too small or larger than needed,
  //     and a count nothing can fail on is how a slicing outlives its reason.
  //     sliceCountProblems() asks both halves of the serial-floor derivation
  //     (see FILE_SHARDED_PACKAGES) of the committed dataset for every entry:
  //     the count meets it, and n - 1 does not, each read through the
  //     SLICE_COUNT_HYSTERESIS band.
  //
  //     The fixtures after it hold every refusal sliceCountProblems() makes, in
  //     both directions, on numbers that do not move with a refresh.
  const derivation = sliceCountProblems(datasetPackages);
  check(() => {
    const expected = Object.keys(FILE_SHARDED_PACKAGES).length;
    if (derivation.problems.length > 0 || derivation.judged !== expected) {
      throw new Error(
        `slice derivation, committed dataset (${derivation.judged} of ${expected} sliced package(s) judged):\n` +
          derivation.problems.map((p) => `  - ${p}`).join('\n')
      );
    }
  });
  // One `big` package and ten 50s fillers: the heaviest other serial task is
  // 50s, so a slice must sit within 1.3 x 50 = 65s. big = 120: whole it is the
  // floor (120s), one 60s half is within 65s -- 2 is the smallest count. big =
  // 60: whole it already sits within 65s -- a package that is not the floor.
  const fixture = (big) => [mk('big', big), ...Array.from({ length: 10 }, (_, i) => mk(`filler${i}`, 50))];
  check(() => {
    const r = sliceCountProblems(fixture(120), { big: 2 });
    if (r.judged !== 1 || r.problems.length > 0) {
      throw new Error(
        `slice derivation: a count of 2 that 1 cannot replace was refused (judged ${r.judged}; ` +
          `${r.problems.join(' | ') || 'no problem named'})`
      );
    }
  });
  check(() => {
    const r = sliceCountProblems(fixture(60), { big: 2 });
    if (!r.problems.some((m) => m.includes('Retire the entry'))) {
      throw new Error('slice derivation: a package that is not the floor kept its slicing with no refusal');
    }
  });
  check(() => {
    const r = sliceCountProblems(fixture(120), { big: 3 });
    if (!r.problems.some((m) => m.includes('Lower it to 2'))) {
      throw new Error('slice derivation: a count of 3 where 2 meets the floor was accepted');
    }
  });
  check(() => {
    // Too FEW is a refusal too: 300s cut in two is 150s, still past 65s. 300/4 =
    // 75s is past it as well, 300/5 = 60s is not, so the remedy names 5.
    const r = sliceCountProblems(fixture(300), { big: 2 });
    if (!r.problems.some((m) => m.includes('Raise it to 5'))) {
      throw new Error(`slice derivation: a count whose slice is still the floor was accepted (${r.problems.join(' | ') || 'no problem named'})`);
    }
  });
  // The SLICE_COUNT_HYSTERESIS band on the same fixture: 5% of 65s puts RAISE
  // past 68.25s and LOWER at or under 61.75s. Each in-band pass is also run
  // with no band, where it must be refused -- otherwise it sits inside the bare
  // limit and proves nothing about the band. Each out-of-band refusal sits
  // within a second of the band's edge and must carry its measured slice.
  const withoutBand = (packages, sliced) => sliceCountProblems(packages, sliced, MAX_SHARD_OVER_MEAN, 0);
  check(() => {
    // RAISE side, in band: 134s in two is 67s, past 65s but within 68.25s.
    const r = sliceCountProblems(fixture(134), { big: 2 });
    const bare = withoutBand(fixture(134), { big: 2 });
    if (r.problems.length > 0 || !bare.problems.some((m) => m.includes('Raise it to 3'))) {
      throw new Error(
        `slice derivation: a count of 2 inside the RAISE band was not passed by the band alone ` +
          `(band: ${r.problems.join(' | ') || 'ok'}; bare: ${bare.problems.join(' | ') || 'ok'})`
      );
    }
  });
  check(() => {
    // LOWER side, in band: 125s in two is 62.5s, within 65s but above 61.75s.
    const r = sliceCountProblems(fixture(125), { big: 3 });
    const bare = withoutBand(fixture(125), { big: 3 });
    if (r.problems.length > 0 || !bare.problems.some((m) => m.includes('Lower it to 2'))) {
      throw new Error(
        `slice derivation: a count of 3 inside the LOWER band was not passed by the band alone ` +
          `(band: ${r.problems.join(' | ') || 'ok'}; bare: ${bare.problems.join(' | ') || 'ok'})`
      );
    }
  });
  check(() => {
    // RAISE side, past the band: 138s in two is 69s, past 68.25s.
    const r = sliceCountProblems(fixture(138), { big: 2 });
    if (!r.problems.some((m) => m.includes('Raise it to 3') && m.includes('one slice is 69.00s'))) {
      throw new Error(`slice derivation: a count of 2 past the RAISE band was accepted (${r.problems.join(' | ') || 'no problem named'})`);
    }
  });
  check(() => {
    // LOWER side, past the band: 122s in two is 61s, at or under 61.75s.
    const r = sliceCountProblems(fixture(122), { big: 3 });
    if (!r.problems.some((m) => m.includes('Lower it to 2') && m.includes('one slice (61.00s)'))) {
      throw new Error(`slice derivation: a count of 3 past the LOWER band was accepted (${r.problems.join(' | ') || 'no problem named'})`);
    }
  });
  check(() => {
    // The two-task half: a 100s package that runs as `test` + `test:repo` puts
    // 50s on the path, not 100s -- so beside it a 120s package IS the floor and
    // 2 is derived; read as one task, 120s would sit within 130s and retire.
    const pair = [mk('big', 120), { ...mk('pair', 100), tasks: 2 }];
    const asTwo = sliceCountProblems(pair, { big: 2 });
    const asOne = sliceCountProblems([mk('big', 120), mk('pair', 100)], { big: 2 });
    if (asTwo.problems.length > 0 || !asOne.problems.some((m) => m.includes('Retire the entry'))) {
      throw new Error(
        `slice derivation: a two-task package was not weighed as its half on the path ` +
          `(as two: ${asTwo.problems.join(' | ') || 'ok'}; as one: ${asOne.problems.join(' | ') || 'ok'})`
      );
    }
  });
  // RE-GROUNDED (#36646, ruling record 7511834794): the others are judged as
  // `sliced` configures them, and a whole package puts its heaviest task on the
  // path where its row exists. Two packages sliced together, `a` 300s and `b`
  // 200s, beside 50s fillers: judged as configured, each one's floor is the
  // other's 100s slice (limit 130s) and both counts hold. Judged whole -- the
  // pin before -- b's 200s would make a's 3 "Lower it to 2", and a's 300s would
  // retire b.
  const pairMap = () => [mk('a', 300), mk('b', 200), ...Array.from({ length: 10 }, (_, i) => mk(`filler${i}`, 50))];
  check(() => {
    const r = sliceCountProblems(pairMap(), { a: 3, b: 2 });
    if (r.judged !== 2 || r.problems.length > 0) {
      throw new Error(
        `slice derivation: two packages sliced together were not each judged against the other's slices ` +
          `(judged ${r.judged}; ${r.problems.join(' | ') || 'no problem named'})`
      );
    }
  });
  check(() => {
    // Still both halves: a at 4 beside b's 100s slices has an n - 1 slice of
    // 100s, at or under 123.5s, so 3 replaces it.
    const r = sliceCountProblems(pairMap(), { a: 4, b: 2 });
    if (!r.problems.some((m) => m.startsWith('a:') && m.includes('Lower it to 3')) || r.problems.some((m) => m.startsWith('b:'))) {
      throw new Error(`slice derivation: a two-package map lost its LOWER half (${r.problems.join(' | ') || 'no problem named'})`);
    }
  });
  check(() => {
    // An OTHER package's row: 100s as `test` 95s + `test:repo` 5s puts 95s on
    // the path (limit 123.5s), so a 110s package beside it is no floor and
    // retires; the even split read 50s there and kept it sliced.
    const row = { ...mk('pair', 100), tasks: 2, taskSeconds: { test: 95, 'test:repo': 5 } };
    const withRow = sliceCountProblems([mk('big', 110), row], { big: 2 });
    const evenSplit = sliceCountProblems([mk('big', 110), { ...mk('pair', 100), tasks: 2 }], { big: 2 });
    if (!withRow.problems.some((m) => m.includes('Retire the entry')) || evenSplit.problems.length > 0) {
      throw new Error(
        `slice derivation: another package's per-task row was not its floor ` +
          `(row: ${withRow.problems.join(' | ') || 'ok'}; even split: ${evenSplit.problems.join(' | ') || 'ok'})`
      );
    }
  });
  check(() => {
    // The package's OWN row, at n - 1 = 1: 120s as `test` 100s + `test:repo`
    // 20s puts 100s on the path whole, above the 61.75s LOWER edge, so 2 holds;
    // the even split read 60s whole and retired it.
    const own = { ...mk('big', 120), tasks: 2, taskSeconds: { test: 100, 'test:repo': 20 } };
    const withRow = sliceCountProblems(fixture(120).map((p) => (p.name === 'big' ? own : p)), { big: 2 });
    const evenSplit = sliceCountProblems(fixture(120).map((p) => (p.name === 'big' ? { ...mk('big', 120), tasks: 2 } : p)), { big: 2 });
    if (withRow.problems.length > 0 || !evenSplit.problems.some((m) => m.includes('Retire the entry') && m.includes('run whole (60.00s on its serial path)'))) {
      throw new Error(
        `slice derivation: a sliced package's own per-task row was not read at n - 1 = 1 ` +
          `(row: ${withRow.problems.join(' | ') || 'ok'}; even split: ${evenSplit.problems.join(' | ') || 'ok'})`
      );
    }
  });
  check(() => {
    const r = sliceCountProblems(fixture(300), { ghost: 2 });
    if (r.judged !== 0 || !r.problems.some((m) => m.includes('carries no weight'))) {
      throw new Error('slice derivation: an entry the dataset never measured was accepted');
    }
  });
  check(() => {
    const r = sliceCountProblems(fixture(300), { big: 1 });
    if (!r.problems.some((m) => m.includes('at least 2 ways'))) {
      throw new Error('slice derivation: an entry of fewer than 2 slices was accepted');
    }
  });

  // 4. The shard count is spelled in ci.yml beyond the matrix, and drift
  //    there is silent: a partitioner cutting six bins for a five-job matrix
  //    simply loses a sixth of the workspace, with every step green.
  //    SHARD_COUNT is the matrix itself (read above, through
  //    scripts/ci-shard-matrix.mjs, whose own self-test refuses an
  //    unreadable matrix), so what is left to read back is the two other
  //    spellings: the partitioner's `--shard N/M` and the attestation's
  //    `--total`.
  check(() => {
    if (!Number.isInteger(SHARD_COUNT) || SHARD_COUNT < 1) {
      throw new Error(`ci.yml: the Test Core matrix read as ${SHARD_COUNT} shards`);
    }
  });
  check(() => {
    if (!ciYml.includes(`--shard \${{ matrix.shard }}/${SHARD_COUNT}`)) {
      throw new Error(`ci.yml: the partitioner is not invoked with --shard <n>/${SHARD_COUNT}`);
    }
  });
  check(() => {
    if (!ciYml.includes(`--total ${SHARD_COUNT}`)) {
      throw new Error(`ci.yml: the shard attestation does not declare --total ${SHARD_COUNT}`);
    }
  });

  // 5. An unmeasured package is ESTIMATED, never silently free. A new package
  //    with real tests and no dataset entry must still carry weight, or the
  //    first shard to receive it absorbs it invisibly.
  const fakeTimings = { packages: { known: 42 }, rate: 2 };
  const specDir = packageDir('packages/spec');
  check(() => {
    if (weighPackage('known', specDir, fakeTimings).seconds !== 42) throw new Error('weight: a measured package was re-estimated');
  });
  check(() => {
    if (!weighPackage('known', specDir, fakeTimings).measured) throw new Error('weight: a measured package was not reported as measured');
  });
  const estimate = weighPackage('brand-new', specDir, fakeTimings);
  check(() => {
    if (estimate.measured) throw new Error('weight: an unmeasured package claimed to be measured');
  });
  check(() => {
    if (estimate.seconds !== hereWeight * 2) throw new Error(`weight: estimate was ${estimate.seconds}, expected ${hereWeight * 2}`);
  });
  check(() => {
    if (weighPackage('measured-empty', specDir, { packages: { 'measured-empty': 0 }, rate: 2 }).seconds !== 0) {
      throw new Error('weight: a package measured at 0s was re-estimated instead of trusted');
    }
  });

  // 6. END-TO-END: the weight a REAL RUN gives a REAL package is its measured
  //    duration, not its test-file count. Pins 1 and 5 each cover half of this
  //    and neither covers the join: pin 1 proves partition() respects the
  //    magnitudes it is handed, pin 5 proves weighPackage() reads the dataset
  //    -- but a main() that simply stopped calling weighPackage and passed
  //    countTestFiles again would keep both of them green while restoring
  //    #10472's imbalance in full. So this asserts through weighItems(), the
  //    single path main() weighs by.
  //
  //    The case is an INVERSION measured in this very dataset, which is what
  //    makes it able to fail: @objectstack/plugin-pinyin-search runs LONGER
  //    than @objectstack/sdui-parser out of FEWER test files (2 vs 13).
  //    Whichever quantity is in force decides the order, and the two answers
  //    are opposite -- so this assertion cannot be satisfied by both. The pair
  //    holds on both datasets this file has been graded against (14.40s vs
  //    1.62s measured 2026-08-24; 38.77s vs 4.54s in run 36380128221), ~8.5x
  //    apart each time. The pair before it (example-todo over core) flipped in
  //    that refresh, 35.30s vs 57.09s, which is why the first guard below reads
  //    the DATASET's order as well as the file counts: a flipped pair is a
  //    fixture to replace, not a weighing defect, and must not red as one.
  const invA = '@objectstack/plugin-pinyin-search';
  const invB = '@objectstack/sdui-parser';
  const invAPath = 'packages/plugins/plugin-pinyin-search';
  const invBPath = 'packages/sdui-parser';
  if (Object.hasOwn(timings.packages, invA) && Object.hasOwn(timings.packages, invB)) {
    const inv = weighItems(
      [
        { name: invA, path: invAPath },
        { name: invB, path: invBPath },
      ],
      new Set(),
      timings,
      'inversion pin'
    ).weighted;
    const [wA, wB] = [inv.find((i) => i.name === invA), inv.find((i) => i.name === invB)];
    const [fA, fB] = [countTestFiles(packageDir(invAPath)), countTestFiles(packageDir(invBPath))];
    // Guard the fixture itself: if the inversion ever stops being an inversion
    // (files rebalance, a suite is split), this pin silently stops testing
    // anything, so say so rather than passing vacuously.
    check(() => {
      if (!(fA < fB)) {
        throw new Error(
          `inversion pin: ${invA} no longer has fewer test files than ${invB} (${fA} vs ${fB}), ` +
            'so this case can no longer tell duration from count. Pick a new inversion pair from the dataset.'
        );
      }
    });
    check(() => {
      if (!(timings.packages[invA] > timings.packages[invB])) {
        throw new Error(
          `inversion pin: the dataset no longer measures ${invA} slower than ${invB} ` +
            `(${timings.packages[invA]}s vs ${timings.packages[invB]}s), so this case can no longer tell ` +
            'duration from count. Pick a new inversion pair from the dataset.'
        );
      }
    });
    check(() => {
      if (!(wA.weight > wB.weight)) {
        throw new Error(
          `weight: ${invA} weighed ${wA.weight} and ${invB} weighed ${wB.weight}, but ${invA} is the ` +
            `SLOWER suite (${timings.packages[invA]}s vs ${timings.packages[invB]}s) with FEWER test files ` +
            `(${fA} vs ${fB}). The run is weighing test-file count again -- that is #10472.`
        );
      }
    });
  }

  // 3d. THE WHOLE-PACKAGE LEG IS CAPPED AND THE LOAD-SENSITIVE PAIR IS APART
  //     (#25870) -- see WHOLE_LEG_CAP_SECONDS. The first case grades the
  //     committed dataset as CI splits it, and first proves the split carries
  //     whole-package seconds to grade; the fixtures hold each refusal.
  battery('the whole-package leg cap and the load-sensitive pair (#25870)');
  const wholeLeg = wholeLegProblems(real, datasetItems);
  check(() => {
    const wholeSeconds = datasetItems.filter((i) => !i.slice).reduce((sum, i) => sum + i.weight, 0);
    if (wholeSeconds === 0 || Math.abs(wholeLeg.sums.reduce((a, b) => a + b, 0) - wholeSeconds) > 1e-6) {
      throw new Error(`whole leg: the split's whole-package sums do not add up to the dataset's ${wholeSeconds}s`);
    }
    if (wholeLeg.problems.length > 0) {
      throw new Error(
        `whole leg, committed dataset at ${SHARD_COUNT} shards (sums ` +
          wholeLeg.sums.map((t) => t.toFixed(0)).join('/') + 's):\n' +
          wholeLeg.problems.map((p) => `  - ${p}`).join('\n')
      );
    }
  });
  // Two shards; `p` and `q` are the pair, 60s each. Split apart under a 100s cap
  // it holds; a slice is not whole-leg weight, so 50s of slice beside 60s holds.
  const legItems = [mk('p', 60), mk('q', 60), mk('r', 30), { ...mk('big 1/2', 50), slice: { index: 1, count: 2 } }];
  const leg = (names, opts) => wholeLegProblems(names.map((n) => ({ names: n, total: 0 })), legItems, { cap: 100, apart: ['p', 'q'], ...opts });
  check(() => {
    const r = leg([['p', 'r', 'big 1/2'], ['q']]);
    if (r.problems.length > 0) throw new Error(`whole leg: a split within the cap with the pair apart was refused: ${r.problems.join(' | ')}`);
  });
  check(() => {
    const r = leg([['p', 'q'], ['r']]);
    if (!r.problems.some((m) => m.includes('p and q share shard 1/2'))) {
      throw new Error(`whole leg: the load-sensitive pair on one shard was accepted (${r.problems.join(' | ') || 'no problem named'})`);
    }
  });
  check(() => {
    const r = leg([['p', 'r', 'big 1/2'], ['q']], { cap: 80 });
    if (!r.problems.some((m) => m.includes('shard 1/2 carries 90s of whole packages, past the 80s cap'))) {
      throw new Error(`whole leg: a shard past the cap was accepted (${r.problems.join(' | ') || 'no problem named'})`);
    }
  });
  check(() => {
    const r = leg([['p', 'r'], ['big 1/2']], { apart: ['p', 'gone'] });
    if (!r.problems.some((m) => m.includes('gone is not a whole package'))) {
      throw new Error('whole leg: a pair member missing from the split was graded as apart');
    }
  });

  // 3e. THE DECLARATION-READING SLICE CARRIES THE CLOSURE (#25870) -- see
  //     DECLARATION_READER_SLICES. The committed dataset as CI splits it first:
  //     one item is charged, it is the reader slice, the whole readers ride with
  //     it, and its shard carries less whole-package work than every other
  //     slice shard; then the three spellings of the index read back from the
  //     tree; then fixtures for each half, both directions.
  battery('the declaration-reading slice carries the closure (#25870)');
  const readerLabel = (name) =>
    formatShardItem(name, { index: DECLARATION_READER_SLICES[name], count: FILE_SHARDED_PACKAGES[name] });
  const binOf = (bins, label) => bins.findIndex((b) => b.names.includes(label));
  check(() => {
    const charged = datasetItems.filter((i) => i.closure !== undefined);
    const expected = Object.keys(DECLARATION_READER_SLICES).map(readerLabel);
    if (charged.map((i) => i.name).join('|') !== expected.join('|') ||
        charged.some((i) => i.closure !== DECLARATION_CLOSURE_CHARGE_SECONDS)) {
      throw new Error(
        `declaration closure: the committed dataset charged [${charged.map((i) => `${i.name} ${i.closure}s`).join(', ')}], ` +
          `expected [${expected.join(', ')}] at ${DECLARATION_CLOSURE_CHARGE_SECONDS}s`
      );
    }
  });
  check(() => {
    for (const name of Object.keys(DECLARATION_READER_SLICES)) {
      const at = binOf(real, readerLabel(name));
      for (const rider of DECLARATION_READER_PACKAGES.filter((p) => p !== name && datasetItems.some((i) => i.name === p))) {
        if (binOf(real, rider) !== at) {
          throw new Error(`declaration closure: ${rider} is on shard ${binOf(real, rider) + 1}, not with ${readerLabel(name)} on shard ${at + 1}`);
        }
      }
    }
  });
  // Placed by wall (placeByWall(), #36646), the reader slice's shard carries
  // its riders and no other whole package while the slice-free shards have
  // room, and its closure makes room for itself in the wall model: at a spill,
  // where whole packages must land on slice shards, they land on the other
  // slice shards first. The fixture in pin 3f holds the spill; this case holds
  // the committed dataset, where nothing spills.
  check(() => {
    for (const name of Object.keys(DECLARATION_READER_SLICES)) {
      const at = binOf(real, readerLabel(name));
      const strays = real[at].names.filter(
        (n) => !parseShardItem(n).slice && !DECLARATION_READER_PACKAGES.includes(n)
      );
      if (strays.length > 0) {
        throw new Error(
          `declaration closure: ${readerLabel(name)}'s shard carries ${wholeLeg.sums[at].toFixed(0)}s of whole packages, ` +
            `${strays.join(', ')} among them, beside its riders -- the closure it builds alone is not making room for itself`
        );
      }
    }
  });
  check(() => {
    const problems = declarationReaderProblems(ciYml);
    if (problems.length > 0) throw new Error(`declaration readers, live tree:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  });
  {
    const ciOk = "          DTS_READERS='a m'\n          DTS_READER_SLICE='1'\n";
    const cfgOk = 'const DECLARATION_READER_SLICE = 1;\nexport default { test: { sequence: { sequencer: DeclarationReaderSequencer } } };';
    const judge = (over) =>
      judgeDeclarationReaders({
        ciYml: ciOk,
        configSources: new Map([['a', cfgOk]]),
        slices: { a: 1 },
        packages: ['a', 'm'],
        sliced: { a: 4 },
        ...over,
      });
    const refused = (label, over, needle) =>
      check(() => {
        const r = judge(over);
        if (!r.some((m) => m.includes(needle))) {
          throw new Error(`declaration readers: ${label} was accepted (${r.join(' | ') || 'no problem named'})`);
        }
      });
    check(() => {
      const r = judge({});
      if (r.length > 0) throw new Error(`declaration readers: a consistent fixture was refused: ${r.join(' | ')}`);
    });
    refused('a ci.yml slice index that differs', { ciYml: ciOk.replace("'1'", "'2'") }, 'DTS_READER_SLICE says 2');
    refused('a ci.yml reader list missing a package', { ciYml: ciOk.replace("'a m'", "'a'") }, 'DTS_READERS is [a]');
    refused('a config pinning another slice', { configSources: new Map([['a', cfgOk.replace('= 1;', '= 2;')]]) }, 'slice 2');
    refused(
      'a config pin that only a comment spells',
      { configSources: new Map([['a', `// const DECLARATION_READER_SLICE = 1;\n${cfgOk.split('\n')[1]}`]]) },
      'slice (none)'
    );
    refused('a config without the sequencer', { configSources: new Map([['a', cfgOk.split('\n')[0]]]) }, 'does not install');
    refused('a sliced reader with no reader slice', { slices: {}, configSources: new Map() }, 'a: sliced 4 ways');
  }
  {
    // Two shards. `a` cut in two, its first half the reader slice, `m` a whole
    // reader. Charged, a 1/2's shard gives whole-package work to a 2/2's and
    // `m` rides with it; with no readers declared the halves split the wholes
    // evenly.
    const readers = { slices: { a: 1 }, packages: ['a', 'm'] };
    const pkgs = [
      { name: 'a', weight: 2000, sliceCount: 2 },
      mk('m', 50),
      mk('w1', 600),
      mk('w2', 600),
      mk('w3', 400),
      mk('w4', 400),
      mk('w5', 200),
      mk('w6', 200),
    ];
    const wholeOn = (bins, items, label) => {
      const w = new Map(items.map((i) => [i.name, i.weight]));
      return bins[binOf(bins, label)].names.filter((n) => !parseShardItem(n).slice).reduce((s, n) => s + w.get(n), 0);
    };
    const charged = expandSlices(pkgs, readers);
    const chargedBins = partition(charged, 2);
    const plain = expandSlices(pkgs, NO_DECLARATION_READERS);
    const plainBins = partition(plain, 2);
    check(() => {
      if (binOf(chargedBins, 'm') !== binOf(chargedBins, 'a 1/2')) {
        throw new Error(`declaration closure: the whole reader did not ride with the reader slice: ${JSON.stringify(chargedBins)}`);
      }
    });
    check(() => {
      const [one, two] = ['a 1/2', 'a 2/2'].map((l) => wholeOn(chargedBins, charged, l));
      const [p1, p2] = ['a 1/2', 'a 2/2'].map((l) => wholeOn(plainBins, plain, l));
      if (!(two - one >= 500) || !(Math.abs(p1 - p2) <= 100)) {
        throw new Error(
          `declaration closure: whole work beside a 1/2 / a 2/2 is ${one}/${two}s charged and ${p1}/${p2}s plain -- ` +
            'the charge is not moving whole packages off the reader slice\'s shard'
        );
      }
    });
    check(() => {
      // No reader slice in the run (the package whole): nothing is charged,
      // nothing rides, and the split is the plain one, byte for byte.
      const whole = pkgs.map((p) => ({ ...p, sliceCount: 1 }));
      const items = expandSlices(whole, readers);
      if (items.some((i) => i.closure !== undefined || i.rideWith !== undefined) ||
          JSON.stringify(partition(items, 2)) !== JSON.stringify(partition(expandSlices(whole, NO_DECLARATION_READERS), 2))) {
        throw new Error('declaration closure: a run with no reader slice was charged or re-placed');
      }
    });
    check(() => {
      // The cap repair moves whole packages off the densest bin; the whole
      // reader riding with the reader slice is not one it may move. Here moving
      // `m` would strictly lower the 800s bin (to 600s / 500s), so only the
      // rider rule keeps it beside `a 1/2`.
      const items = [
        { name: 'a 1/2', weight: 500, pkg: 'a', slice: { index: 1, count: 2 }, tasks: 1 },
        { name: 'a 2/2', weight: 300, pkg: 'a', slice: { index: 2, count: 2 }, tasks: 1 },
        { name: 'm', weight: 300, pkg: 'm', slice: null, tasks: 1, rideWith: 'a 1/2' },
      ];
      const bins = [
        { total: 800, names: ['a 1/2', 'm'] },
        { total: 300, names: ['a 2/2'] },
      ];
      const out = refineToCap(bins, items, 600);
      if (binOf(out, 'm') !== binOf(out, 'a 1/2')) {
        throw new Error(`declaration closure: the cap repair moved the whole reader off the reader slice's shard: ${JSON.stringify(out)}`);
      }
    });
  }
  check(() => {
    // Through planRun(), the function main() runs: a Test Core document charges
    // the CLI's reader slice and seats metadata beside it; a document that
    // states its own slicing (the nightly's) charges nothing.
    const items = [
      { name: '@objectstack/cli', path: 'packages/cli' },
      { name: '@objectstack/metadata', path: 'packages/metadata' },
    ];
    const core = planRun({ packages: { count: 2, items } }, 'test core fixture', SHARD_COUNT, { timings });
    const nightly = planRun(
      { packages: { count: 2, items }, [SLICE_ACROSS_SHARDS_KEY]: ['@objectstack/cli'] },
      'nightly fixture',
      2,
      { timings }
    );
    const label = readerLabel('@objectstack/cli');
    if (binOf(core.bins, '@objectstack/metadata') !== binOf(core.bins, label) ||
        !core.weighted.some((i) => i.name === label && i.closure === DECLARATION_CLOSURE_CHARGE_SECONDS)) {
      throw new Error(`declaration closure: a Test Core document split as [${core.bins.map((b) => b.names.join(',')).join(' | ')}]`);
    }
    if (nightly.weighted.some((i) => i.closure !== undefined || i.rideWith !== undefined)) {
      throw new Error('declaration closure: a document that states its own slicing was charged the declaration closure');
    }
  });

  // 3f. A SPLIT THAT CARRIES A SLICE IS PLACED BY WALL (#36646) -- see
  //     placeByWall(). The committed dataset as CI splits it first: no slice
  //     shard carries a whole package beyond the reader slice's riders, its
  //     modelled wall beats the plain-sum split of the same items, and no
  //     whole leg comes near the cap (#25968's density); then fixtures for the
  //     spill order, the pair, the spread and the no-slice identity.
  battery('a split that carries a slice is placed by wall (#36646)');
  const wallOf = (bins, items) => {
    const byName = new Map(items.map((i) => [i.name, i]));
    return bins.map((b) => wallOfBin(b, byName));
  };
  check(() => {
    const strays = real.flatMap((b, i) =>
      b.names.some((n) => parseShardItem(n).slice)
        ? b.names.filter((n) => !parseShardItem(n).slice && !DECLARATION_READER_PACKAGES.includes(n)).map((n) => `${n} on shard ${i + 1}`)
        : []
    );
    if (strays.length > 0) {
      throw new Error(
        `wall placement: the committed dataset at ${SHARD_COUNT} shards puts whole packages beside a slice (${strays.join(', ')}) ` +
          `while slice-free shards have room under the ${WHOLE_LEG_CAP_SECONDS}s cap -- the slice shard then runs that ` +
          'whole leg before its serial slice and sets the Test Core wall'
      );
    }
  });
  check(() => {
    // The reader slice's shard is the heaviest in both splits (its closure is
    // 270s of serial wall), so the gain is read on the OTHER slice shards: their
    // heaviest wall falls, and the split's heaviest does not rise.
    const plainBins = partition(datasetItems, SHARD_COUNT);
    const otherSliceWall = (bins) => {
      const walls = wallOf(bins, datasetItems);
      return Math.max(0, ...bins.map((b, i) => (b.names.some((n) => parseShardItem(n).slice && !datasetItems.find((it) => it.name === n).closure) ? walls[i] : 0)));
    };
    const [placed, plain] = [otherSliceWall(real), otherSliceWall(plainBins)];
    const [placedMax, plainMax] = [Math.max(...wallOf(real, datasetItems)), Math.max(...wallOf(plainBins, datasetItems))];
    if (!(placed < plain) || placedMax > plainMax) {
      throw new Error(
        `wall placement: the non-reader slice shards' heaviest modelled wall is ${placed.toFixed(0)}s against the plain-sum ` +
          `split's ${plain.toFixed(0)}s, and the split's heaviest ${placedMax.toFixed(0)}s against ${plainMax.toFixed(0)}s`
      );
    }
  });
  // Not the cap: 95% of it, WHOLE_LEG_NEAR_CAP_SECONDS. #25968 went red with whole legs at the
  // cap's neighbourhood; a refresh that brings this split there asks for a
  // wider matrix or a finer slice (the WHOLE_LEG_CAP_SECONDS rule), and this
  // case says so before the queue does.
  check(() => {
    const near = wholeLeg.sums.map((s, i) => ({ s, i })).filter(({ s }) => s >= WHOLE_LEG_NEAR_CAP_SECONDS);
    if (near.length > 0) {
      throw new Error(
        `wall placement: at ${SHARD_COUNT} shards ${near.length} whole leg(s) sit within 5% of the ${WHOLE_LEG_CAP_SECONDS}s cap ` +
          `(${near.map(({ s, i }) => `shard ${i + 1}: ${s.toFixed(0)}s`).join(', ')}) -- the density #25968 was reverted at. ` +
          'Widen the Test Core matrix or slice a heavier package; never a denser shard.'
      );
    }
  });
  {
    // Three shards, `c` cut in two with its first half the reader slice, and
    // four 60s whole packages under a 130s cap: two fit the slice-free bin, and
    // the two that spill land on the other slice's shard, none on the reader's,
    // whose closure is 270s of serial wall in the model.
    const spill = expandSlices(
      [{ name: 'c', weight: 200, sliceCount: 2 }, mk('w', 60), mk('x', 60), mk('y', 60), mk('z', 60)],
      { slices: { c: 1 }, packages: [] }
    );
    check(() => {
      const bins = placeByWall(spill, 3, { legCap: 130, apart: [] });
      const at = (n) => bins.findIndex((b) => b.names.includes(n));
      const reader = at('c 1/2');
      const other = at('c 2/2');
      const free = [0, 1, 2].find((i) => i !== reader && i !== other);
      const onOther = bins[other].names.filter((n) => !parseShardItem(n).slice).length;
      const onReader = bins[reader].names.filter((n) => !parseShardItem(n).slice).length;
      const onFree = bins[free].names.length;
      if (reader === other || onFree !== 2 || onOther !== 2 || onReader !== 0) {
        throw new Error(`wall placement: the spill fixture split as [${bins.map((b) => b.names.join(',')).join(' | ')}]`);
      }
    });
    check(() => {
      // Same items, the pair x/y apart: x and y never share a bin even where
      // the cheapest wall would put them together.
      const bins = placeByWall(spill, 3, { legCap: 1000, apart: ['x', 'y'] });
      const both = bins.findIndex((b) => b.names.includes('x') && b.names.includes('y'));
      if (both !== -1) throw new Error(`wall placement: the load-sensitive pair shares shard ${both + 1} (${bins[both].names.join(', ')})`);
    });
    check(() => {
      // A whole package no bin fits still lands -- on the least wall -- and
      // the cap pin names it, rather than the package going missing.
      const bins = placeByWall(spill, 3, { legCap: 10, apart: [] });
      const placedNames = bins.flatMap((b) => b.names).sort();
      if (placedNames.join() !== spill.map((i) => i.name).sort().join()) {
        throw new Error(`wall placement: a split past every cap placed [${placedNames.join(', ')}]`);
      }
      if (wholeLegProblems(bins, spill, { cap: 10, apart: [] }).problems.length === 0) {
        throw new Error('wall placement: whole legs past a 10s cap were not named by wholeLegProblems()');
      }
    });
    check(() => {
      // Two packages cut three ways on four shards: no bin holds two slices of one.
      const cut = expandSlices([{ name: 'p', weight: 90, sliceCount: 3 }, { name: 'q', weight: 90, sliceCount: 3 }, mk('w', 5)], NO_DECLARATION_READERS);
      assertSlicesSpread(placeByWall(cut, 4, { apart: [] }));
    });
    check(() => {
      // No slice, no change: placeItems() of a whole-only list IS partition().
      const whole = [mk('a', 50), mk('b', 40), mk('c', 30), mk('d', 20)].map((p) => ({ ...p, slice: null, pkg: p.name }));
      if (JSON.stringify(placeItems(whole, 3, 100)) !== JSON.stringify(partition(whole, 3))) {
        throw new Error('wall placement: a split with no slice was not the plain LPT split');
      }
    });
  }

  // -- WHAT ONE RUNNER'S MEMORY HOLDS (#39940) ----------------------------
  //
  // The first three cases read live data: the committed dataset's split, the
  // peak table against that dataset, and ci.yml's concurrency. The fixtures
  // drive the repair where placement by seconds puts the heavy suites together.
  battery('no shard holds more suites at once than a runner has memory for (#39940)');
  const isSlice = (n) => Boolean(parseShardItem(n).slice);
  check(() => {
    const over = overCapLegs(real, isSlice);
    if (over.length > 0) {
      throw new Error(
        `memory: the committed dataset at ${SHARD_COUNT} shards leaves ${over.length} whole leg(s) past the cap:\n` +
          over.map((o) => `  - ${o}`).join('\n') +
          '\nLower what a listed suite holds, or widen the Test Core matrix; raising LEG_PEAK_CAP_GB needs a measured peak.'
      );
    }
  });
  check(() => {
    const gone = Object.keys(SUITE_PEAK_GB).filter((n) => !Object.hasOwn(timings.packages, n));
    const idle = Object.entries(SUITE_PEAK_GB).filter(([, gb]) => !(gb > DEFAULT_SUITE_PEAK_GB)).map(([n]) => n);
    if (gone.length > 0 || idle.length > 0) {
      throw new Error(
        `memory: SUITE_PEAK_GB rows for no package of the dataset: ${gone.join(', ') || 'none'}; ` +
          `rows at or under the ${DEFAULT_SUITE_PEAK_GB} GB default: ${idle.join(', ') || 'none'}`
      );
    }
  });
  check(() => {
    const ciYml = readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
    const found = [...ciYml.matchAll(/turbo run test test:repo \$FILTERS --concurrency=(\d+)/g)].map((m) => Number(m[1]));
    if (found.length !== 1 || found[0] !== WHOLE_LEG_CONCURRENCY) {
      throw new Error(`memory: ci.yml runs the whole leg at --concurrency=[${found.join(', ')}], the cap counts ${WHOLE_LEG_CONCURRENCY} suites at once`);
    }
  });
  {
    // Two shards. By seconds h1/h3 and h2/h4 pair up with the light suites
    // between them; under a cap of 9 for up to four at once, 5 + 5 may not meet.
    const whole = (name, weight) => ({ ...mk(name, weight), pkg: name, slice: null });
    const peaks = { h1: 5, h2: 5, l1: 1, l2: 1 };
    const items = [whole('h1', 40), whole('l1', 30), whole('l2', 30), whole('h2', 20)];
    const together = [
      { total: 60, names: ['h1', 'h2'] },
      { total: 60, names: ['l1', 'l2'] },
    ];
    check(() => {
      if (overCapLegs(together, isSlice, { cap: 9, peaks }).length !== 1) throw new Error('memory: 5 GB beside 5 GB was not named past a 9 GB cap');
      const bins = refineToMemory(together, items, { cap: 9, peaks, slowest: 70 });
      const names = bins.flatMap((b) => b.names).sort().join();
      const totals = bins.every((b) => b.total === b.names.reduce((sum, n) => sum + items.find((i) => i.name === n).weight, 0));
      if (overCapLegs(bins, isSlice, { cap: 9, peaks }).length > 0 || names !== 'h1,h2,l1,l2' || !totals || Math.max(...bins.map((b) => b.total)) > 70) {
        throw new Error(`memory: the pair fixture was repaired to ${JSON.stringify(bins)}`);
      }
    });
    check(() => {
      // Within the cap, nothing moves: the split comes back as it went in.
      const bins = refineToMemory(together, items, { cap: 10, peaks });
      if (JSON.stringify(bins) !== JSON.stringify(together)) throw new Error(`memory: a split within the cap was changed to ${JSON.stringify(bins)}`);
    });
    check(() => {
      // Never slower: every way apart passes 60s here, so the split stays, named.
      const bins = refineToMemory(together, items, { cap: 9, peaks, slowest: 60 });
      if (JSON.stringify(bins) !== JSON.stringify(together) || overCapLegs(bins, isSlice, { cap: 9, peaks }).length !== 1) {
        throw new Error(`memory: the repair passed the slowest shard it was given: ${JSON.stringify(bins)}`);
      }
    });
    check(() => {
      // The other two bounds: the pair `apart` never joins, and a leg cap holds.
      const kept = refineToMemory(together, items, { cap: 9, peaks, slowest: 70, apart: ['h2', 'l1'] });
      const joined = kept.some((b) => b.names.includes('h2') && b.names.includes('l1'));
      const capped = refineToMemory(together, items, { cap: 9, peaks, slowest: 70, legCap: 60 });
      if (joined || overCapLegs(kept, isSlice, { cap: 9, peaks }).length > 0 || capped.some((b) => b.total > 60)) {
        throw new Error(`memory: a placement bound was broken: ${JSON.stringify({ kept, capped })}`);
      }
    });
    check(() => {
      // A shard with a slice is no place to put a whole package, however empty.
      const cut = { ...mk('c 1/2', 10), pkg: 'c', slice: { index: 1, count: 2 } };
      const bins = refineToMemory([together[0], { total: 10, names: ['c 1/2'] }], [...items, cut], { cap: 9, peaks });
      if (bins[1].names.join() !== 'c 1/2') throw new Error(`memory: a whole package was put beside a slice: ${JSON.stringify(bins)}`);
    });
    check(() => {
      // The peaks reach the split a run computes, not only the repair: the
      // same items through placeItems(), light and then heavy.
      const run = [whole('h1', 30), whole('l1', 25), whole('l2', 20), whole('h2', 15), whole('l3', 8)];
      const heavy = { h1: LEG_PEAK_CAP_GB / 2 + 1, h2: LEG_PEAK_CAP_GB / 2 + 1 };
      const meets = (bins) => bins.some((b) => b.names.includes('h1') && b.names.includes('h2'));
      const [light, spread] = [placeItems(run, 2, Infinity, { peaks: {} }), placeItems(run, 2, Infinity, { peaks: heavy })];
      if (!meets(light) || meets(spread) || JSON.stringify(light) !== JSON.stringify(partition(run, 2))) {
        throw new Error(`memory: placeItems() placed the heavy pair as ${JSON.stringify({ light, spread })}`);
      }
    });
    check(() => {
      // Two shards hold a slice of `c`, two hold whole legs of 1600s and 1700s.
      // The one swap that parts the heavy pair makes an 1800s leg: under the
      // 1868s cap, past the 95% line, so it is refused.
      const cut = expandSlices([{ name: 'c', weight: 2000, sliceCount: 2 }], NO_DECLARATION_READERS);
      const run = [...cut, whole('h1', 1000), whole('l1', 900), whole('l2', 800), whole('h2', 600)];
      const heavy = { h1: LEG_PEAK_CAP_GB / 2 + 1, h2: LEG_PEAK_CAP_GB / 2 + 1 };
      const bins = placeItems(run, 4, Infinity, { peaks: heavy });
      if (JSON.stringify(bins) !== JSON.stringify(placeBySeconds(run, 4)) || overCapLegs(bins, isSlice, { peaks: heavy }).length !== 1) {
        throw new Error(`memory: the repair filled a whole leg past ${WHOLE_LEG_NEAR_CAP_SECONDS.toFixed(0)}s: ${JSON.stringify(bins)}`);
      }
    });
  }

  // -- PREDICTED VS MEASURED (#16173) -------------------------------------
  //
  // The balancing pins above all read the dataset as GIVEN. None of them can
  // fail because a number in it is wrong: a perfectly balanced split of stale
  // weights satisfies every one of them, and did, at 1.00x max/mean, on the
  // very build whose shard 1 was killed by the 30-minute wall. These pin the
  // one comparison that can tell a good dataset from a rotted one.
  battery('predicted-vs-measured drift (#16173)');
  const driftTimings = { packages: { slow: 100, fine: 50, zero: 0 }, rate: 2 };
  const measuredMap = (o) => new Map(Object.entries(o));

  // The card's own reading, to scale: 100s predicted, 269s measured = 2.69x.
  const drifted = driftReport(measuredMap({ slow: 269 }), driftTimings);
  check(() => {
    if (!drifted.drifted) {
      throw new Error(`drift: a ${drifted.ratio?.toFixed(2)}x gap was not reported as drift`);
    }
  });
  check(() => {
    if (Math.abs(drifted.ratio - 2.69) > 1e-9) throw new Error(`drift: ratio was ${drifted.ratio}`);
  });

  // A suite that ran a little long is NOT drift -- the bound sits above
  // MAX_SHARD_OVER_MEAN precisely so ordinary runner variance stays green.
  check(() => {
    if (driftReport(measuredMap({ slow: 140 }), driftTimings).drifted) {
      throw new Error('drift: a 1.4x reading red under a 1.5x bound');
    }
  });
  // The boundary itself: `>` not `>=`, so exactly at the bound is still green.
  check(() => {
    if (driftReport(measuredMap({ slow: 150 }), driftTimings).drifted) {
      throw new Error('drift: a reading exactly AT the bound was called a breach');
    }
  });

  // A package the dataset has never seen is weighed by ESTIMATE in
  // weighPackage(), so charging the estimate to the dataset would red on a new
  // package instead of on a rotted entry. Excluded from both totals, named.
  const withNew = driftReport(measuredMap({ slow: 100, 'brand-new': 900 }), driftTimings);
  check(() => {
    if (withNew.drifted) throw new Error('drift: an UNMEASURED package was charged to the dataset');
  });
  check(() => {
    if (withNew.unpredicted.join() !== 'brand-new') {
      throw new Error(`drift: unpredicted was ${withNew.unpredicted.join()}`);
    }
  });

  // The mirror restriction: a dataset entry this shard never ran must not
  // inflate the predicted side. `fine` and `zero` are in driftTimings and not
  // in the summary; if they counted, 100/150 would read as a fast shard and
  // vouch for the dataset.
  check(() => {
    if (driftReport(measuredMap({ slow: 269 }), driftTimings).predictedTotal !== 100) {
      throw new Error('drift: a package this shard never ran inflated the predicted total');
    }
  });

  // Infinity is a red naming no cause. A shard carrying only zero-weight
  // entries -- and a shard carrying nothing at all -- is NOT MEASURED, which is
  // neither a pass nor a failure.
  check(() => {
    const z = driftReport(measuredMap({ zero: 30 }), driftTimings);
    if (z.measurable || z.drifted || z.ratio !== null) {
      throw new Error(`drift: a zero predicted total produced ratio ${z.ratio}`);
    }
  });

  // THE ONE THAT MATTERS FOR THE READING, and the reason this reuses the
  // generator's extractor instead of parsing summaries a second time: a cache
  // HIT replays a stored log in milliseconds. Read as a measurement it says the
  // suite got ~1000x FASTER than predicted -- a shard that would vouch, loudly
  // and in the wrong direction, for whatever the dataset happens to say. Both
  // legs go through samplesFromSummary(), which drops replays and failures.
  const replayed = samplesFromSummary(
    { tasks: [
      { taskId: 'slow#test', task: 'test', package: 'slow', cache: { status: 'HIT' },
        execution: { startTime: 0, endTime: 40, exitCode: 0 } },
      { taskId: 'fine#test', task: 'test', package: 'fine', cache: { status: 'MISS' },
        execution: { startTime: 0, endTime: 200_000, exitCode: 1 } },
    ] },
    'drift pin'
  );
  check(() => {
    const r = driftReport(replayed.samples, driftTimings);
    if (r.measurable) {
      throw new Error('drift: a summary of one replay and one failure was read as a measurement');
    }
  });

  // -- THE WARNING TIER UNDER THE RED (#16465) ----------------------------
  //
  // Same ratio, same executed windows, a lower threshold that annotates and
  // never fails. Fixtures are scaled to the 100s `slow` entry above, so a
  // measured N seconds reads as N/100x. What these hold: the band is
  // (WARN, RED], it is exclusive of the red, it is non-empty, its effect is an
  // annotation a runner will actually parse, and a replay never enters it.
  battery('drift warning tier under the red (#16465)');
  const tierOf = (seconds) => driftReport(measuredMap({ slow: seconds }), driftTimings);

  check(() => {
    const r = tierOf(131);
    if (!r.warned || r.drifted) {
      throw new Error(`drift warning: a 1.31x reading came back warned=${r.warned} drifted=${r.drifted}`);
    }
  });
  // The lower edge: strict `>`, like the red, so exactly at the factor is green.
  check(() => {
    const r = tierOf(WARN_MEASURED_OVER_PREDICTED * 100);
    if (r.warned || r.drifted) {
      throw new Error('drift warning: a reading exactly AT the warning factor was flagged');
    }
  });
  // The upper edge belongs to the warning: AT the red is not yet a red.
  check(() => {
    const r = tierOf(MAX_MEASURED_OVER_PREDICTED * 100);
    if (!r.warned || r.drifted) {
      throw new Error(`drift warning: a reading exactly AT the red came back warned=${r.warned} drifted=${r.drifted}`);
    }
  });
  // Past the red the red alone speaks: one shard, one verdict.
  check(() => {
    const r = tierOf(151);
    if (r.warned || !r.drifted) {
      throw new Error(`drift warning: a 1.51x reading came back warned=${r.warned} drifted=${r.drifted}`);
    }
  });
  // The healthy population the red was measured against topped out at 1.18x.
  check(() => {
    const r = tierOf(118);
    if (r.warned || r.drifted) throw new Error('drift warning: a healthy 1.18x reading was flagged');
  });
  // A replay-only shard is NOT MEASURED, never a warning in either direction.
  check(() => {
    const r = driftReport(replayed.samples, driftTimings);
    if (r.warned || r.drifted) throw new Error('drift warning: a summary of replays and failures was flagged');
  });
  // The band is non-empty, or the warning is a declared tier nothing can reach.
  check(() => {
    if (!(WARN_MEASURED_OVER_PREDICTED < MAX_MEASURED_OVER_PREDICTED)) {
      throw new Error(
        `drift warning: WARN_MEASURED_OVER_PREDICTED (${WARN_MEASURED_OVER_PREDICTED}) is not below ` +
          `MAX_MEASURED_OVER_PREDICTED (${MAX_MEASURED_OVER_PREDICTED}) -- the warning band is empty`
      );
    }
  });
  // Not below the split's own tolerance: under it, the warning would fire on
  // drift the partitioner is built to absorb, and a warning on healthy input is
  // one everybody learns to scroll past. (A relation, not a reuse: see the
  // constant's docblock.)
  check(() => {
    if (WARN_MEASURED_OVER_PREDICTED < MAX_SHARD_OVER_MEAN) {
      throw new Error(
        `drift warning: WARN_MEASURED_OVER_PREDICTED (${WARN_MEASURED_OVER_PREDICTED}) sits below ` +
          `MAX_SHARD_OVER_MEAN (${MAX_SHARD_OVER_MEAN}), inside the drift the split absorbs`
      );
    }
  });

  // What the runner receives. The verdict is the whole effect of this tier, so
  // it is read as rendered text, never printed here (a self-test line opening
  // with a workflow command would mint a real annotation on every lint run).
  const label = 'Test Core (9/9)';
  // Every event reads the same; `schedule` is the one that used to exit-grade,
  // so it is the strictest case to render with.
  const EVENT = 'schedule';
  check(() => {
    const v = renderDriftVerdict(tierOf(131), label, EVENT);
    const commands = v.out.filter((line) => line.startsWith('::'));
    if (v.verdict !== 'WARN' || v.exitCode !== 0 || commands.length !== 1) {
      throw new Error(
        `drift warning: rendered ${v.verdict} exit ${v.exitCode} with ${commands.length} workflow command(s)`
      );
    }
    if (!commands[0].startsWith('::warning ') || !commands[0].includes(label) || commands[0].includes('\n')) {
      throw new Error(`drift warning: the annotation is not one ::warning line naming the shard: ${commands[0]}`);
    }
  });
  check(() => {
    // The upper tier is a warning too, and one the reader can tell from the lower
    // one: its annotation names the drift bound, the lower one's does not.
    const v = renderDriftVerdict(tierOf(151), label, EVENT);
    const w = renderDriftVerdict(tierOf(131), label, EVENT);
    const commands = v.out.filter((line) => line.startsWith('::'));
    if (v.verdict !== 'DRIFT' || v.exitCode !== 0 || commands.length !== 1 || commands[0].includes('\n')) {
      throw new Error(`drift warning: a DRIFT rendered ${v.verdict} exit ${v.exitCode}, ${commands.length} workflow command(s)`);
    }
    if (!commands[0].startsWith('::warning ') || !commands[0].includes(label) || !commands[0].includes('past the drift bound')) {
      throw new Error(`drift warning: the DRIFT annotation is not one ::warning line naming the shard and the bound: ${commands[0]}`);
    }
    if (w.out[0].includes('past the drift bound')) {
      throw new Error(`drift warning: the WARN annotation claims the drift bound: ${w.out[0]}`);
    }
  });
  check(() => {
    for (const [seconds, expected] of [[118, 'OK'], [WARN_MEASURED_OVER_PREDICTED * 100, 'OK']]) {
      const v = renderDriftVerdict(tierOf(seconds), label, EVENT);
      if (v.verdict !== expected || v.exitCode !== 0 || v.out.length !== 0) {
        throw new Error(`drift warning: ${seconds / 100}x rendered ${v.verdict} with ${v.out.length} stdout line(s)`);
      }
    }
    const nm = renderDriftVerdict(driftReport(replayed.samples, driftTimings), label, EVENT);
    if (nm.verdict !== 'NOT MEASURED' || nm.exitCode !== 0 || nm.out.length !== 0) {
      throw new Error(`drift warning: a replay-only shard rendered ${nm.verdict}`);
    }
  });
  // One line per command: a newline smuggled in through a label or package
  // name would end the annotation and open whatever followed it as a command.
  check(() => {
    const escaped = escapeWorkflowCommandMessage('50% done\r\n::error::x');
    if (escaped !== '50%25 done%0D%0A::error::x') {
      throw new Error(`drift warning: workflow-command escaping produced ${JSON.stringify(escaped)}`);
    }
  });

  // -- A READING ON EVERY EVENT, `schedule` INCLUDED (ruling E) ----------------
  //
  // No event exit-grades: every verdict prints the same table, a DRIFT is one
  // `::warning::` annotation, and the step exits 0. Only a refusal (a missing
  // event) is red. Read as rendered text, like the tier above: printing a
  // `::warning::` from here would mint a real annotation on every lint run.
  battery('the drift step reports on every event, `schedule` included, and refuses a missing event');
  const events = ['schedule', 'merge_group', 'pull_request', 'push', 'workflow_dispatch'];

  check(() => {
    // Every event reads 'report', `schedule` among them, and so does one this
    // list has never heard of: the mode is not a function of the event.
    const other = [...events, 'repository_dispatch'].filter((e) => timingGateMode(e) !== 'report');
    if (other.length) throw new Error(`ruling E: ${other.join(', ')} read a mode other than report`);
  });
  // A step that lost its event is refused, never defaulted to a mode.
  check(() => {
    const accepted = [undefined, null, '', '  '].filter((e) => !threw(() => timingGateMode(e)));
    if (accepted.length) throw new Error(`ruling E: a missing event was read as a mode: ${JSON.stringify(accepted)}`);
    if (!threw(() => renderDriftVerdict(tierOf(151), label))) throw new Error('ruling E: a render with no event was accepted');
  });
  check(() => {
    // `schedule` is the case that used to exit 1: it is a warning now.
    const v = renderDriftVerdict(tierOf(151), label, 'schedule');
    if (v.verdict !== 'DRIFT' || v.exitCode !== 0 || v.out.some((line) => line.startsWith('::error'))) {
      throw new Error(`ruling E: a schedule DRIFT rendered ${v.verdict} exit ${v.exitCode}, ${JSON.stringify(v.out)}`);
    }
    if (v.err[0].includes('exit-graded') || !v.err[0].includes('report only on every event')) {
      throw new Error(`ruling E: a schedule DRIFT does not say it is report only:\n${v.err[0]}`);
    }
  });
  check(() => {
    for (const event of events) {
      const v = renderDriftVerdict(tierOf(151), label, event);
      const commands = v.out.filter((line) => line.startsWith('::'));
      if (v.verdict !== 'DRIFT' || v.exitCode !== 0 || commands.length !== 1) {
        throw new Error(`ruling E: a ${event} DRIFT rendered ${v.verdict} exit ${v.exitCode} with ${commands.length} command(s)`);
      }
      if (!commands[0].startsWith('::warning ') || !commands[0].includes(label) || !commands[0].includes(event) || commands[0].includes('\n')) {
        throw new Error(`ruling E: a ${event} DRIFT is not one ::warning line naming the shard and the event: ${commands[0]}`);
      }
    }
  });
  // The SAME table on every event: only the event the mode line names differs.
  check(() => {
    const body = (v) => v.err[0].split('\n').slice(0, -1).join('\n');
    const first = renderDriftVerdict(tierOf(151), label, events[0]);
    for (const event of events.slice(1)) {
      const other = renderDriftVerdict(tierOf(151), label, event);
      if (body(first) !== body(other) || !body(first).includes('Heaviest overshoots:')) {
        throw new Error(`ruling E: the ${event} text is not the ${events[0]} text:\n${first.err[0]}\n---\n${other.err[0]}`);
      }
      if (!other.err[0].endsWith('so a reading past its bound is a warning and the step exits 0.')) {
        throw new Error(`ruling E: the ${event} text does not say so:\n${other.err[0]}`);
      }
    }
  });
  check(() => {
    // The tiers under the DRIFT keep their effect on any event: WARN annotates,
    // OK and NOT MEASURED say nothing on stdout, and none of them is red.
    const warn = renderDriftVerdict(tierOf(131), label, 'pull_request');
    const ok = renderDriftVerdict(tierOf(118), label, 'push');
    const nm = renderDriftVerdict(driftReport(replayed.samples, driftTimings), label, 'merge_group');
    if (warn.verdict !== 'WARN' || warn.exitCode !== 0 || warn.out.length !== 1 || !warn.out[0].startsWith('::warning ')) {
      throw new Error(`ruling E: a pull_request WARN rendered ${warn.verdict} exit ${warn.exitCode}`);
    }
    if (ok.verdict !== 'OK' || ok.exitCode !== 0 || ok.out.length !== 0 || !ok.err[0].includes('report only on every event')) {
      throw new Error(`ruling E: a push OK rendered ${ok.verdict} exit ${ok.exitCode}:\n${ok.err[0]}`);
    }
    if (nm.verdict !== 'NOT MEASURED' || nm.exitCode !== 0 || nm.out.length !== 0) {
      throw new Error(`ruling E: a merge_group replay-only shard rendered ${nm.verdict}`);
    }
  });
  // The CLI: `--event` is read, and its absence is refused before any summary is.
  check(() => {
    const parsed = parseDriftArgs(['--check-drift', 'a.json', '--label', 'L', '--event', 'merge_group']);
    if (parsed.event !== 'merge_group' || parsed.inputs.join() !== 'a.json' || parsed.label !== 'L') {
      throw new Error(`ruling E: --check-drift parsed as ${JSON.stringify(parsed)}`);
    }
    if (!threw(() => parseDriftArgs(['--check-drift', 'a.json']))) throw new Error('ruling E: --check-drift with no --event was accepted');
    if (!threw(() => parseDriftArgs(['--check-drift', 'a.json', '--event', '']))) throw new Error('ruling E: an empty --event was accepted');
  });
  check(() => {
    // The sweep that would catch a grade creeping back in: no tier, on no event, exits non-zero.
    const graded = [];
    for (const seconds of [90, 118, 131, 151, 300, 1000]) {
      for (const event of events) {
        const v = renderDriftVerdict(tierOf(seconds), label, event);
        if (v.exitCode !== 0 || v.out.some((line) => line.startsWith('::error'))) graded.push(`${seconds / 100}x on ${event}: ${v.verdict} exit ${v.exitCode}`);
      }
    }
    if (graded.length) throw new Error(`ruling E: a timing reading graded: ${graded.join('; ')}`);
  });

  // -- FILE-LEVEL SLICE ITEMS (#16173) ------------------------------------
  //
  // The grammar, its refusals, and the two joins that read it. The balancing
  // pins above prove the sliced split BALANCES; these prove a slice is a thing
  // the rest of the pipeline can carry -- printed, parsed back, charged the
  // right prediction, and never doubled onto one shard.
  //
  // The cases that need a SLICED package read `sliceFixture`, never the live
  // map: the live map slices whatever pin 3c derives, which today is nothing,
  // and a mechanism pin that read it would stop testing anything the day it
  // went empty. The CLI stands in for the sliced package because it is the one
  // whose OS_TEST_SHARD wiring is in the tree and whose directory holds real
  // test files for the vitest floor to count.
  battery('file-level slice items (#16173)');
  const sliceFixture = Object.freeze({ '@objectstack/cli': 2 });

  check(() => {
    const it = parseShardItem('@objectstack/spec');
    if (it.name !== '@objectstack/spec' || it.slice !== null) {
      throw new Error(`item grammar: a bare package name parsed as ${JSON.stringify(it)}`);
    }
  });
  check(() => {
    const it = parseShardItem('@objectstack/cli 2/3');
    if (it.name !== '@objectstack/cli' || it.slice.index !== 2 || it.slice.count !== 3) {
      throw new Error(`item grammar: a slice parsed as ${JSON.stringify(it)}`);
    }
  });
  check(() => {
    // Loud, not lenient: `3/2` is a caller bug, and a slice silently clamped or
    // read as a package name would schedule vitest to run nothing.
    let threw = false;
    try {
      parseShardItem('@objectstack/cli 3/2');
    } catch {
      threw = true;
    }
    if (!threw) throw new Error('item grammar: an out-of-range slice index was accepted');
  });
  check(() => {
    const label = formatShardItem('@objectstack/cli', { index: 1, count: 2 });
    if (label !== '@objectstack/cli 1/2') throw new Error(`item grammar: formatted as ${JSON.stringify(label)}`);
    const back = parseShardItem(label);
    if (back.name !== '@objectstack/cli' || back.slice.index !== 1 || back.slice.count !== 2) {
      throw new Error('item grammar: format -> parse did not round-trip');
    }
  });
  check(() => {
    if (formatShardItem('@objectstack/spec', null) !== '@objectstack/spec') {
      throw new Error('item grammar: an unsliced item did not print as a bare package name');
    }
  });

  check(() => {
    if (sliceCountFor('@objectstack/spec', null, sliceFixture) !== 1) {
      throw new Error('slice count: a package outside the slice map was sliced');
    }
  });
  check(() => {
    if (sliceCountFor('@objectstack/cli', null, sliceFixture) !== 2) {
      throw new Error('slice count: the configured package did not read its configured count');
    }
  });
  check(() => {
    // A1: the ONE objection this file records against vitest --shard, made
    // unreachable by construction. Slicing below the file count is refused, not
    // clamped -- vitest hard-fails there and --passWithNoTests turns that into
    // every slice running nothing.
    let message = '';
    try {
      sliceCountFor('@objectstack/cli', 1, sliceFixture);
    } catch (err) {
      message = err.message;
    }
    if (!message.includes('owns 1 test file(s)')) {
      throw new Error(`slice floor: slicing below the test-file count was not refused (${message || 'no throw'})`);
    }
  });
  check(() => {
    if (sliceCountFor('@objectstack/cli', 500, sliceFixture) !== 2) {
      throw new Error('slice floor: a package with plenty of test files was refused');
    }
  });

  check(() => {
    const [only] = expandSlices([{ name: 'plain', weight: 12 }]);
    if (only.name !== 'plain' || only.slice !== null || only.pkg !== 'plain' || only.weight !== 12) {
      throw new Error(`expandSlices: an unsliced item came back as ${JSON.stringify(only)}`);
    }
  });
  check(() => {
    const out = expandSlices([{ name: '@objectstack/cli', weight: 1200, sliceCount: 3 }]);
    const labels = out.map((i) => i.name).join(', ');
    if (labels !== '@objectstack/cli 1/3, @objectstack/cli 2/3, @objectstack/cli 3/3') {
      throw new Error(`expandSlices: produced ${labels}`);
    }
    if (out.some((i) => i.weight !== 400 || i.pkg !== '@objectstack/cli')) {
      throw new Error('expandSlices: a slice did not carry an even share of the whole weight, or lost its package');
    }
  });
  check(() => {
    // The invariant that keeps the mean honest: slicing redistributes weight,
    // it never creates or destroys any. A split whose total moved would change
    // the bound every other pin is measured against.
    const before = [{ name: '@objectstack/cli', weight: 1231.52, sliceCount: 4 }, { name: 'x', weight: 7 }];
    const total = (list) => list.reduce((s, i) => s + i.weight, 0);
    if (Math.abs(total(expandSlices(before)) - total(before)) > 1e-9) {
      throw new Error('expandSlices: the total weight changed');
    }
  });

  check(() => {
    let threw = false;
    try {
      assertSlicesSpread([{ total: 0, names: ['@objectstack/cli 1/2', '@objectstack/cli 2/2'] }]);
    } catch {
      threw = true;
    }
    if (!threw) throw new Error('slice spread: two slices of one package shared a bin and were accepted');
  });
  check(() => {
    assertSlicesSpread([
      { total: 0, names: ['@objectstack/cli 1/2', '@objectstack/spec'] },
      { total: 0, names: ['@objectstack/cli 2/2'] },
    ]);
  });

  const sliceTimings = { packages: { '@objectstack/cli': 1200, other: 100 }, rate: 2 };
  check(() => {
    if (predictedSecondsFor('@objectstack/cli', sliceTimings, sliceCountFor('@objectstack/cli', null, sliceFixture)) !== 600) {
      throw new Error('prediction: a sliced package was charged its WHOLE dataset entry');
    }
  });
  check(() => {
    if (predictedSecondsFor('other', sliceTimings) !== 100) {
      throw new Error('prediction: an unsliced package was divided');
    }
  });
  check(() => {
    // END-TO-END, and the case that says why the two above matter. A shard that
    // ran one slice measured 1000s against a 600s slice prediction -- drift. Had
    // the slice been charged the whole 1200s entry the same reading would have
    // come back 0.83x, i.e. a real overshoot presented as a comfortable
    // under-run, and any genuine drift elsewhere on that shard diluted with it.
    const measured = measuredMap({ '@objectstack/cli': 1000 });
    const r = driftReport(measured, sliceTimings, undefined, null, sliceFixture);
    if (!r.drifted) {
      throw new Error(`drift: a sliced overshoot read ${r.ratio.toFixed(2)}x and was not reported as drift`);
    }
    if (Math.abs(r.predictedTotal - 600) > 1e-9) {
      throw new Error(`drift: the slice was predicted ${r.predictedTotal}s, not its slice share`);
    }
  });

  check(() => {
    // The run wins over the config. An OBSERVED whole run of a configured-sliced
    // package is predicted the WHOLE entry, so the same 1000s reading is a
    // comfortable under-run rather than the 1.67x above. Without this, anyone
    // running the suite locally (where the CLI runs whole) would get a drift red
    // that is purely predictedSecondsFor's arithmetic.
    const r = driftReport(measuredMap({ '@objectstack/cli': 1000 }), sliceTimings, undefined, new Map(), sliceFixture);
    if (r.drifted) {
      throw new Error(`drift: an observed WHOLE run was charged a slice-sized prediction (${r.ratio.toFixed(2)}x)`);
    }
    if (Math.abs(r.predictedTotal - 1200) > 1e-9) {
      throw new Error(`drift: an observed whole run was predicted ${r.predictedTotal}s, not the whole 1200s`);
    }
  });
  check(() => {
    // ...and an observed slice count that differs from the configured one is
    // honoured, because the summary is the record of what actually ran.
    const observed = new Map([['@objectstack/cli', { index: 1, count: 3 }]]);
    const r = driftReport(measuredMap({ '@objectstack/cli': 400 }), sliceTimings, undefined, observed, sliceFixture);
    if (Math.abs(r.predictedTotal - 400) > 1e-9) {
      throw new Error(`drift: an observed 1/3 slice was predicted ${r.predictedTotal}s, not 400s`);
    }
  });

  check(() => {
    // The REAL weighing path, on a REAL package: main() must hand partition()
    // slices, not one package-shaped lump. Pin 6 above proves weighItems reads
    // durations; this proves it splits a package the slice map names, with the
    // vitest floor counting that package's real test files on the way.
    const n = sliceFixture['@objectstack/cli'];
    const { weighted, packages } = weighItems(
      [{ name: '@objectstack/cli', path: 'packages/cli' }],
      new Set(),
      loadTimings(),
      'slice pin',
      sliceFixture
    );
    if (packages !== 1 || weighted.length !== n) {
      throw new Error(`weighItems: ${packages} package(s) produced ${weighted.length} item(s), expected ${n}`);
    }
    if (!weighted.every((i) => i.slice && i.pkg === '@objectstack/cli')) {
      throw new Error('weighItems: the CLI reached partition() unsliced');
    }
  });

  // -- A SLICE MUST REACH THE SUITE IT SLICES (#19278) --------------------
  //
  // The live tree first: every package this file slices declares
  // OS_TEST_SHARD on the `test` task that applies to it AND reads it into
  // vitest's `shard`. Then the judge on synthetic inputs, each half removed in
  // turn, so a judge that stopped looking at a half cannot stay green.
  battery('file-level slices reach vitest through OS_TEST_SHARD (#19278)');

  // Every live entry judged, and judged clean: the CLI and runtime today. What
  // keeps the TREE-reading half measured whatever the live map holds is the
  // next case, which points the same reader at the CLI through a fixture map.
  check(() => {
    const { problems, judged } = sliceWiringProblems();
    const expected = Object.keys(FILE_SHARDED_PACKAGES).length;
    if (judged !== expected) {
      throw new Error(
        `slice wiring: judged ${judged} of ${expected} sliced package(s) -- an entry the reader ` +
          'skipped is one nothing vouches reaches vitest.'
      );
    }
    if (problems.length > 0) {
      throw new Error(`slice wiring, live tree:\n  - ${problems.join('\n  - ')}`);
    }
  });
  check(() => {
    const { problems, judged } = sliceWiringProblems(REPO_ROOT, sliceFixture);
    if (judged !== 1 || problems.length > 0) {
      throw new Error(
        `slice wiring, the tree read through a fixture map: judged ${judged} of 1 -- the CLI's ` +
          `OS_TEST_SHARD wiring is what re-slicing it would rely on:\n  - ${problems.join('\n  - ') || 'no problem named'}`
      );
    }
  });

  const wiredConfig = 'const s = { shard: process.env.OS_TEST_SHARD };\nexport default { test: { ...s } };\n';
  const genericOnly = { tasks: { test: { env: ['OS_TEST_TIERS', 'OS_TEST_SHARD'] } } };
  const judge = (over) =>
    judgeSliceWiring('@x/sliced', { configFile: 'x/vitest.config.ts', configSource: wiredConfig, turbo: genericOnly, ...over });

  check(() => {
    const p = judge({});
    if (p.length !== 0) throw new Error(`slice wiring: a fully wired package was refused: ${p.join(' | ')}`);
  });
  check(() => {
    const p = judge({ configSource: 'export default { test: {} };\n' });
    if (!p.some((m) => m.includes('never reads OS_TEST_SHARD'))) {
      throw new Error('slice wiring: a config that never reads the variable was accepted');
    }
  });
  check(() => {
    // Prose is not a read: the variable named only in a comment must not pass.
    const p = judge({ configSource: '// shard: process.env.OS_TEST_SHARD\nexport default { test: {} };\n' });
    if (!p.some((m) => m.includes('never reads OS_TEST_SHARD'))) {
      throw new Error('slice wiring: a config naming the variable only in a comment was accepted');
    }
  });
  check(() => {
    const p = judge({ configSource: null, configFile: null });
    if (!p.some((m) => m.includes('no vitest config'))) {
      throw new Error('slice wiring: a package with no vitest config was accepted');
    }
  });
  check(() => {
    const p = judge({ turbo: { tasks: { test: { env: ['OS_TEST_TIERS'] } } } });
    if (!p.some((m) => m.includes('tasks.test.env does not declare OS_TEST_SHARD'))) {
      throw new Error('slice wiring: a generic `test` task without the variable was accepted');
    }
  });
  check(() => {
    // A `<package>#test` entry REPLACES the generic task: declaring the
    // variable on the generic one does not reach a package that has its own.
    const p = judge({
      turbo: { tasks: { ...genericOnly.tasks, '@x/sliced#test': { env: ['OS_TEST_TIERS'] } } },
    });
    if (!p.some((m) => m.includes('tasks["@x/sliced#test"].env does not declare OS_TEST_SHARD'))) {
      throw new Error('slice wiring: a package-specific `test` task without the variable was accepted');
    }
  });
  check(() => {
    // S1 of PR #41369's contract review: `test:repo` runs on one slice only,
    // so it must stay whole there -- a generic or package-specific
    // `test:repo` task that declares the variable is refused.
    const generic = judge({ turbo: { tasks: { ...genericOnly.tasks, 'test:repo': { env: ['OS_TEST_SHARD'] } } } });
    const own = judge({
      turbo: { tasks: { ...genericOnly.tasks, 'test:repo': {}, '@x/sliced#test:repo': { env: ['OS_TEST_SHARD'] } } },
    });
    const clean = judge({
      turbo: { tasks: { ...genericOnly.tasks, 'test:repo': { env: ['OS_TEST_SHARD'] }, '@x/sliced#test:repo': {} } },
    });
    if (!generic.some((m) => m.includes('tasks["test:repo"].env declares OS_TEST_SHARD'))) {
      throw new Error('slice wiring: a generic `test:repo` task declaring the variable was accepted');
    }
    if (!own.some((m) => m.includes('tasks["@x/sliced#test:repo"].env declares OS_TEST_SHARD'))) {
      throw new Error('slice wiring: a package-specific `test:repo` task declaring the variable was accepted');
    }
    if (clean.length !== 0) {
      throw new Error(`slice wiring: a package-specific \`test:repo\` that overrides a declaring generic one was refused: ${clean.join(' | ')}`);
    }
  });
  check(() => {
    const p = judge({
      turbo: { tasks: { test: { env: [] }, '@x/sliced#test': { env: ['OS_TEST_SHARD'] } } },
    });
    if (p.length !== 0) {
      throw new Error(`slice wiring: a package-specific task that declares it was refused: ${p.join(' | ')}`);
    }
  });
  check(() => {
    const p = judge({ packageTurboJson: true });
    if (!p.some((m) => m.includes('carries its own turbo.json'))) {
      throw new Error('slice wiring: a package-level turbo.json this check does not model was accepted');
    }
  });
  check(() => {
    const { problems, judged } = sliceWiringProblems(REPO_ROOT, { '@objectstack/no-such-package': 2 });
    if (judged !== 0 || !problems.some((m) => m.includes('no workspace package carries that name'))) {
      throw new Error('slice wiring: a sliced name with no workspace package was accepted');
    }
  });

  // A sliced split package's `test:repo` runs on exactly one slice (#36646):
  // ci.yml's slice leg read back, then the three ways it can be wrong -- the
  // `test`-only leg every slice ran before (the task runs nowhere), the task on
  // every slice (it runs n times), and an index the two files disagree on.
  check(() => {
    const p = judgeSliceRepoLeg(ciYml);
    if (p.length !== 0) throw new Error(`slice repo task, live ci.yml:\n  - ${p.join('\n  - ')}`);
  });
  const testOnlyLeg = ciYml.replace(
    'pnpm turbo run $SLICE_TASKS "--filter=$PKG"',
    'pnpm turbo run test "--filter=$PKG"'
  );
  const everySliceLeg = ciYml.replace(
    `if [ "\${SLICE%%/*}" = "$SLICE_REPO_TASK_INDEX" ]; then SLICE_TASKS='test test:repo'; fi`,
    "SLICE_TASKS='test test:repo'"
  );
  check(() => {
    if (testOnlyLeg === ciYml || !judgeSliceRepoLeg(testOnlyLeg).some((m) => m.includes('SLICE_TASKS'))) {
      throw new Error('slice repo task: a slice leg running `test` alone on every slice was accepted');
    }
  });
  check(() => {
    if (everySliceLeg === ciYml || !judgeSliceRepoLeg(everySliceLeg).some((m) => m.includes('on every slice'))) {
      throw new Error('slice repo task: a slice leg running `test:repo` on every slice was accepted');
    }
  });
  check(() => {
    const p = judgeSliceRepoLeg(ciYml, SLICE_REPO_TASK_INDEX + 1);
    const twice = judgeSliceRepoLeg(`${ciYml}\n          SLICE_REPO_TASK_INDEX=${SLICE_REPO_TASK_INDEX}\n`);
    if (!p.some((m) => m.includes('must be one both name')) || !twice.some((m) => m.includes('2 times'))) {
      throw new Error('slice repo task: an index the two files disagree on, or declared twice, was accepted');
    }
  });

  // -- THE DENSITY CAP AND THE PER-RUN SLICE DECISION (#22075) -------------
  //
  // The balancing pins above grade bin sums; these hold the limit on them that
  // #22415's revert measured -- no shard denser than the whole-package split
  // proven green -- and the decision every run makes on its own package list.
  battery('density cap and the per-run slice decision (#22075)');

  // The cap is the WHOLE-package split's densest bin -- the split this script
  // computed before any slicing -- whatever the map says. Read through a
  // fixture map that slices the heaviest package too, it must not move: a cap
  // computed from the sliced split would be a cap that moves with the very
  // change it bounds.
  check(() => {
    const wholeMax = balanceOf(partition(expandSlices(datasetPackages.map((p) => ({ ...p, sliceCount: 1 }))), SHARD_COUNT)).max;
    if (datasetCap !== wholeMax || densityCap(datasetPackages.map((p) => ({ ...p, sliceCount: 2 }))) !== wholeMax) {
      throw new Error(`density cap: ${datasetCap}s is not the whole-package split's densest bin (${wholeMax}s)`);
    }
  });

  // ⛔ THE HARD CONSTRAINT. The committed dataset's full list, split as CI
  // splits it, puts no shard past the cap -- and that split slices, so the cap
  // is graded on the shape it exists to bound (pin 3b proves the slice is
  // there). This is the case that fails when a slicing packs a shard denser
  // than the split the drift step was proven green on. Scored against the cap
  // planShards() judged that split by: plus closureAllowance() when it carries
  // the reader slice, which the full list does whenever it slices the CLI.
  check(() => {
    const allowance = closureAllowance(datasetItems, SHARD_COUNT);
    const over = real.map((b, i) => ({ shard: i + 1, total: b.total })).filter((b) => b.total > datasetCap + allowance);
    if (over.length > 0 || !datasetItems.some((i) => i.slice)) {
      throw new Error(
        `density cap: the committed dataset's full list, split as CI splits it, puts ` +
          `${over.map((b) => `shard ${b.shard} at ${b.total.toFixed(2)}s`).join(', ') || 'no slice on any shard'} ` +
          `against the ${datasetCap.toFixed(2)}s cap (the whole-package split's densest bin) ` +
          `plus a ${allowance.toFixed(2)}s declaration-closure allowance. ` +
          `Bins: ${real.map((b) => b.total.toFixed(2)).join('/')}s; ` +
          (datasetPlan.decisions.map(renderSliceDecision).join('; ') || 'no slicing decision') + '.'
      );
    }
  });

  // The ENFORCEMENT, on a split no repair can bring under the cap: three 100s
  // slices and ten 20s fillers on three shards come out 180/160/160s, and no
  // move or swap of a 20s filler lowers the 180s bin. With the cap set at 170s
  // the run must keep the package whole and say the cap is why. (A real run is
  // handed densityCap()'s value; this one is set under the sliced split on
  // purpose, so the refusal is what is graded.)
  const capFixture = [{ name: 'big', weight: 300, sliceCount: 3 }, ...Array.from({ length: 10 }, (_, i) => mk(`f${i}`, 20))];
  check(() => {
    const [d] = planShards(capFixture, 3, { cap: 170 }).decisions;
    if (d.count !== 1 || d.withinCap || !renderSliceDecision(d).includes('density cap')) {
      throw new Error(`density cap: a slicing whose densest shard is past the cap was taken: ${renderSliceDecision(d)}`);
    }
  });
  check(() => {
    // ...and the same split, with the cap above it, is taken -- so the refusal
    // above is the cap's, not another half's.
    const [d] = planShards(capFixture, 3, { cap: 180 }).decisions;
    if (d.count !== 3 || !d.withinCap) {
      throw new Error(`density cap: a slicing within the cap was refused: ${renderSliceDecision(d)}`);
    }
  });

  // THE DECLARATION-CLOSURE ALLOWANCE (closureAllowance(), ruling record
  // 6596963071), on the shape that needed it: the 2026-11-02 refresh's package
  // weights, frozen here rather than read from the dataset file so the pin does
  // not move with a refresh, the CLI cut 2 ways, at 8 shards, with the reader
  // slice and its rider fixed. The whole split is balanced, so the bare cap is
  // the mean (1455.81s) and the charge lifts the other shards past it; carried,
  // the reader slice earns 783 / 7 = 111.86s and the split is judged against
  // 1567.67s.
  const refreshedWeights = [
    'cli 1432.04 spec 1008.78 runtime 987.16 objectql 693.87 rest 630.61 metadata-protocol 566.5',
    'service-automation 526.88 plugin-security 515.26 plugin-auth 450.08 driver-sql 267.52',
    'plugin-audit 261.68 plugin-approvals 243.57 cloud-connection 233.46 lint 207.88 verify 189.81',
    'plugin-sharing 183.78 service-storage 183.37 client 164.18 service-messaging 145.67',
    'service-analytics 144 driver-memory 141.87 service-settings 140.81 service-datasource 136.01',
    'driver-turso 108.76 organizations 107.27 core 106.66 plugin-email 101.12 example-showcase 90.51',
    'connector-app-github 82.27 driver-sqlite-wasm 78.42 platform-objects 77 trigger-record-change 75.65',
    'plugin-hono-server 72.94 mcp 70.64 connector-app-stripe 69.8 plugin-dev 60.84 plugin-webhooks 53.92',
    'service-mailbox 53.18 connector-mcp 50.82 http-conformance 49.59 plugin-pinyin-search 49.43',
    'driver-mongodb 49.14 example-todo 47.71 service-package 45.89 metadata 43.72 connector-openapi 43.28',
    'formula 43.23 service-queue 40.79 driver-odata 35.98 hono 35.4 vitest-filter-preflight 31.35',
    'service-print 29.15 example-crm 27.79 trigger-schedule 26.54 types 25.69 metadata-core 25.24',
    'create-objectstack 23.84 service-knowledge 22.56 connector-rest 22.09 service-sms 21.48',
    'metadata-fs 19.4 connector-slack 18.54 downstream-contract 17.77 service-job 14.35',
    'service-cluster 13.58 example-embed-objectql 13.14 service-i18n 13.13 client-react 12.26',
    'trigger-api 10.48 service-cluster-redis 9.22 service-realtime 8.19 eslint-plugin 6.46',
    'sdui-parser 5.34 embedder-openai 4.47 observability 3.47 knowledge-ragflow 3.23 connector-imap 3.2',
    'service-cache 2.77 knowledge-memory 2.69',
  ].join(' ').split(' ');
  // The packages that run `test` and `test:repo` as two tasks, as the workspace
  // manifests read on that refresh; without them spec's 1008.78s would be the
  // floor and the CLI would not be NEEDED at all.
  const refreshedTwoTask = new Set(['core', 'objectql', 'rest', 'runtime', 'spec', 'types']);
  const refreshedShape = (cliSlices) => {
    const out = [];
    for (let i = 0; i < refreshedWeights.length; i += 2) {
      const short = refreshedWeights[i];
      out.push({
        name: short === 'create-objectstack' ? short : `@objectstack/${short}`,
        weight: Number(refreshedWeights[i + 1]),
        tasks: refreshedTwoTask.has(short) ? 2 : 1,
        sliceCount: short === 'cli' ? cliSlices : 1,
      });
    }
    return out;
  };
  const refreshedReaders = Object.freeze({
    slices: Object.freeze({ '@objectstack/cli': 1 }),
    packages: Object.freeze(['@objectstack/cli', '@objectstack/metadata']),
  });
  check(() => {
    // The allowance itself: the charge's share of the other shards when a
    // closure is carried, nothing when none is, nothing on one shard.
    const carried = [{ name: 'a 1/2', weight: 1, slice: { index: 1, count: 2 }, closure: DECLARATION_CLOSURE_CHARGE_SECONDS }];
    const plain = [{ name: 'a', weight: 1, slice: null }];
    const got = [closureAllowance(carried, 8), closureAllowance(plain, 8), closureAllowance(carried, 1)];
    if (got[0] !== DECLARATION_CLOSURE_CHARGE_SECONDS / 7 || got[1] !== 0 || got[2] !== 0) {
      throw new Error(`closure allowance: carried at 8 / plain at 8 / carried at 1 read ${got.join(' / ')}s`);
    }
  });
  check(() => {
    // Carried: the refreshed shape slices x2, its densest shard past the bare
    // cap and within the cap plus the allowance, and the log names the allowance.
    const shape = refreshedShape(2);
    const cap = densityCap(shape, 8);
    const plan = planShards(shape, 8, { cap, readers: refreshedReaders });
    const [d] = plan.decisions;
    const judged = cap + d.allowance;
    if (
      shape.length !== 79 || cap.toFixed(2) !== '1455.81' || d.allowance.toFixed(2) !== '111.86' ||
      judged.toFixed(2) !== '1567.67' || d.count !== 2 || !d.withinCap || !(d.densest > cap) ||
      !(d.densest <= judged) || balanceOf(plan.bins).max > judged ||
      !renderSliceDecision(d).includes('plus its 111.86s declaration-closure allowance')
    ) {
      throw new Error(
        `closure allowance: the refreshed shape (${shape.length} packages, cap ${cap.toFixed(2)}s, allowance ` +
          `${d.allowance.toFixed(2)}s) was judged ${renderSliceDecision(d)}`
      );
    }
    assertSlicesSpread(plan.bins);
  });
  check(() => {
    // Not carried, not allowed: the same shape with no reader slice in the
    // split is judged against the bare cap.
    const shape = refreshedShape(2);
    const [d] = planShards(shape, 8, { cap: densityCap(shape, 8), readers: NO_DECLARATION_READERS }).decisions;
    if (d.allowance !== 0 || renderSliceDecision(d).includes('allowance')) {
      throw new Error(`closure allowance: a split with no reader slice was allowed ${d.allowance}s: ${renderSliceDecision(d)}`);
    }
  });
  check(() => {
    // The allowance widens the cap and does not lift it: the carried split
    // against a cap whose widened figure sits a second under the split's own
    // mean -- which no placement and no repair can reach -- is refused, by
    // name. (Not "a second under the densest shard taken": the repair starts
    // from the wall placement since #36646 and can descend further.)
    const shape = refreshedShape(2);
    const takenPlan = planShards(shape, 8, { cap: densityCap(shape, 8), readers: refreshedReaders });
    const [taken] = takenPlan.decisions;
    const short = balanceOf(takenPlan.bins).mean - taken.allowance - 1;
    const [d] = planShards(shape, 8, { cap: short, readers: refreshedReaders }).decisions;
    if (d.count !== 1 || d.withinCap || !renderSliceDecision(d).includes('declaration-closure allowance')) {
      throw new Error(`closure allowance: a split past the cap plus its allowance was taken: ${renderSliceDecision(d)}`);
    }
  });

  // The REPAIR: LPT overshoots a cap by where its last small items fall, and
  // refineToCap() moves whole packages until the split is back within it. Two
  // shards, `big` cut in two, and five packages: the whole split's densest bin
  // is 69s, LPT puts the sliced split at 70s, and one swap brings it to 69s.
  const repairFixture = [mk('big', 12), mk('a', 30), mk('b', 30), mk('c', 29), mk('d', 27), mk('e', 7)];
  check(() => {
    const cap = densityCap(repairFixture, 2);
    const items = expandSlices(repairFixture.map((p) => ({ ...p, sliceCount: p.name === 'big' ? 2 : 1 })));
    const raw = balanceOf(partition(items, 2)).max;
    const bins = placeItems(items, 2, cap);
    const placed = balanceOf(bins).max;
    if (!(raw > cap)) throw new Error(`density repair: the fixture no longer overshoots (LPT ${raw}s, cap ${cap}s)`);
    if (placed > cap) throw new Error(`density repair: a split LPT put at ${raw}s was left at ${placed}s, past the ${cap}s cap`);
    assertSlicesSpread(bins);
    if (bins.flatMap((b) => b.names).sort().join() !== items.map((i) => i.name).sort().join()) {
      throw new Error('density repair: the repaired split does not carry every item exactly once');
    }
  });
  check(() => {
    // A split with NO slice is the plain LPT split it always was, byte for
    // byte, even under a cap it overshoots: the repair is the sliced split's.
    const whole = expandSlices(repairFixture.map((p) => ({ ...p, sliceCount: 1 })));
    if (JSON.stringify(placeItems(whole, 2, 1)) !== JSON.stringify(partition(whole, 2))) {
      throw new Error('density repair: an unsliced split was re-placed');
    }
  });
  check(() => {
    // The repair never moves a slice: the slices stay where LPT spread them.
    const items = expandSlices(repairFixture.map((p) => ({ ...p, sliceCount: p.name === 'big' ? 2 : 1 })));
    const before = partition(items, 2).map((b) => b.names.filter((n) => parseShardItem(n).slice).join());
    const after = placeItems(items, 2, densityCap(repairFixture, 2)).map((b) => b.names.filter((n) => parseShardItem(n).slice).join());
    if (before.join('|') !== after.join('|')) throw new Error(`density repair: a slice moved (${before.join('|')} -> ${after.join('|')})`);
  });

  // The floor a two-task package puts on the path is half its weight; a slice
  // puts its own weight there.
  check(() => {
    const [pairItem] = expandSlices([{ name: 'pair', weight: 100, sliceCount: 1, tasks: 2 }]);
    const [sliceItem] = expandSlices([{ name: 'big', weight: 300, sliceCount: 3, tasks: 2 }]);
    if (serialFloorOf(pairItem) !== 50 || serialFloorOf(sliceItem) !== 100) {
      throw new Error(`serial floor: a two-task 100s package read ${serialFloorOf(pairItem)}s, a 100s slice ${serialFloorOf(sliceItem)}s`);
    }
  });

  // Per-task floors (#36646): a whole package's row puts its heaviest task on
  // the path, a slice keeps its share of the weight, an empty row falls back.
  check(() => {
    const [rowItem] = expandSlices([{ name: 'pair', weight: 100, sliceCount: 1, tasks: 2, taskSeconds: { test: 90, 'test:repo': 10 } }]);
    const [rowSlice] = expandSlices([{ name: 'big', weight: 300, sliceCount: 3, tasks: 2, taskSeconds: { test: 290, 'test:repo': 10 } }]);
    const [emptyRow] = expandSlices([{ name: 'pair', weight: 100, sliceCount: 1, tasks: 2, taskSeconds: {} }]);
    const read = [serialFloorOf(rowItem), serialFloorOf(rowSlice), serialFloorOf(emptyRow)];
    if (read.join() !== '90,100,50') {
      throw new Error(`per-task floor: a row read ${read[0]}s (want 90), a sliced row ${read[1]}s (want 100), an empty row ${read[2]}s (want 50)`);
    }
  });
  check(() => {
    // NEEDED on the row: 1000s as `test` 900s + `test:repo` 100s is past 1.3 x
    // a 650s neighbour (845s) only when its row is read; split evenly it is
    // 500s, not the run's floor -- the shape that kept runtime whole.
    const run = (row) =>
      planShards([{ name: 'rt', weight: 1000, sliceCount: 2, tasks: 2, ...row }, mk('heavy', 650), ...Array.from({ length: 20 }, (_, i) => mk(`g${i}`, 100))], SHARD_COUNT)
        .decisions[0];
    const withRow = run({ taskSeconds: { test: 900, 'test:repo': 100 } });
    const evenSplit = run({});
    if (!withRow.needed || withRow.count !== 2 || evenSplit.needed) {
      throw new Error(`per-task NEEDED: ${renderSliceDecision(withRow)}; even split: ${renderSliceDecision(evenSplit)}`);
    }
  });
  check(() => {
    // The dataset's rows, checked at load: absent is a dataset from before the
    // field; a row for an unweighed package, a malformed row and a non-map are
    // refused by name.
    const pk = { a: 10 };
    const refuses = (raw, word) => {
      try {
        taskSecondsOfDataset(raw, pk, 'fixture.json');
      } catch (e) {
        return String(e.message).includes(word);
      }
      return false;
    };
    const absent = JSON.stringify(taskSecondsOfDataset(undefined, pk, 'fixture.json'));
    if (
      absent !== '{}' ||
      JSON.stringify(taskSecondsOfDataset({ a: { test: 9 } }, pk, 'fixture.json')) !== '{"a":{"test":9}}' ||
      !refuses({ ghost: { test: 1 } }, 'does not weigh') ||
      !refuses({ a: { test: -1 } }, 'not { task: seconds }') ||
      !refuses({ a: {} }, 'not { task: seconds }') ||
      !refuses([], 'must be a map')
    ) {
      throw new Error('per-task rows: taskSecondsOfDataset() accepted a malformed field or refused a valid one');
    }
  });
  check(() => {
    // The path main() runs: weighItems() carries the committed dataset's row
    // onto runtime, and the floor NEEDED reads for it is that row's heaviest
    // task, not its weight split over its two tasks.
    const { weighed } = weighItems([{ name: '@objectstack/runtime', path: 'packages/runtime' }], new Set(), timings, 'row pin');
    const row = timings.taskSeconds['@objectstack/runtime'];
    const [whole] = expandSlices(weighed.map((p) => ({ ...p, sliceCount: 1 })));
    if (!row || weighed[0].taskSeconds !== row || serialFloorOf(whole) !== Math.max(...Object.values(row))) {
      throw new Error(`per-task rows: runtime was weighed ${JSON.stringify(weighed[0])} against the dataset row ${JSON.stringify(row)}`);
    }
  });

  // THE MEASURED SHAPE, in miniature (merge_group 37875522518: the CLI alone,
  // 1739s, against five ~1400s bins of many packages). Bin sums read 1.17x,
  // inside the bound, which is the reading every PR and queue build paid ~31
  // minutes for; on the serial floor the package is 17x the next task, so the
  // run slices it, and the sliced split stays within the cap its own whole
  // split defines.
  const fillers = (n, w, prefix = 'f') => Array.from({ length: n }, (_, i) => mk(`${prefix}${String(i).padStart(2, '0')}`, w));
  const measuredShape = [{ name: 'big', weight: 1700, sliceCount: 3 }, ...fillers(70, 100)];
  check(() => {
    const cap = densityCap(measuredShape);
    const plan = planShards(measuredShape, SHARD_COUNT, { cap });
    const [d] = plan.decisions;
    if (!d.needed || !d.spreads || !d.withinCap || d.count !== 3) {
      throw new Error(`measured shape: one serial suite at 17x the next task was not sliced: ${renderSliceDecision(d)}`);
    }
    if (balanceOf(plan.bins).max > cap) {
      throw new Error(`measured shape: sliced, a shard carries ${balanceOf(plan.bins).max}s against the ${cap}s cap`);
    }
  });

  // Per run, not per dataset: a run without the package decides nothing, and a
  // run where another, unsliceable task sits within the bound of it keeps it
  // whole -- slicing cannot take the run below that task.
  check(() => {
    const plan = planShards(fillers(30, 100), SHARD_COUNT, { cap: Infinity });
    if (plan.decisions.length !== 0 || plan.items.some((i) => i.slice)) {
      throw new Error('per run: a run without the configured package sliced something');
    }
  });
  check(() => {
    const plan = planShards([{ name: 'big', weight: 400, sliceCount: 3 }, mk('heavy', 350), ...fillers(8, 100)], SHARD_COUNT);
    const [d] = plan.decisions;
    if (d.needed || d.count !== 1 || !renderSliceDecision(d).includes("not the run's floor")) {
      throw new Error(`per run: slicing a 400s suite beside an unsliceable 350s one was chosen: ${renderSliceDecision(d)}`);
    }
  });

  // Slices that cannot spread do not run in parallel, so they are not taken:
  // three slices across two shards stay whole. That is the shape that left the
  // nightly tiers' second shard empty while they read Test Core's map; they now
  // state their own slicing, pinned in the nightly battery below.
  check(() => {
    const [d] = planShards([{ name: 'big', weight: 1700, sliceCount: 3 }, mk('other', 100)], 2).decisions;
    if (!d.needed || d.spreads || d.count !== 1 || !renderSliceDecision(d).includes('cannot spread')) {
      throw new Error(`spread: 3 slices over 2 shards were not refused by name: ${renderSliceDecision(d)}`);
    }
  });

  // The committed dataset, split as CI splits a full run, takes the configured
  // count for every configured package it carries.
  check(() => {
    const wrong = datasetPlan.decisions.filter((d) => d.count !== FILE_SHARDED_PACKAGES[d.name]);
    if (datasetPlan.decisions.length !== Object.keys(FILE_SHARDED_PACKAGES).length || wrong.length > 0) {
      throw new Error(`dataset plan: ${datasetPlan.decisions.map(renderSliceDecision).join('; ') || 'no decision made'}`);
    }
  });

  // The path main() runs, on the real CLI: weighItems() reads its configured
  // count, test-file floor and task count from the tree, planShards() takes the
  // count, and partition() receives slices rather than one package-shaped lump.
  check(() => {
    const { weighed } = weighItems([{ name: '@objectstack/cli', path: 'packages/cli' }], new Set(), timings, 'plan pin');
    const { items, decisions } = planShards(weighed, SHARD_COUNT, { cap: datasetCap });
    const n = FILE_SHARDED_PACKAGES['@objectstack/cli'];
    if (items.length !== n || !items.every((i) => i.slice && i.pkg === '@objectstack/cli')) {
      throw new Error(`plan: the CLI alone on ${SHARD_COUNT} shards reached partition() as ${items.map((i) => i.name).join(', ')} (${decisions.map(renderSliceDecision).join('; ')})`);
    }
  });

  // -- THE `ui/` TREE IS TEST UI'S, NOT TEST CORE'S --------------------------
  //
  // The merged tree's `turbo ls` lists the ui ROOT package (path `ui`, another
  // name than `@object-ui/*`) and the members under it. Through planRun() --
  // the function main() runs -- none of them may reach a bin, and the
  // objectstack items must split exactly as they do with no `ui/` tree at all.
  battery('the `ui/` tree is Test UI\'s, not Test Core\'s (#25697)');
  {
    check(() => {
      const got = ['ui', 'ui/packages/types', 'ui/apps/console', 'uikit', 'packages/ui', 'packages/spec'].map(inUiTree);
      if (JSON.stringify(got) !== JSON.stringify([true, true, true, false, false, false])) {
        throw new Error(`ui tree: inUiTree answered ${JSON.stringify(got)}`);
      }
    });
    const coreItems = [
      { name: '@objectstack/spec', path: 'packages/spec' },
      { name: '@objectstack/cli', path: 'packages/cli' },
      { name: '@objectstack/core', path: 'packages/core' },
      { name: '@objectstack/ui-named', path: 'packages/ui' },
    ];
    const uiItems = [
      { name: 'object-ui-monorepo', path: 'ui' },
      { name: '@object-ui/types', path: 'ui/packages/types' },
      { name: '@object-ui/console', path: path.join(REPO_ROOT, 'ui', 'apps', 'console') },
    ];
    const doc = (list) => ({ packages: { count: list.length, items: list } });
    const corePlan = planRun(doc(coreItems), 'core only', SHARD_COUNT, { timings });
    const mergedPlan = planRun(doc([...uiItems, ...coreItems]), 'merged tree', SHARD_COUNT, { timings });
    const placedNames = (plan) => plan.bins.flatMap((bin) => bin.names);
    check(() => {
      const uiNames = new Set(uiItems.map((u) => u.name));
      const leaked = placedNames(mergedPlan).filter((n) => uiNames.has(parseShardItem(n).name));
      if (leaked.length > 0) throw new Error(`ui tree: ${leaked.join(', ')} reached a Test Core bin`);
    });
    check(() => {
      if (mergedPlan.uiTree !== uiItems.length) {
        throw new Error(
          `ui tree: planRun reported ${mergedPlan.uiTree} dropped, expected ${uiItems.length} (an absolute path too)`
        );
      }
    });
    check(() => {
      if (JSON.stringify(mergedPlan.bins) !== JSON.stringify(corePlan.bins)) {
        throw new Error('ui tree: dropping the ui members changed how the objectstack items split');
      }
    });
    check(() => {
      if (corePlan.uiTree !== 0 || !placedNames(corePlan).includes('@objectstack/ui-named')) {
        throw new Error('ui tree: a package outside `ui/` whose path merely contains "ui" was dropped');
      }
    });
    check(() => {
      const kept = withoutUiTree([{ name: 'no-path' }, ...uiItems]);
      if (kept.dropped !== uiItems.length || kept.kept.length !== 1) {
        throw new Error('ui tree: an entry with no path must be kept for weighItems() to refuse, not dropped');
      }
    });
  }

  // -- A DOCUMENT STATES ITS OWN SLICING: THE NIGHTLY TIERS -----------------
  //
  // The nightly tiers' shard count is their own (test-nightly-tiers.yml), and
  // their one tier-owning package must land a slice on EVERY shard: a shard the
  // split leaves empty runs nothing and reads green, while the other carries the
  // whole tier toward its timeout. The live pins at the end drive the nightly's
  // own document, read from the live tree, through planRun() -- the function
  // main() runs -- at the shard count the nightly workflow declares, so a change
  // on either side that empties a shard again reds here, on its own pull
  // request, instead of on the night the first shard is killed.
  battery('a document states its own slicing: the nightly tiers');

  const emptyShardsOf = (bins) => bins.flatMap((b, i) => (b.names.length === 0 ? [i + 1] : []));
  const cliItems = [{ name: '@objectstack/cli', path: 'packages/cli' }];

  // Absent, the key changes nothing: a Test Core document slices by
  // FILE_SHARDED_PACKAGES through the same planRun() main() runs.
  check(() => {
    if (readSliceAcrossShards({ packages: { items: cliItems } }, cliItems, 'no key') !== null) {
      throw new Error('slice across shards: a document without the key read as stating a slicing');
    }
    const plan = planRun({ packages: { count: 1, items: cliItems } }, 'test core shape', SHARD_COUNT, { timings });
    const n = FILE_SHARDED_PACKAGES['@objectstack/cli'] ?? 1;
    if (plan.acrossShards !== null || plan.weighted.length !== n) {
      throw new Error(
        `slice across shards: a document without the key no longer slices by FILE_SHARDED_PACKAGES ` +
          `(${plan.weighted.map((i) => i.name).join(', ')}, expected ${n} item(s))`
      );
    }
  });

  // Present, it is asserted: each malformed shape is refused, naming the key
  // and, where there is one, the offending package.
  for (const [label, value, subject] of [
    ['not an array', '@objectstack/cli', null],
    ['a non-string entry', [7], null],
    ['an empty name', [''], null],
    ['a duplicate name', ['@objectstack/cli', '@objectstack/cli'], '@objectstack/cli'],
    ['a package the document does not list', ['@objectstack/spec'], '@objectstack/spec'],
  ]) {
    check(() => {
      let message = null;
      try {
        readSliceAcrossShards({ packages: { items: cliItems }, [SLICE_ACROSS_SHARDS_KEY]: value }, cliItems, 'bad doc');
      } catch (e) {
        message = e.message;
      }
      if (message === null || !message.includes(SLICE_ACROSS_SHARDS_KEY) || (subject && !message.includes(subject))) {
        throw new Error(`slice across shards: ${label} was not refused by name (${JSON.stringify(message ?? 'no throw')})`);
      }
    });
  }

  // N ways, N the run's shard count; a one-shard run cuts nothing.
  check(() => {
    const one = sliceMapForRun(['a'], 1);
    const two = sliceMapForRun(['a', 'b'], 2);
    if (Object.keys(one).length !== 0 || Object.keys(two).length !== 2 || two.a !== 2 || two.b !== 2) {
      throw new Error(`slice across shards: the run map read ${JSON.stringify(one)} at 1 shard, ${JSON.stringify(two)} at 2`);
    }
  });

  // One heavy package named, at several shard counts: every shard carries
  // exactly one slice, and the slices are the 1..N of one cut.
  for (const n of [2, 3, 4]) {
    check(() => {
      const map = sliceMapForRun(['big'], n);
      const { bins } = planShards([{ name: 'big', weight: 1700, sliceCount: map.big }], n);
      const got = bins.map((b) => b.names.join(',')).sort();
      const want = Array.from({ length: n }, (_, i) => formatShardItem('big', { index: i + 1, count: n })).sort();
      if (emptyShardsOf(bins).length > 0 || got.join('|') !== want.join('|')) {
        throw new Error(`slice across shards: one package over ${n} shards split as [${got.join(' | ')}]`);
      }
    });
  }

  // The control: the predicate above SEES the failure shape. A configured 3
  // over 2 shards -- the nightly while it read Test Core's map -- leaves one
  // shard empty, so the live pins below can go red.
  check(() => {
    const { bins } = planShards([{ name: 'big', weight: 1700, sliceCount: 3 }], 2);
    if (emptyShardsOf(bins).length !== 1) {
      throw new Error(`slice across shards: the control split [${bins.map((b) => b.names.join(',')).join(' | ')}] shows no empty shard`);
    }
  });

  // The nightly workflow's shard count, read back the way pin 4 reads ci.yml's,
  // and the invocation the live pins stand in for: the shards are partitioned
  // from `nightly-tiers.mjs --packages` at `--shard <k>/<matrix size>`.
  const nightlyYml = readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'test-nightly-tiers.yml'), 'utf8');
  const nightlyMatrix = /^\s*shard:\s*\[([^\]]*)\]/m.exec(nightlyYml);
  check(() => {
    if (!nightlyMatrix) throw new Error('test-nightly-tiers.yml: could not find the nightly shard matrix to compare against');
  });
  const nightlyShards = nightlyMatrix[1].split(',').filter((s) => s.trim() !== '').length;
  check(() => {
    if (!nightlyYml.includes(`--shard \${{ matrix.shard }}/${nightlyShards}`)) {
      throw new Error(`test-nightly-tiers.yml: the partitioner is not invoked with --shard <n>/${nightlyShards}, the matrix's size`);
    }
    if (!nightlyYml.includes('node scripts/nightly-tiers.mjs --packages')) {
      throw new Error('test-nightly-tiers.yml: the shards are no longer partitioned from `nightly-tiers.mjs --packages`, the document these pins drive');
    }
  });

  // THE LIVE PINS: the nightly's document from the live tree, at the workflow's
  // shard count, through the path main() runs.
  const nightlyDoc = packageListDocument();
  const nightlyPlan = planRun(nightlyDoc, 'the nightly document', nightlyShards, { timings });
  const nightlyOwn = nightlyDoc[OWN_SHARD_KEY] ?? [];
  const nightlyShared = nightlyShards - nightlyOwn.length;
  check(() => {
    const listed = nightlyDoc.packages.items.map((i) => i.name);
    const named = nightlyDoc[SLICE_ACROSS_SHARDS_KEY];
    const both = Array.isArray(named) ? [...named, ...nightlyOwn].sort() : null;
    if (!both || both.join('|') !== [...listed].sort().join('|') || !named.includes('@objectstack/cli')) {
      throw new Error(
        `nightly document: ${SLICE_ACROSS_SHARDS_KEY} is ${JSON.stringify(named)} and ${OWN_SHARD_KEY} ` +
          `${JSON.stringify(nightlyOwn)} for the tier-owning packages ${JSON.stringify(listed)} -- each must be ` +
          `named by exactly one of the two, the CLI by ${SLICE_ACROSS_SHARDS_KEY}`
      );
    }
  });
  check(() => {
    const empty = emptyShardsOf(nightlyPlan.bins);
    if (empty.length > 0) {
      throw new Error(
        `nightly: the live document at the workflow's ${nightlyShards} shards leaves shard(s) ${empty.join(', ')} ` +
          `with nothing to run, while the split is [${nightlyPlan.bins.map((b) => b.names.join(',')).join(' | ')}] ` +
          `(${nightlyPlan.decisions.map(renderSliceDecision).join('; ') || 'no slicing decision'})`
      );
    }
  });
  check(() => {
    const perShard = nightlyPlan.bins.map((b) =>
      b.names.map(parseShardItem).filter((it) => it.name === '@objectstack/cli' && it.slice)
    );
    const shared = perShard.slice(0, nightlyShared);
    const indexes = shared.map((s) => (s.length === 1 && s[0].slice.count === nightlyShared ? s[0].slice.index : null));
    const want = Array.from({ length: nightlyShared }, (_, i) => i + 1);
    const ownAlone = nightlyOwn.every((name, i) => nightlyPlan.bins[nightlyShared + i]?.names.join('|') === name);
    if (nightlyShared >= 2 && ([...indexes].sort((a, b) => a - b).join(',') !== want.join(',') || !ownAlone)) {
      throw new Error(
        `nightly: the CLI does not reach the ${nightlyShared} shard(s) ${OWN_SHARD_KEY} leaves of the workflow's ` +
          `${nightlyShards} as one distinct slice each, with ${JSON.stringify(nightlyOwn)} alone on the rest ` +
          `([${nightlyPlan.bins.map((b) => b.names.join(',')).join(' | ')}])`
      );
    }
  });
  // The reason a package is reserved a shard is the preparation its shard alone
  // pays, so the workflow's preparation step must name exactly those packages:
  // a step preparing a package that rides beside a CLI slice is the cost the
  // reservation exists to keep off that slice's shard.
  check(() => {
    const prepare = /- name: Prepare the showcase browser smoke[\s\S]*?(?=\n {6}- name: )/.exec(nightlyYml)?.[0] ?? '';
    const prepared = [...prepare.matchAll(/grep -qE '\^(@[^(' ]+)\(/g)].map((m) => m[1]).sort();
    if (prepared.length === 0 || prepared.join('|') !== [...nightlyOwn].sort().join('|')) {
      throw new Error(
        `test-nightly-tiers.yml: the browser-smoke preparation step prepares ${JSON.stringify(prepared)}, but the ` +
          `nightly document reserves a shard for ${JSON.stringify(nightlyOwn)} -- the two must name the same packages`
      );
    }
  });

  // -- A DOCUMENT RESERVES A SHARD: `ownShard` ------------------------------
  //
  // The nightly's showcase smoke pays a shard-level preparation no weight here
  // models, so the document keeps it alone on a shard and the CLI is cut across
  // the rest. Fixtures on the two live package paths, through planRun().
  battery('a document reserves a shard of its own: ownShard');

  const ownItems = [
    { name: '@objectstack/example-showcase', path: 'examples/app-showcase' },
    { name: '@objectstack/cli', path: 'packages/cli' },
  ];
  const ownDoc = (extra) => ({ packages: { count: 2, items: ownItems }, ...extra });
  const splitOf = (plan) => plan.bins.map((b) => b.names.join(','));

  // Absent, the key changes nothing: the plan is the one the document without
  // it always produced, and no shard is reserved.
  check(() => {
    const plain = planRun(ownDoc({ [SLICE_ACROSS_SHARDS_KEY]: ['@objectstack/cli'] }), 'no reservation', 3, { timings });
    const empty = planRun(
      ownDoc({ [SLICE_ACROSS_SHARDS_KEY]: ['@objectstack/cli'], [OWN_SHARD_KEY]: [] }),
      'empty reservation',
      3,
      { timings }
    );
    if (plain.ownShard.length !== 0 || splitOf(plain).join('|') !== splitOf(empty).join('|')) {
      throw new Error(`own shard: an absent or empty ${OWN_SHARD_KEY} changed the split ([${splitOf(plain).join(' | ')}])`);
    }
  });

  // Present, it is asserted: each malformed shape is refused, naming the key.
  for (const [label, extra, n] of [
    ['not an array', { [OWN_SHARD_KEY]: '@objectstack/example-showcase' }, 3],
    ['a non-string entry', { [OWN_SHARD_KEY]: [7] }, 3],
    ['an empty name', { [OWN_SHARD_KEY]: [''] }, 3],
    ['a duplicate name', { [OWN_SHARD_KEY]: ['@objectstack/example-showcase', '@objectstack/example-showcase'] }, 3],
    ['a package the document does not list', { [OWN_SHARD_KEY]: ['@objectstack/spec'] }, 3],
    [
      'a package also cut across shards',
      { [SLICE_ACROSS_SHARDS_KEY]: ['@objectstack/cli'], [OWN_SHARD_KEY]: ['@objectstack/cli'] },
      3,
    ],
    ['as many reservations as shards', { [OWN_SHARD_KEY]: ['@objectstack/example-showcase'] }, 1],
  ]) {
    check(() => {
      let message = null;
      try {
        planRun(ownDoc(extra), 'bad doc', n, { timings });
      } catch (e) {
        message = e.message;
      }
      if (message === null || !message.includes(OWN_SHARD_KEY)) {
        throw new Error(`own shard: ${label} was not refused by name (${JSON.stringify(message ?? 'no throw')})`);
      }
    });
  }

  // The reserved package is alone on the last shard, and the CLI is cut across
  // the shards it leaves -- N - 1 ways, one distinct slice on each.
  for (const n of [3, 4]) {
    check(() => {
      const plan = planRun(
        ownDoc({ [SLICE_ACROSS_SHARDS_KEY]: ['@objectstack/cli'], [OWN_SHARD_KEY]: ['@objectstack/example-showcase'] }),
        'reserved',
        n,
        { timings }
      );
      const want = [
        ...Array.from({ length: n - 1 }, (_, i) => formatShardItem('@objectstack/cli', { index: i + 1, count: n - 1 })),
        '@objectstack/example-showcase',
      ];
      if (splitOf(plan).join('|') !== want.join('|')) {
        throw new Error(`own shard: at ${n} shards the split is [${splitOf(plan).join(' | ')}], expected [${want.join(' | ')}]`);
      }
    });
  }

  // The control: without the reservation the showcase rides beside the first
  // CLI slice -- the placement that put its preparation on the heaviest shard.
  check(() => {
    const plan = planRun(
      ownDoc({ [SLICE_ACROSS_SHARDS_KEY]: ['@objectstack/example-showcase', '@objectstack/cli'] }),
      'control',
      3,
      { timings }
    );
    const withShowcase = plan.bins.find((b) => b.names.includes('@objectstack/example-showcase'));
    if (!withShowcase || withShowcase.names.length < 2) {
      throw new Error(`own shard: the control split [${splitOf(plan).join(' | ')}] does not show the showcase sharing a shard`);
    }
  });

  // A reserved package the run excludes would leave its shard running nothing.
  check(() => {
    let message = null;
    try {
      planRun(
        ownDoc({ [SLICE_ACROSS_SHARDS_KEY]: ['@objectstack/cli'], [OWN_SHARD_KEY]: ['@objectstack/example-showcase'] }),
        'excluded',
        3,
        { timings, excluded: new Set(['@objectstack/example-showcase']) }
      );
    } catch (e) {
      message = e.message;
    }
    if (message === null || !message.includes('would run nothing')) {
      throw new Error(`own shard: an excluded reserved package was not refused (${JSON.stringify(message ?? 'no throw')})`);
    }
  });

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
      `partition-test-shards self-test floor (${floorFailures.length} breach(es)):\n` +
        floorFailures.map((f) => `  - ${f}`).join('\n') +
        '\n  A battery at or below its floor means cases STOPPED RUNNING -- the battery is the bug, ' +
        'not the number. Find what stopped registering (an early return, a deleted block, a guard ' +
        'that now skips) and restore it.'
    );
  }

  console.log(
    `partition-test-shards: self-test OK (${datasetPackages.length} measured packages ` +
      `-> ${datasetItems.length} shard items, ${SHARD_COUNT} shards, ` +
      `max/mean ${balance.ratio.toFixed(2)}x <= ${MAX_SHARD_OVER_MEAN}x, floor ${balance.floor.toFixed(0)}s, ` +
      `bins ${balance.totals.map((t) => t.toFixed(2)).join('/')}s within the ${datasetCap.toFixed(2)}s density cap` +
      // Named only when the bare cap did not decide, so the line never claims a cap the bins exceed.
      (balance.max > datasetCap
        ? ` plus its ${closureAllowance(datasetItems, SHARD_COUNT).toFixed(2)}s declaration-closure allowance`
        : '') +
      `, whole legs ${wholeLeg.sums.map((t) => t.toFixed(0)).join('/')}s within ${WHOLE_LEG_CAP_SECONDS}s, ` +
      `file-level slices: ` +
      `${datasetPlan.decisions.filter((d) => d.count > 1).map((d) => `${d.name} x${d.count}`).join(', ') || 'none'})`
  );

  return SELF_TEST_VERDICT;
}

// `--check-drift`: the shard just measured itself, so read that back.
//
// Every verdict this prints is one of exactly four -- OK, WARN, DRIFT and NOT
// MEASURED (renderDriftVerdict) -- and none of them exits non-zero: only a
// refusal does (parseDriftArgs, an unreadable dataset or run summary). WARN is
// the annotation tier under DRIFT (WARN_MEASURED_OVER_PREDICTED), DRIFT is the
// upper one, and NOT MEASURED is a first-class verdict rather than a quiet
// pass. A shard whose test tasks were all cache replays has said nothing about
// the dataset, and reporting that as OK is the #4690 shape -- a check that read
// nothing reporting as a check that found nothing wrong.
//
// `--event` is required: the run's event is named in the mode line every verdict
// prints, and a missing one is refused by timingGateMode rather than
// defaulted (no event changes the verdict: "TIMING IS A READING").
export function parseDriftArgs(argv) {
  const inputs = [];
  let label = 'this shard';
  let event = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check-drift') continue;
    else if (arg === '--label') label = argv[++i];
    else if (arg === '--event') event = argv[++i];
    else if (arg.startsWith('--')) throw new Error(`unrecognized argument: ${arg}`);
    else inputs.push(arg);
  }
  timingGateMode(event);
  return { inputs, label, event };
}

function checkDrift(argv) {
  const { inputs, label, event } = parseDriftArgs(argv);
  if (inputs.length === 0) {
    console.error(
      'usage: partition-test-shards.mjs --check-drift <run-summary.json>... --event <github.event_name> [--label <text>]'
    );
    process.exit(1);
  }
  // A package normally appears in exactly one summary -- it runs on exactly one
  // shard -- so this merge is for the case where it does not (a directory
  // holding several runs, or every shard's summary handed over at once). The
  // LONGEST window wins, deliberately unlike the generator's median: the
  // generator is choosing a weight to balance FUTURE splits with, where one
  // unlucky leg must not ratchet the dataset upward forever, while this is
  // asking whether a shard fits inside a wall, and the leg that answers that is
  // the slow one.
  const merged = new Map();
  // What the summaries say each package was RUN as. A shard that carries a
  // file-level slice writes two summaries -- one per turbo invocation -- and
  // only the slice leg's tasks carry the slice (an `OS_TEST_SHARD` digest, or
  // `--shard=k/n` on a passthrough run), so this is per package and
  // comes from the run rather than from FILE_SHARDED_PACKAGES. A package absent
  // here ran whole; that is a reading, not a default.
  const observedSlices = new Map();
  for (const input of inputs) {
    const { samples, slices } = samplesFromSummary(JSON.parse(readFileSync(input, 'utf8')), input);
    for (const [name, seconds] of samples) {
      merged.set(name, Math.max(merged.get(name) ?? 0, seconds));
    }
    for (const [name, slice] of slices ?? []) observedSlices.set(name, slice);
  }
  const timings = loadTimings();
  const report = driftReport(merged, timings, MAX_MEASURED_OVER_PREDICTED, observedSlices);
  const rendered = renderDriftVerdict(report, label, event);
  for (const line of rendered.out) console.log(line);
  for (const line of rendered.err) console.error(line);
  if (rendered.exitCode !== 0) process.exit(rendered.exitCode);
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    if (selfTest() !== SELF_TEST_VERDICT) {
      console.error(
        '\n✗ partition-test-shards self-test: selfTest() returned without reaching its verdict,\n'
          + 'so no success line was printed. Exiting 0 here would report a self-test\n'
          + 'that never finished as a self-test that passed.\n',
      );
      process.exit(1);
    }
    return;
  }
  if (argv.includes('--check-drift')) {
    checkDrift(argv);
    return;
  }

  let listPath = null;
  let shardSpec = null;
  const excluded = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--shard') shardSpec = argv[++i];
    else if (arg === '--exclude') excluded.add(argv[++i]);
    else if (!arg.startsWith('--') && listPath === null) listPath = arg;
    else throw new Error(`unrecognized argument: ${arg}`);
  }
  const shardMatch = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shardSpec ?? '');
  if (!listPath || !shardMatch) {
    console.error('usage: partition-test-shards.mjs <turbo-ls.json> --shard N/M [--exclude <pkg>]...');
    process.exit(1);
  }
  const shardIndex = Number(shardMatch[1]);
  const shardCount = Number(shardMatch[2]);
  if (shardIndex > shardCount) throw new Error(`--shard ${shardSpec}: index exceeds count`);

  const parsed = JSON.parse(readFileSync(listPath, 'utf8'));
  const { bins, weighted, decisions, estimated, packages, cap, acrossShards, ownShard, uiTree } = planRun(
    parsed,
    listPath,
    shardCount,
    { excluded }
  );
  const mine = bins[shardIndex - 1];
  // The ratio grades what weights placed: the shared shards. A reserved shard is
  // the document's placement, and its package's weight is not what it costs.
  const sharedCount = shardCount - ownShard.length;
  const { max, mean, ratio } = balanceOf(bins.slice(0, sharedCount));
  // Printed on every shard, not just the imbalanced one, and printed as the
  // RATIO the acceptance bound is written in: the per-shard numbers alone never
  // said whether the split was balanced, which is why #10472's imbalance had to
  // be found by reading six job durations side by side after the fact. The
  // density cap is printed beside the bins it bounds (#22075).
  console.error(
    `shard ${shardSpec}: ${mine.names.length}/${weighted.length} items ` +
      `(${weighted.filter((w) => w.slice).length} of them file-level slices of ${packages} package(s)), ` +
      `${mine.total.toFixed(1)}s predicted (all bins: ${bins.map((b) => b.total.toFixed(0)).join('/')}s; ` +
      `max/mean ${ratio.toFixed(2)}x of the ${MAX_SHARD_OVER_MEAN}x bound` +
      `${ownShard.length > 0 ? ` over the ${sharedCount} shared shard(s)` : ''}, max ${max.toFixed(0)}s, mean ${mean.toFixed(0)}s; ` +
      `density cap ${cap.toFixed(2)}s; ` +
      `whole leg up to ${legPeakGb(mine.names.filter((n) => !parseShardItem(n).slice)).toFixed(1)} GB at once of the ${LEG_PEAK_CAP_GB} GB cap; ` +
      `${packages - estimated} measured, ${estimated} estimated from test-file count)`
  );
  // Only a document that states its own slicing prints this, so a Test Core
  // shard's log is unchanged; the nightly's says where its slice count came from.
  if (acrossShards !== null) {
    let what;
    if (acrossShards.length === 0) what = 'names no package';
    else if (shardCount < 2) what = `${acrossShards.join(', ')}, but a one-shard run cuts nothing`;
    else if (sharedCount < 2) what = `${acrossShards.join(', ')}, but one shared shard cuts nothing`;
    else if (ownShard.length > 0) what = `${acrossShards.join(', ')} cut ${sharedCount} ways, one slice per shard ${OWN_SHARD_KEY} leaves`;
    else what = `${acrossShards.join(', ')} cut ${shardCount} ways, one slice per shard of this run`;
    console.error(
      `  slicing map: the document's ${SLICE_ACROSS_SHARDS_KEY} -- ${what}; ` +
        "FILE_SHARDED_PACKAGES (Test Core's map) does not apply to this run"
    );
  }
  // Only a document that reserves a shard prints this.
  for (const [i, name] of ownShard.entries()) {
    console.error(`  own shard: ${name} runs whole and alone on shard ${sharedCount + i + 1}/${shardCount} (the document's ${OWN_SHARD_KEY})`);
  }
  // Only a document listing `ui/` members prints this, so today's log is unchanged.
  if (uiTree > 0) {
    console.error(`  ui/ tree: ${uiTree} member(s) not partitioned here -- Test UI runs them`);
  }
  for (const d of decisions) console.error(`  slicing: ${renderSliceDecision(d)}`);
  for (const name of mine.names) console.log(name);
}

// Entry-point guard, not decoration: scripts/measure-test-shard-timings.mjs
// imports countTestFiles from here, and an unguarded `main()` would run the
// argument parser (and exit 1 on "no shard given") on that import.
//
// Through `isEntrypoint`, never a hand-typed `process.argv[1]` comparison:
// node resolves symlinks for the module graph but leaves `argv[1]` as typed,
// so the hand-rolled form answers `false` through a symlink and this script
// does NOTHING -- exit 0, no output, which here means a shard that printed no
// package list. `check:entry-guard` enforces the single spelling; see
// scripts/invoked-as.mjs for the measured failure modes.
if (isEntrypoint(import.meta.url)) {
  main();
}
