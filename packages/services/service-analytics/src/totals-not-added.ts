// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46447] The measures a dataset total has no number for.
 *
 * A quantity whose unit is each record's own (`unitMode: 'record'`) and an
 * amount whose currency is each record's own (`currencyMode: 'record'`) are
 * never added up over units or currencies. In the rows of a selection the doors
 * refuse them (`cube-record-unit-door.ts`, `cube-record-currency-door.ts`). A
 * total is asked for beside other measures, which can be added up, so there the
 * measure is answered `null` and named in the entry's `notAdded`.
 *
 * - The judge is the doors' own, asked per grouping: a subtotal that groups by
 *   the unit has its number.
 * - A derived measure over such a measure, at any depth, has no number either.
 * - It does not depend on the records: a total over rows that all hold one unit
 *   is empty too.
 */

import type { AnalyticsResult } from '@objectstack/spec/contracts';
import type { Cube } from '@objectstack/spec/data';
import type { DerivedMeasureSpec } from './dataset-compiler.js';

/** Why a total has no number for a measure: its records hold different units, or different currencies. */
export type NotAddedReason = NonNullable<NonNullable<AnalyticsResult['totals']>[number]['notAdded']>[string];

/** The doors' judgment for one measure of `cube` in a total grouped by `dimensions`. */
export type NotAddedReasonOf = (cube: Cube, measure: string, dimensions: string[]) => NotAddedReason | undefined;

/** The base and derived measures a total grouped by `dimensions` has no number for, by name. */
export function notAddedMeasures(
  cube: Cube,
  base: Iterable<string>,
  derived: readonly DerivedMeasureSpec[],
  dimensions: string[],
  reasonOf: NotAddedReasonOf | undefined,
): Map<string, NotAddedReason> {
  const found = new Map<string, NotAddedReason>();
  if (!reasonOf) return found;
  for (const measure of base) {
    const reason = reasonOf(cube, measure, dimensions);
    if (reason) found.set(measure, reason);
  }
  if (found.size === 0) return found;
  // A derived measure may read another one, so go on until a round finds none.
  for (let grown = true; grown;) {
    grown = false;
    for (const { name, of: operands } of derived) {
      const operand = found.has(name) ? undefined : operands.find((of) => found.has(of));
      if (operand === undefined) continue;
      found.set(name, found.get(operand)!);
      grown = true;
    }
  }
  return found;
}

/**
 * Empty the cells of `notAdded` in every row. A column of `shown` that no query
 * reported is written too: only a `sum` or a `count` gets its cell from
 * `fillEmptyGroups`, and a total names no measure whose cell is missing.
 */
export function emptyNotAdded(
  rows: Record<string, unknown>[],
  notAdded: ReadonlyMap<string, NotAddedReason>,
  shown: readonly string[],
): void {
  for (const measure of notAdded.keys()) {
    for (const column of [measure, `${measure}__compare`]) {
      for (const row of rows) if (column in row || shown.includes(column)) row[column] = null;
    }
  }
}
