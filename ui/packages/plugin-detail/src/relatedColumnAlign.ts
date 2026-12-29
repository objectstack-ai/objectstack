/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { resolveFormulaValueType } from '@object-ui/fields';

/** Field types whose cell draws a figure. */
const FIGURE_TYPES: ReadonlySet<unknown> = new Set(['number', 'integer', 'decimal', 'currency', 'percent']);
/** Computed fields: what the cell draws is the field's result type. */
const COMPUTED_TYPES: ReadonlySet<unknown> = new Set(['formula', 'summary']);
/** Roll-ups that yield a figure whatever child field they read; `min` / `max` may yield a date. */
const FIGURE_ROLL_UPS: ReadonlySet<unknown> = new Set(['count', 'sum', 'avg']);

/**
 * Whether a column of a document's lines draws figures, so its header, cells
 * and total align at the end, as they do while the lines are edited
 * (objectstack#46172). Read off the definition alone, so a column never moves
 * when its rows arrive. The list page's grid has its own rule
 * (`alignsAsNumber` in `@object-ui/plugin-grid`, which depends on this package
 * and so cannot be imported here): it reads the rows for a `min` / `max`
 * roll-up as well.
 */
export function drawsFigures(
  columnType: unknown,
  field: { type?: unknown; returnType?: unknown; summaryOperations?: { function?: unknown } | null } | null | undefined,
): boolean {
  const type = field?.type ?? columnType;
  if (FIGURE_TYPES.has(type)) return true;
  if (!field || !COMPUTED_TYPES.has(type)) return false;
  if (type === 'formula') return FIGURE_TYPES.has(field.returnType);
  const drawnAs = resolveFormulaValueType(field, 0);
  return drawnAs === 'number'
    ? FIGURE_ROLL_UPS.has(field.summaryOperations?.function)
    : FIGURE_TYPES.has(drawnAs);
}
