// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The guard of the walks over a ledger's hours: the sealer's (`sealer.ts`),
 * and the two of the check (`verifier.ts`). Each asks a store for its first row
 * at or after `from` and steps to the hour that row names. A store that keeps
 * times as text orders a row by its characters, so a text of another form can
 * stand in one hour and name another. Stepping to the hour it names would then
 * go back, or pass over the hours between.
 *
 * Answers whether the first row of a store, read at or after `from` with the
 * time `at`, is such a row: `at` is before `from`, or the store holds a row
 * between `from` and the hour `at` falls in, which starts at `hour`. A row the
 * store places after its own hour is met again from the next one, and is one
 * then. `from` `null` is a walk with no start.
 */
export async function isOrderedElsewhere(
  from: number | null,
  at: number,
  hour: number,
  holdsRowIn: (from: number | null, to: number) => Promise<boolean>,
): Promise<boolean> {
  if (from !== null && at < from) return true;
  return (from === null || hour > from) && holdsRowIn(from, hour);
}
