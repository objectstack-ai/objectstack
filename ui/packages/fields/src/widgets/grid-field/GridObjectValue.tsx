/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A line table's cell over a field that stores an object: an address, a
 * location, a composite, a repeater, a JSON value (objectstack#45162).
 *
 * A grid column has no type for these, so it is a `text` column, and its cell
 * read `String(value)`: `[object Object]`, on the screen, on paper, and as the
 * text of an edit box that then stored what was typed over the object. The cell
 * now draws what a list draws for the same field, through the same cell
 * renderers, and it is never typed into. An address has an editor of its own
 * (`GridAddressCell`), and this face only where it is read; for every other
 * value of several parts the record's own form is where it is changed.
 */

import React from 'react';
import type { AddressValue } from '@objectstack/spec/data';
import { FILE_REFERENCE_TYPES, STRUCTURED_JSON_TYPES } from '@objectstack/spec/browser-safe';
import { cn } from '@object-ui/components';
import { coerceToSafeValue, getCellRenderer } from '../../index.js';
import { formatAddress } from '../address-format.js';
import type { GridColumn } from '../GridField.js';
import { unitCodeFieldOf } from './GridUnitCell.js';

type FieldDefs = Readonly<Record<string, unknown>> | undefined;

const isObject = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);

/**
 * The field type whose list cell draws `value` in the column `c`, or
 * `undefined` for a cell that reads as text or has a control of its own.
 *
 * The child field decides, by name in `defs` (the grid's `columnFields`), so an
 * empty cell is known too. A file type is here only behind a `text` column: a
 * video or an audio field, which has no upload cell. An object whose field the
 * host did not name is drawn as a list draws one of a type it does not know:
 * the `text` cell, which names the object.
 */
export function objectTypeOf(c: GridColumn, value: unknown, defs: FieldDefs): string | undefined {
  if ((c.type ?? 'text') !== 'text' || unitCodeFieldOf(c)) return undefined;
  const type = (defs?.[c.name] as { type?: unknown } | undefined)?.type;
  if (typeof type === 'string' && (STRUCTURED_JSON_TYPES.has(type) || FILE_REFERENCE_TYPES.has(type))) return type;
  return isObject(value) || (Array.isArray(value) && value.some(isObject)) ? 'text' : undefined;
}

/**
 * The list's cell for `value`, read whole: a list keeps one line and cuts it,
 * a line table's cell wraps as its other texts do. A very long value stops
 * after three lines on the screen, where its `title` holds the rest, and
 * prints to its end. Coordinates stay on one line of the screen.
 */
export function GridObjectValue({ c, type, value, defs }: { c: GridColumn; type: string; value: unknown; defs: FieldDefs }) {
  const field = { name: c.name, ...(defs?.[c.name] as object | undefined), type } as never;
  return (
    <div
      className={cn(
        'text-sm [&_.truncate]:line-clamp-3 [&_.truncate]:whitespace-normal [&_.truncate]:[overflow-wrap:anywhere] print:[&_.truncate]:line-clamp-none',
        type === 'location' && 'whitespace-nowrap print:whitespace-normal',
      )}
    >
      {React.createElement(getCellRenderer(type), { value, field })}
    </div>
  );
}

/** Coordinates as wide as they get, for the width a printed column is given. */
const WIDEST_LOCATION = '-00.0000, -000.0000 ';

/** The text a printed column's width is estimated from (`gridPaper.ts`); `null` where it is not known. */
export function objectPaperText(type: string, value: unknown, locale: string): string | null {
  if (type === 'text') return String(coerceToSafeValue(value));
  if (type === 'location') return WIDEST_LOCATION;
  if (typeof value === 'string' && STRUCTURED_JSON_TYPES.has(type)) return value;
  if (!isObject(value) || FILE_REFERENCE_TYPES.has(type)) return null;
  const address = type === 'address' ? formatAddress(value as AddressValue, locale) : '';
  // The keys and the values, without the signs of JSON: about as long as what is drawn.
  return address || JSON.stringify(value).replace(/[^\p{L}\p{N}]+/gu, ' ');
}
