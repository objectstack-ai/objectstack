// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48059] The seed datasets an app needs on every installation: the ones that
 * declare `sample: false` (`SeedSchema`). Every other dataset is sample data.
 *
 * The one reading of the key, for every door that treats the two apart: the
 * loader and the purge, and an install or a start without sample data.
 */

/** Does `dataset` say its rows are no sample data? */
export function isNeededSeed(dataset: unknown): boolean {
  return (dataset as { sample?: unknown } | null | undefined)?.sample === false;
}

/**
 * The datasets of `datasets` a load without the sample data loads: the needed
 * ones, in their order. A `dependsOn` name that only the sample data seeds is
 * left out of them: the loader refuses a whole load over a name that none of
 * its datasets seeds, and here that order has nothing to order.
 */
export function neededSeeds<T>(datasets: readonly T[]): T[] {
  const needed = datasets.filter(isNeededSeed);
  const objectOf = (dataset: T): unknown => (dataset as { object?: unknown }).object;
  const seeded = new Set(needed.map(objectOf));
  const sampled = new Set(datasets.map(objectOf).filter((object) => !seeded.has(object)));
  return needed.map((dataset) => {
    const { dependsOn } = dataset as { dependsOn?: unknown };
    if (!Array.isArray(dependsOn) || !dependsOn.some((object) => sampled.has(object))) return dataset;
    return { ...dataset, dependsOn: dependsOn.filter((object) => !sampled.has(object)) };
  });
}
