// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.
//
// measure-test-shard-timings-task-seconds -- the `taskSeconds` field of
// scripts/test-shard-timings.json (ruling record 7528888514), split out of
// scripts/measure-test-shard-timings.mjs (over 1,000 lines, os-dev.md's
// large-file rule). The generator threads the per-task readings through its own
// sampling passes and calls taskSecondsOf from buildDataset; this module only
// shapes the field and states its provenance. Nothing here reads the network or
// the file system, and nothing reads the field yet.

// Ruling record 7528888514 (option A of the A1+ PR 2 fork): RECORD each
// package's per-task durations, `test` and `test:repo` apart, so the weekly
// refresh measures them on a runner and the seat can judge per-task shard
// floors on numbers rather than on job-log readings. ⛔ NOTHING READS THIS
// FIELD YET -- not the partitioner, not `serialFloorOf`, not a pin, not the
// ceilings -- and no slicing rule, shard width or pin changes with it. A reader
// arrives only through its own ruled PR.
export const TASK_SECONDS_PROVENANCE =
  'taskSeconds: per package, each sampled task\'s weight apart (`test`, `test:repo`), in seconds -- the ' +
  'same rules as `packages`: a task\'s window counts only in a run where EVERY leg of its package was a ' +
  'cache MISS with exit 0; a file-sharded package\'s task is summed over the slices of ONE run, then the ' +
  'per-run sums are medianed across runs; a package in `carriedOver` carries its prior row unchanged on ' +
  'the same cache-HIT witness, and has no row when the prior dataset had none for it; `provisional` covers ' +
  'a package\'s row as it covers its weight. Recorded only: nothing reads it yet (ruling record 7528888514).';

// The `taskSeconds` field (ruling record 7528888514): name -> { task: seconds },
// packages sorted like `packages`, tasks in `sampledTasks` order (the generator's
// SAMPLED_TASKS, and its `median`, are passed in so this module imports nothing
// from the generator).
//
//   MEASURED  a package in `byTaskSample` -- the median of each task's per-run
//             readings, rounded to the cent exactly like the package weight.
//             Its readings were pushed with the package's own (collectSamples),
//             so they are cache-MISS, exit-0, slice-summed-per-run readings by
//             construction; no rule is re-derived here.
//   CARRIED   a package in `carriedOver` -- the prior dataset's row, unchanged,
//             on the same cache-HIT witness that carried the weight. A prior
//             row that is not a { task: non-negative number } map is skipped
//             the way a non-numeric prior weight is; a prior dataset with no
//             row for the package gives it none. ⛔ Never inferred from the
//             weight (a carried single-task package is NOT given
//             { test: weight }): an absent row says "not measured", which is
//             true, where an inferred one would be an estimate wearing a
//             measurement's name.
//
// A prior `taskSeconds` that is present but not a map is refused, like a prior
// `provisional` that is not a list: a shape this file did not write.
export function taskSecondsOf({ byTaskSample, packages, carriedOver, carryTaskSeconds = null, sampledTasks, median }) {
  if (carryTaskSeconds !== null && (typeof carryTaskSeconds !== 'object' || Array.isArray(carryTaskSeconds))) {
    throw new Error(
      `the prior dataset's \`taskSeconds\` is ${JSON.stringify(carryTaskSeconds)}, not a map of package -> ` +
        '{ task: seconds }. Refusing to carry from a shape this did not write.'
    );
  }
  const rows = new Map();
  for (const [name, byTask] of byTaskSample) {
    if (!Object.hasOwn(packages, name)) continue;
    const row = {};
    for (const taskName of sampledTasks) {
      if (byTask.has(taskName)) row[taskName] = Math.round(median(byTask.get(taskName)) * 100) / 100;
    }
    if (Object.keys(row).length > 0) rows.set(name, row);
  }
  if (carryTaskSeconds !== null) {
    for (const name of carriedOver) {
      const prior = carryTaskSeconds[name];
      if (prior === null || typeof prior !== 'object' || Array.isArray(prior)) continue;
      const keys = Object.keys(prior);
      if (keys.length === 0) continue;
      if (!keys.every((k) => sampledTasks.includes(k) && typeof prior[k] === 'number' && prior[k] >= 0)) continue;
      const row = {};
      for (const taskName of sampledTasks) if (Object.hasOwn(prior, taskName)) row[taskName] = prior[taskName];
      rows.set(name, row);
    }
  }
  const out = {};
  for (const name of [...rows.keys()].sort((a, b) => a.localeCompare(b, 'en'))) out[name] = rows.get(name);
  return out;
}
