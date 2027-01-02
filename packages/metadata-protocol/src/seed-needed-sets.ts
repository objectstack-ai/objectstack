// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48059] The seed datasets an app needs on every installation: the ones that
 * declare `sample: false` (`SeedSchema`). Every other dataset is sample data.
 *
 * The server's reading of the key, for every door that treats the two apart:
 * the loader and the purge, and an install or a start without sample data. The
 * lint rules and the Console's install preview, which do not depend on this
 * package, test the same value themselves.
 */

/** Does `dataset` say its rows are no sample data? */
export function isNeededSeed(dataset: unknown): boolean {
  return (dataset as { sample?: unknown } | null | undefined)?.sample === false;
}

/** The sample datasets each dataset of {@link withoutSamples} was taken from, by the dataset itself. */
const SAMPLES_LEFT_OUT = new WeakMap<object, readonly unknown[]>();

/**
 * `needed`, marked as the datasets of a load that leaves `samples` out; it
 * filters nothing. The loader then knows such a row when a link names one
 * (`samplesLeftOutOf`): the link stays empty, and is no error of the load. Each
 * is a copy, so a load of the same datasets with their samples is told nothing.
 */
export function withoutSamples<T>(needed: readonly T[], samples: readonly unknown[]): T[] {
  return needed.map((dataset) => {
    const copy = { ...dataset };
    SAMPLES_LEFT_OUT.set(copy as object, samples);
    return copy;
  });
}

/** The sample datasets a load of `datasets` leaves out, as {@link withoutSamples} was told. */
export function samplesLeftOutOf(datasets: readonly unknown[]): unknown[] {
  return [...new Set(datasets.flatMap((dataset) => SAMPLES_LEFT_OUT.get(dataset as object) ?? []))];
}

/**
 * The datasets of `datasets` a load without the sample data loads: the needed
 * ones, in their order, each a copy that knows the others
 * ({@link withoutSamples}). A `dependsOn` name that only the sample data seeds
 * is left out of them: the loader refuses a whole load over a name that none of
 * its datasets seeds, and here that order has nothing to order.
 */
export function neededSeeds<T>(datasets: readonly T[]): T[] {
  const needed = datasets.filter(isNeededSeed);
  const samples = datasets.filter((dataset) => !isNeededSeed(dataset));
  const objectOf = (dataset: T): unknown => (dataset as { object?: unknown }).object;
  const seeded = new Set(needed.map(objectOf));
  const sampled = new Set(samples.map(objectOf).filter((object) => !seeded.has(object)));
  return withoutSamples(needed, samples).map((dataset) => {
    const own = dataset as { dependsOn?: unknown };
    if (Array.isArray(own.dependsOn)) own.dependsOn = own.dependsOn.filter((object) => !sampled.has(object));
    return dataset;
  });
}
