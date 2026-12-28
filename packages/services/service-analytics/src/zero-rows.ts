// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Leaving out the rows whose every number is zero: the report switch
 * `hideZeroRows`, which reaches the executor as the selection member
 * `hideZeroRowsBy`.
 *
 * The member names the selected dimensions that make ONE drawn row. A flat
 * table draws a row per grid row and names them all; a cross-tab draws a row
 * per down-axis group and names those, so its row is kept or left out whole and
 * a zero cell of a kept row is still in the answer, as 0.
 *
 * "Zero" is judged here and nowhere else. The renderer never re-judges it, so
 * the table, its export and its page cannot disagree about a row.
 */

import type { DatasetMeasure } from '@objectstack/spec/ui';
import type { DatasetSelection } from '@objectstack/spec/contracts';
import { CURRENCY_FRACTION_DIGITS } from '@objectstack/spec/data';
import { datasetInvalidError } from './dataset-refusal.js';

/**
 * The decimal places a measure's value is zero at, for one row, or `undefined`
 * when only 0 itself is zero. The row is an input because a record-currency
 * amount names its currency per row.
 */
export type ZeroDecimals = (measure: string, row: Record<string, unknown>) => number | undefined;

/**
 * The decimal places for a computed value that states none: an average, a
 * derived measure, a sum over a field that declares no `scale`. Far below any
 * number a report draws, and above the noise of a double-precision sum while
 * its operands stay under about 10^9. Past that the noise shows and the row
 * stays listed, which is the safe direction. A tolerance for noise only, never
 * a display width: a field with no `scale` has none.
 */
export const UNDECLARED_ZERO_DECIMALS = 6;

/** What {@link zeroDecimalsFor} reads about the summed field. */
export interface SummedFieldFacts {
  /** The field's declared decimal places (`resolveFieldScale`), for a field of the base object. */
  scaleOf(field: string): number | undefined;
  /** The currency the measure's column carries: one code, or the column that holds each row's code. */
  currencyOf(measure: DatasetMeasure): { currency?: string; currencyField?: string };
}

/**
 * The {@link ZeroDecimals} of one dataset's measures.
 *
 * - `sum`: the decimal places the field declares; else, for money, its
 *   currency's fraction digits; else {@link UNDECLARED_ZERO_DECIMALS}.
 * - `avg` and a derived measure: {@link UNDECLARED_ZERO_DECIMALS}. An average
 *   of whole numbers is not a whole number, so the field's own places would
 *   call 0.4 zero.
 * - `count`, `count_distinct`, `min`, `max`: exactly 0. No arithmetic made
 *   them, so they carry no noise.
 */
export function zeroDecimalsFor(measures: readonly DatasetMeasure[] | undefined, facts: SummedFieldFacts): ZeroDecimals {
  const byName = new Map((measures ?? []).map((m) => [m.name, m]));
  return (name, row) => {
    const measure = byName.get(name);
    if (!measure || measure.derived || measure.aggregate === 'avg') return UNDECLARED_ZERO_DECIMALS;
    if (measure.aggregate !== 'sum') return undefined;
    const scale = measure.field ? facts.scaleOf(measure.field) : undefined;
    if (scale !== undefined) return scale;
    const { currency, currencyField } = facts.currencyOf(measure);
    const code = currencyField !== undefined ? row[currencyField] : currency;
    const digits: unknown = typeof code === 'string' ? CURRENCY_FRACTION_DIGITS[code] : undefined;
    return typeof digits === 'number' ? digits : UNDECLARED_ZERO_DECIMALS;
  };
}

/**
 * Whether one cell is zero at `decimals` places: empty, or a number nearer to 0
 * than half of the last place, which is the number that prints as 0 there. Some
 * drivers answer a sum as a numeric string, so a string is read as a number;
 * one that is not a number (a date) is a value, and a value is not zero.
 */
export function isZeroValue(value: unknown, decimals: number | undefined): boolean {
  if (value == null || value === '') return true;
  if (typeof value === 'bigint') return value === 0n;
  if (typeof value !== 'number' && typeof value !== 'string') return false;
  const n = Number(value);
  if (n === 0) return true;
  return decimals !== undefined && Math.abs(n) < 0.5 * 10 ** -decimals;
}

/**
 * Refuse a `hideZeroRowsBy` name the selection does not group by, as an unknown
 * totals grouping is refused: it cannot name a drawn row.
 */
export function assertHideZeroRowsBySelected(selection: DatasetSelection): void {
  const by = selection.hideZeroRowsBy;
  if (!by) return;
  const selected = new Set(selection.dimensions ?? []);
  const unknown = by.filter((d) => !selected.has(d));
  if (by.length > 0 && unknown.length === 0) return;
  throw datasetInvalidError(
    `[dataset-executor] hideZeroRowsBy [${by.join(', ')}] must name at least one of the selected dimensions`
      + `${unknown.length > 0 ? `, and only those — unknown: ${unknown.join(', ')}` : ''}. `
      + `Selected: ${[...selected].join(', ') || '(none)'}.`,
  );
}

/**
 * The grid without the drawn rows whose every number is zero. A drawn row is
 * the grid rows that share `keyOf`; it is listed when any of them holds, in any
 * SELECTED measure or its `__compare` column, a value that is not zero. A base
 * measure that only feeds a derived one is not drawn, so it is not judged.
 */
export function withoutZeroRows(
  rows: Record<string, unknown>[],
  measures: readonly string[],
  keyOf: (row: Record<string, unknown>) => string,
  decimals: ZeroDecimals | undefined,
): Record<string, unknown>[] {
  const holdsNumber = (row: Record<string, unknown>) => measures.some((m) => {
    const places = decimals ? decimals(m, row) : UNDECLARED_ZERO_DECIMALS;
    return !isZeroValue(row[m], places) || !isZeroValue(row[`${m}__compare`], places);
  });
  const listed = new Set<string>();
  for (const row of rows) if (holdsNumber(row)) listed.add(keyOf(row));
  return rows.filter((row) => listed.has(keyOf(row)));
}
