// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { StoredHookRow } from '@objectstack/core';

type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);
const has = (row: Row, column: string): boolean => Object.prototype.hasOwnProperty.call(row, column);

/** Surely one stored value: strict equality, two dates of one instant, or no value on either side. */
function sameValue(before: unknown, after: unknown): boolean {
  if (before === after || (before == null && after == null)) return true;
  return before instanceof Date && after instanceof Date && before.getTime() === after.getTime();
}

/**
 * Could an update have changed one of `columns`? Only the row as stored, before
 * and after (`storedHookRow`), can answer no, whatever an app's hook answers.
 * Every doubt answers yes, which costs a recompute that finds nothing:
 *
 *  - a side that is no row, a column the row after lacks, one value in two
 *    spellings. A column the row before lacks had no value: some stores keep
 *    no key for one, and the row after then answers null;
 *  - a payload that cannot be read, or that names a column both sides hold with
 *    one value. The row before the write is read ahead of the statement, so
 *    another write may have landed between the two.
 *
 * A context no engine dispatched has neither side; there the payload answers.
 */
export function canHaveChanged({ previous, result }: StoredHookRow, payload: unknown, columns: readonly string[]): boolean {
  if (!isRow(payload) || columns.some((column) => has(payload, column))) return true;
  if (previous === undefined && result === undefined) return false;
  if (!isRow(previous) || !isRow(result)) return true;
  return columns.some((column) => (has(previous, column) && !has(result, column)) || !sameValue(previous[column], result[column]));
}
