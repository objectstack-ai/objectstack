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

/** The most comparands one read names: SQL Server takes 2,100 parameters in a request, the fewest of any driver here. */
const MAX_COMPARANDS = 2_000;

const iso = (ms: number): string => new Date(ms).toISOString();

/**
 * The rows the sealer has still to seal between `from` and `to`, as a filter:
 * each row at or past its own chain's cursor. A pass that finds none has no
 * window to walk, so it reads no window again (`sealer.ts`).
 *
 * `cursors` holds, by chain value (`null` is the deployment chain), each chain
 * with a cursor past `from`; any other chain's cursor is `from`. `sealedTo`,
 * the end of the last sealed window, is past every cursor. So a row is still to
 * seal when it is at or after `sealedTo`, when its chain is not in `cursors`,
 * or when it is at or after its chain's cursor there.
 *
 * Comparing a window's row count with what its checkpoints list does not answer
 * this: one row gone and one row of a new chain leave the count as it was.
 *
 * The filter may match a row the walk then turns down, which costs that walk's
 * reads. A chain value that is no text, or an empty one, is such a row where
 * the deployment chain is sealed. `null` when the chains are more than one read
 * can name; the caller then walks.
 */
export function rowsStillToSeal(
  chainField: string,
  from: number,
  sealedTo: number,
  to: number,
  cursors: ReadonlyMap<string | null, number>,
): Record<string, unknown> | null {
  const range = { created_at: { $gte: iso(from), $lt: iso(to) } };
  if (cursors.size === 0) return range;
  const names = [...cursors.keys()].filter((chain): chain is string => chain !== null);
  const other = names.length > 0 ? [{ [chainField]: { $nin: names } }] : [];
  // Whether NULL is "not in" a list differs by store, so the deployment chain is always named on its own.
  const arms: Record<string, unknown>[] = cursors.has(null)
    ? [{ $and: [...other, { [chainField]: { $null: false } }] }]
    : [...other, { [chainField]: { $null: true } }];
  arms.push({ created_at: { $gte: iso(sealedTo) } });

  const behind = new Map<number, (string | null)[]>();
  for (const [chain, cursor] of cursors) {
    if (cursor < sealedTo) behind.set(cursor, [...(behind.get(cursor) ?? []), chain]);
  }
  let comparands = names.length;
  for (const [cursor, chains] of behind) {
    const named = chains.filter((chain) => chain !== null);
    const past = { created_at: { $gte: iso(cursor) } };
    if (named.length > 0) arms.push({ $and: [past, { [chainField]: { $in: named } }] });
    if (named.length < chains.length) arms.push({ $and: [past, { [chainField]: { $null: true } }] });
    comparands += named.length + 2;
  }
  if (comparands > MAX_COMPARANDS) return null;
  return { $and: [range, { $or: arms }] };
}

/**
 * Whether a store takes two spellings of a chain for one, as a MySQL table
 * created with a collation that ignores case does. There {@link rowsStillToSeal}
 * can miss a chain that differs from a sealed one only so, while the sealer
 * itself compares chains exactly.
 *
 * It takes a row of [`from`, `to`) and asks for it again by other spellings of
 * its own chain: in the other case, with a space after it, and with a
 * zero-width space after it. The three between them show each collation that
 * folds letters, drops trailing spaces or passes over characters.
 */
export async function takesSpellingsForOne(
  chainField: string,
  from: number,
  to: number,
  firstOf: (where: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>,
): Promise<boolean> {
  const row = await firstOf({ $and: [{ created_at: { $gte: iso(from), $lt: iso(to) } }, { [chainField]: { $null: false } }] });
  const chain = row?.[chainField];
  if (row === undefined || typeof chain !== 'string') return false;
  const upper = chain.toUpperCase();
  const otherCase = upper === chain ? chain.toLowerCase() : upper;
  const others = [otherCase, `${chain} `, `${chain}\u200b`].filter((spelling) => spelling !== chain);
  return (await firstOf({ $and: [{ id: row.id }, { [chainField]: { $in: others } }] })) !== undefined;
}
