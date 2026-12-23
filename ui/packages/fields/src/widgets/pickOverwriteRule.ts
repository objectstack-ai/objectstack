/**
 * The overwrite rule of a lookup pick, in its own file because
 * `./lookupAutofill.js` is exported whole from the package entry and these are
 * internal: the declared pairs and the line grid's same-named copy read them.
 */

/** A target holding nothing a person could have written. */
export function isEmptyValue(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * May a pick write a cell or field that holds `held`? Only while it is empty,
 * or still holds the value an earlier pick filled in: `previous`, the record
 * the lookup held from an earlier pick, read at the same `source`. The one
 * rule of the declared pairs and of the line grid's same-named copy
 * (objectstack#43252).
 */
export function pickMayFill(held: unknown, source: string, previous: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return isEmptyValue(held) || (!!previous && source in previous && sameValue(held, previous[source]));
}

/**
 * The values picks filled into a line that its cells still hold, by cell: what
 * the line remembers after a pick wrote `patch` over `row`. A pick that writes
 * nothing into a cell (its amount is withheld, or its record lacks the field)
 * leaves the cell's value, and with it the fact that an earlier pick filled
 * it. A cell somebody wrote since the fill is forgotten.
 */
export function fillsAfterPick(
  earlier: Readonly<Record<string, unknown>>,
  row: Readonly<Record<string, unknown>>,
  patch: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const kept = Object.entries(earlier).filter(([cell, value]) => !(cell in patch) && sameValue(row[cell], value));
  return Object.fromEntries([...kept, ...Object.entries(patch).filter(([, value]) => !isEmptyValue(value))]);
}
