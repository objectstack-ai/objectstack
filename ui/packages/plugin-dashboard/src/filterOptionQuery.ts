/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a dashboard filter's option search asks the server (objectstack#42822).
 *
 * An `optionsFrom` list is read one page at a time, and a source with more
 * distinct values than the page holds is searched on the server instead. The
 * user types what the list SHOWS, so the condition is built for the field the
 * option's text comes from (`labelField`), by how that field's text is made:
 *
 *  - a stored text field is matched as text, ignoring case;
 *  - a reference shows the related record's name, so the name is matched, one
 *    relationship hop away. Matching the stored id would find nothing;
 *  - a field with declared options shows each option's label, so the labels are
 *    matched here and the values they stand for are sent;
 *  - a numeric or temporal column never satisfies a text operator (the spec's
 *    `NON_TEXT_STORED_VALUE_TYPES`), so a number is compared for equality and a
 *    year, month or day (`2026`, `2026-03`, `2026-03-15`) by its range.
 */

import type { DataSource } from '@object-ui/types';
import { resolveNameField } from '@object-ui/core';
import {
  CALENDAR_DATE_TYPES,
  INSTANT_TYPES,
  NUMERIC_VALUE_TYPES,
  isVirtualSearchField,
} from '@objectstack/spec/browser-safe';

/** The members of a filter's `optionsFrom` the option reads use. */
export interface FilterOptionSource {
  object: string;
  valueField: string;
  labelField?: string;
  filter?: unknown;
}

interface FieldDefinition {
  type?: string;
  reference?: string;
  options?: Array<{ value?: unknown; label?: unknown }>;
}

function fieldsOf(objectSchema: unknown): Record<string, FieldDefinition> {
  const fields = (objectSchema as { fields?: unknown } | null | undefined)?.fields;
  if (Array.isArray(fields)) return Object.fromEntries(fields.map((f) => [f?.name, f]));
  return fields && typeof fields === 'object' ? (fields as Record<string, FieldDefinition>) : {};
}

async function readSchema(dataSource: DataSource, object: string): Promise<unknown> {
  // An unreadable definition is an unknown field: it is searched as text.
  return Promise.resolve(dataSource.getObjectSchema?.(object)).catch(() => undefined);
}

/**
 * The stored field a referenced object's records are labelled with: the
 * object's name field, else the conventional names. The analytics service
 * labels a grouped reference by the same ladder (`pickDisplayField`).
 */
function storedNameField(objectSchema: unknown): string | undefined {
  const fields = fieldsOf(objectSchema);
  return [resolveNameField(objectSchema), 'name', 'title', 'label'].find(
    (name) => !!name && !!fields[name] && !isVirtualSearchField(fields[name]),
  );
}

/** `[from, to)` of a year, month or day written as ISO text. */
function periodRange(term: string): { $gte: string; $lt: string } | undefined {
  const match = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(term);
  if (!match) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2] ?? 1), Number(match[3] ?? 1)];
  const start = new Date(Date.UTC(year, month - 1, day));
  if (start.getUTCMonth() !== month - 1 || start.getUTCDate() !== day) return undefined;
  const end = new Date(Date.UTC(
    match[2] ? year : year + 1,
    match[2] && !match[3] ? month : month - 1,
    match[3] ? day + 1 : 1,
  ));
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  return { $gte: iso(start), $lt: iso(end) };
}

/** The condition for the options whose text holds `term`; `null` when none can. */
export async function filterOptionSearch(
  dataSource: DataSource,
  from: FilterOptionSource,
  term: string,
): Promise<Record<string, unknown> | null> {
  const field = from.labelField || from.valueField;
  const definition = fieldsOf(await readSchema(dataSource, from.object))[field];
  const type = definition?.type ?? '';

  if (NUMERIC_VALUE_TYPES.has(type)) {
    const number = Number(term);
    return Number.isFinite(number) ? { [field]: number } : null;
  }
  if (CALENDAR_DATE_TYPES.has(type) || INSTANT_TYPES.has(type)) {
    const range = periodRange(term);
    return range ? { [field]: range } : null;
  }
  if (definition?.reference) {
    const name = storedNameField(await readSchema(dataSource, definition.reference));
    // Nested, not dotted: the form the dataset door and the record door both take.
    if (name) return { [field]: { [name]: { $icontains: term } } };
  }
  const asText = { [field]: { $icontains: term } };
  if (!definition?.options?.length) return asText;
  const wanted = term.toLowerCase();
  const values = definition.options
    .filter((option) => String(option.label ?? option.value).toLowerCase().includes(wanted))
    .map((option) => option.value);
  // A stored value no option declares is shown as stored, so it is matched as text.
  return values.length ? { $or: [{ [field]: { $in: values } }, asText] } : asText;
}
