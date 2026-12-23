/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The filter columns the record picker's panel takes from `lookupFilters` when
 * the picker declares none of its own: which control each column gets, which
 * options its dropdown offers, and the condition a picked day becomes
 * (objectstack#43097).
 */

import { fromDisplayWallClock } from '@object-ui/core';
import {
  BOOLEAN_VALUE_TYPES,
  CALENDAR_DATE_TYPES,
  INSTANT_TYPES,
  NUMERIC_VALUE_TYPES,
  SINGLE_OPTION_TYPES,
} from '@objectstack/spec/browser-safe';
import { fieldToLabel } from './lookupColumnDisplay.js';
import type { LookupFilterEntry } from './lookupRecordReference.js';
import type { RecordPickerFilterColumn } from './RecordPickerDialog.js';

type FilterControl = RecordPickerFilterColumn['type'];
type FilterOption = NonNullable<RecordPickerFilterColumn['options']>[number];

/** What the panel reads of a field's metadata. */
type FieldMeta = { type?: unknown; multiple?: unknown } | undefined;

/** Does the field store an instant? The panel's day control then stands for that whole day. */
export function isInstantField(meta: FieldMeta): boolean {
  return typeof meta?.type === 'string' && INSTANT_TYPES.has(meta.type);
}

/** The control the field's own type asks for; `undefined` when the metadata is missing or names no such type. */
function controlForField(meta: FieldMeta): FilterControl | undefined {
  const type = meta?.type;
  if (typeof type !== 'string') return undefined;
  if (CALENDAR_DATE_TYPES.has(type) || INSTANT_TYPES.has(type)) return 'date';
  if (NUMERIC_VALUE_TYPES.has(type)) return 'number';
  if (BOOLEAN_VALUE_TYPES.has(type)) return 'boolean';
  if (SINGLE_OPTION_TYPES.has(type) && meta?.multiple !== true) return 'select';
  return undefined;
}

/** The control read off the entry itself, its value first and then its operator. */
function controlForEntry({ value, operator }: LookupFilterEntry): FilterControl {
  if (typeof value === 'boolean') return 'boolean';
  if (Array.isArray(value)) return 'select';
  if (typeof value === 'number') return 'number';
  if (operator === 'gt' || operator === 'lt' || operator === 'gte' || operator === 'lte') return 'number';
  if (operator === 'in' || operator === 'notIn') return 'select';
  return 'text';
}

/** The values an entry lists, as dropdown options. */
function listedOptions(values: readonly unknown[]): FilterOption[] {
  return values.map((value) => {
    if (value != null && typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      return { label: String(obj.name || obj.label || obj.title || value), value };
    }
    return { label: String(value), value };
  });
}

/**
 * `options` less the ones the column's own entries rule out, since picking one
 * finds nothing: those a `ne` or `notIn` names, and, under an `eq` that names
 * one of them, every other. An `eq` on a value that is no option (a
 * `{current_user_id}` the server resolves) rules nothing out here.
 */
function optionsWithinLimit(options: FilterOption[], entries: readonly LookupFilterEntry[]): FilterOption[] {
  return entries.reduce((kept, { operator, value: limit }) => {
    const named = (option: FilterOption) =>
      (Array.isArray(limit) ? limit : [limit]).some((value) => String(value) === String(option.value));
    if (operator === 'ne' || operator === 'notIn') return kept.filter((option) => !named(option));
    if (operator === 'eq' && options.some(named)) return kept.filter(named);
    return kept;
  }, options);
}

/**
 * Does the entry only leave one record out by its id, as an edit form does for
 * a `tree` field's own record? It says which record may not be picked, not
 * what the rest can be narrowed by, so the panel draws no control for it. The
 * query still carries it.
 */
function leavesOneRecordOut({ field, operator, value }: LookupFilterEntry): boolean {
  return field === 'id' && operator === 'ne' && !Array.isArray(value);
}

/**
 * One filter column per COLUMN the entries name: the panel holds one value per
 * column, so a from/to range is one control. A column whose entries all only
 * leave one record out ({@link leavesOneRecordOut}) gets none.
 *
 * An `in` list decides the control, because its members are the only values
 * that can match. Otherwise the field's type does, and while the metadata is
 * missing (it arrives after the first render) the column's first entry stands
 * in. A dropdown never offers a value the limit leaves out, and a column with
 * no options to offer takes a text input instead of an empty dropdown.
 */
export function filterColumnsFromLimit(
  lookupFilters: readonly LookupFilterEntry[],
  fieldsMeta: Record<string, FieldMeta> | undefined,
  schemaOptions: (field: string) => FilterOption[] | undefined,
): RecordPickerFilterColumn[] {
  const byColumn = new Map<string, LookupFilterEntry[]>();
  for (const entry of lookupFilters) {
    const held = byColumn.get(entry.field);
    if (held) held.push(entry);
    else byColumn.set(entry.field, [entry]);
  }
  const drawn = [...byColumn].filter(([, entries]) => !entries.every(leavesOneRecordOut));
  return drawn.map(([field, entries]) => {
    const column = { field, label: fieldToLabel(field) };
    const lead = entries.find((entry) => entry.operator === 'in') ?? entries[0];
    const listed = Array.isArray(lead.value) && lead.operator !== 'notIn' ? listedOptions(lead.value) : undefined;
    const type = listed ? 'select' : controlForField(fieldsMeta?.[field]) ?? controlForEntry(lead);
    if (type !== 'select') return { ...column, type };
    const options = listed ?? schemaOptions(field);
    if (!options) return { ...column, type: 'text' };
    return { ...column, type, options: optionsWithinLimit(options, entries) };
  });
}

const DAY_MS = 86_400_000;

/**
 * The condition for a day picked on a field that stores an instant: the whole
 * of that day in the display zone, from its first moment up to the next day's.
 * Equality would match only a record stamped at that day's midnight. Each bound
 * is the instant the page's clock reads midnight at (`fromDisplayWallClock`,
 * the rule every date-time editor writes by).
 *
 * `undefined` for a day that is not one yet: typing 2026 in the control passes
 * through the years 2, 20 and 202, and the server refuses an instant before
 * the year 1000.
 */
export function wholeDayCondition(
  day: unknown,
  timeZone: string | undefined,
): { $gte: string; $lt: string } | undefined {
  if (typeof day !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return undefined;
  const midnight = Date.parse(`${day}T00:00:00.000Z`);
  if (Number.isNaN(midnight)) return undefined;
  return {
    $gte: fromDisplayWallClock(midnight, timeZone).toISOString(),
    $lt: fromDisplayWallClock(midnight + DAY_MS, timeZone).toISOString(),
  };
}
