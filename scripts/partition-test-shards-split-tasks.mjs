// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// partition-test-shards-split-tasks -- the two things the Test Core partitioner
// needs to know about a package whose suite runs as `test` + `test:repo`
// (#16466) once such a package is sliced (#36646, A1+ PR 2, ruling records
// 7511834794 and 7528888514): which slice runs its `test:repo`, read back from
// ci.yml, and the dataset's per-task rows, checked at load. Split out of
// scripts/partition-test-shards.mjs (over 1,000 lines, os-dev.md's large-file
// rule), which imports both, re-exports them and carries their self-test
// cases. Nothing here reads the file system or the network: the callers hand in
// ci.yml's text and the parsed dataset.

// ── A SLICED PACKAGE'S `test:repo` RUNS ON EXACTLY ONE SLICE (#36646) ────────
//
// Six packages split their suite into `test` and `test:repo` (#16466), and a
// sliced package is in no shard's whole-package leg: its slices run in
// ci.yml's slice leg, which until runtime was sliced ran `test` alone -- fine
// for the CLI, which has no `test:repo`, and silent coverage loss for any
// split package cut after it: every run that slices it would drop its
// repo-scanning tests, green (analysis 7510314851's axis ③). So the slice leg
// runs `test test:repo` on slice SLICE_REPO_TASK_INDEX and `test` on every
// other. `test:repo` declares no OS_TEST_SHARD (turbo.json), so strict env mode
// strips the slice from it and it runs whole -- on one slice, once per run.
//
// The generator needs nothing new for it: a slice summary carrying `test:repo`
// beside its sliced `test` folds both into that slice's window
// (samplesFromSummary decodes the slice from the `test` leg), and the slices of
// one run are summed, so the package's weight and its per-task row come out
// whole. In the plan a slice is still weighed at weight / n, so the slice that
// carries `test:repo` is modelled light by that task's share (runtime on the
// 2026-12-14 dataset: 821.33s run against 775.57s modelled, 6%).
//
// judgeSliceRepoLeg() reads ci.yml back: the index is declared once, equal to
// this constant, and the slice leg's turbo run takes its tasks from the one
// switch that adds `test:repo` on that index only. A SPELLING check, like
// judgeSliceWiring(): it proves the leg is written that way, not that turbo
// ran it.
export const SLICE_REPO_TASK_INDEX = 1;
const SLICE_REPO_INDEX_LINE = /^\s*SLICE_REPO_TASK_INDEX=(\S*)\s*$/gm;
const SLICE_REPO_SWITCH =
  `SLICE_TASKS=test\n` +
  `if [ "\${SLICE%%/*}" = "$SLICE_REPO_TASK_INDEX" ]; then SLICE_TASKS='test test:repo'; fi\n` +
  `set -- env "OS_TEST_SHARD=$SLICE" pnpm turbo run $SLICE_TASKS "--filter=$PKG" `;
export function judgeSliceRepoLeg(ciYml, index = SLICE_REPO_TASK_INDEX) {
  const problems = [];
  const declared = [...ciYml.matchAll(SLICE_REPO_INDEX_LINE)].map((m) => m[1]);
  if (declared.length !== 1) {
    problems.push(
      `ci.yml declares SLICE_REPO_TASK_INDEX ${declared.length} times (want exactly once, in the Test Core slice leg).`
    );
  } else if (declared[0] !== String(index)) {
    problems.push(
      `ci.yml's SLICE_REPO_TASK_INDEX is ${JSON.stringify(declared[0])}, the partitioner's is ${index} -- ` +
        'the slice that runs `test:repo` must be one both name.'
    );
  }
  const unindented = ciYml.split('\n').map((l) => l.trim()).join('\n');
  if (!unindented.includes(SLICE_REPO_SWITCH)) {
    problems.push(
      'ci.yml\'s slice leg does not take its turbo tasks from the SLICE_REPO_TASK_INDEX switch ' +
        '(`SLICE_TASKS=test`, then `test test:repo` on that slice only, then `pnpm turbo run $SLICE_TASKS`): ' +
        'a sliced split package would run its `test:repo` on no slice or on every slice.'
    );
  }
  return problems;
}

// The dataset's per-task rows (`taskSeconds`, written by
// measure-test-shard-timings-task-seconds.mjs), checked at load, for the
// partitioner's serialFloorOf(). ABSENT is a dataset written before the field:
// every package then falls back to the even split, and the result is an empty
// map. PRESENT is
// asserted like `packages`, loudly: a map of package -> { task: seconds }, each
// row naming a package `packages` weighs and holding at least one finite,
// non-negative entry -- a malformed row would otherwise read as a floor of
// -Infinity or NaN and quietly stop NEEDED and pin 3c from seeing its package.
export function taskSecondsOfDataset(raw, packages, timingsPath) {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${timingsPath}: taskSeconds must be a map of package -> { task: seconds }, got ${JSON.stringify(raw)}`);
  }
  for (const [name, row] of Object.entries(raw)) {
    if (!Object.hasOwn(packages, name)) {
      throw new Error(`${timingsPath}: taskSeconds carries a row for ${name}, which \`packages\` does not weigh`);
    }
    const entries = row !== null && typeof row === 'object' && !Array.isArray(row) ? Object.values(row) : [];
    if (entries.length === 0 || entries.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v < 0)) {
      throw new Error(`${timingsPath}: taskSeconds row for ${name} is ${JSON.stringify(row)}, not { task: seconds }`);
    }
  }
  return raw;
}
