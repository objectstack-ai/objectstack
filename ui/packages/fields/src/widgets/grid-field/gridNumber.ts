/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { FieldMetadata } from '@object-ui/types';
import { percentDisplayValue } from '@object-ui/core';
import { resolveFieldScale } from '@objectstack/spec/browser-safe';
import type { GridColumn } from '../GridField.js';
import { formatNumberFieldValue, formatPercentPoints, percentCellScale, storedFraction } from '../number-format.js';

/**
 * What a line table's `number` column says about its numbers
 * (objectstack#44864): the child field's `type`, `scale`, `max` and
 * `useGrouping`, carried onto the column in memory by `@object-ui/plugin-form`'s
 * column derivation. The spec's inline column declares no such key. A column
 * without one is a plain `number`.
 */
export interface GridNumberField {
  type: string;
  scale?: number;
  max?: number;
  useGrouping?: boolean;
}

function numberFieldOf(c: GridColumn): GridNumberField {
  const field = (c as { numberField?: GridNumberField }).numberField ?? { type: 'number' };
  // A computed column may state its own width (`InlineGridColumn.scale`).
  return c.scale === undefined ? field : { ...field, scale: c.scale };
}

/**
 * The text of a number in the column `c`: the formatter the list and the
 * record page call for the same field. A percent reads as its number with the
 * sign, and never as a bar: a line table has no room for one.
 */
export function gridNumberText(c: GridColumn, value: number, locale: string): string {
  const field = numberFieldOf(c);
  if (field.type !== 'percent') return formatNumberFieldValue(value, field as FieldMetadata, locale);
  const scale = resolveFieldScale({ type: 'percent', scale: field.scale }) as number;
  return formatPercentPoints(percentDisplayValue(value, percentCellScale(field)), scale, locale);
}

/**
 * A result this grid adds or multiplies itself, without the binary residue of
 * the arithmetic (`0.1 + 0.2`): a column with no declared `scale` shows every
 * decimal it is given.
 */
export function withoutResidue(value: number): number {
  return Number.isInteger(value) ? value : Number(value.toPrecision(15));
}

/** Whether `c` is a percent stored as a share of 1, typed and read in points. */
function isShare(c: GridColumn): boolean {
  const field = numberFieldOf(c);
  return field.type === 'percent' && percentCellScale(field) === 'fraction';
}

/**
 * What a cell's box holds while it is typed in: the points of a share, else the
 * stored number. A NUMBER, never its text: React then leaves a box that reads
 * `1.0` alone, where the text `1` took the zero out and `1.05` became `15`.
 */
export function gridNumberTyped(c: GridColumn, value: unknown): string | number {
  if (value == null || value === '') return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return isShare(c) ? Number(percentDisplayValue(n, 'fraction').toPrecision(12)) : n;
}

/** The number to store for what was typed: {@link gridNumberTyped} the other way. */
export function gridNumberStored(c: GridColumn, typed: string): string {
  return typed !== '' && isShare(c) ? String(storedFraction(Number(typed))) : typed;
}
