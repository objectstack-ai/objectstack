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
 *  - a number is compared for equality, and a year, month or day (`2026`,
 *    `2026-03`, `2026-03-15`) by its range.
 *
 * The rest has no condition the server can answer: a formula has no column, and
 * the engine refuses a text operator over the other types (the spec's
 * `TEXT_OPERATOR_DOOR_REFUSED_TYPES`). Such a list gets no matcher, and says
 * that it is cut instead of asking a question that always fails.
 */

import type { DataSource } from '@object-ui/types';
import {
  BOOLEAN_VALUE_TYPES,
  CALENDAR_DATE_TYPES,
  CLOCK_TIME_TYPES,
  INSTANT_TYPES,
  NUMERIC_VALUE_TYPES,
  STRUCTURED_JSON_TYPES,
  isMultiValueField,
  isVirtualSearchField,
  referenceTargetOf,
} from '@objectstack/spec/browser-safe';

/** The members of a filter's `optionsFrom` the option reads use. */
export interface FilterOptionSource {
  object: string;
  valueField: string;
  labelField?: string;
  filter?: unknown;
}

/** The condition for the options whose text holds a term; `null` when none can. */
export type FilterOptionMatcher = (term: string) => Record<string, unknown> | null;

interface FieldDefinition {
  type?: string;
  multiple?: boolean;
  options?: Array<{ value?: unknown; label?: unknown }>;
}

type FieldDefinitions = Record<string, FieldDefinition>;

interface ObjectDefinition {
  nameField?: unknown;
  fields: FieldDefinitions;
}

/** `undefined` when the object's definition cannot be read. */
async function readDefinition(dataSource: DataSource, object: string): Promise<ObjectDefinition | undefined> {
  const schema: { nameField?: unknown; fields?: FieldDefinitions | Array<FieldDefinition & { name: string }> } | undefined =
    await Promise.resolve(dataSource.getObjectSchema?.(object)).catch(() => undefined);
  const fields = schema?.fields;
  if (!fields || typeof fields !== 'object') return undefined;
  return {
    nameField: schema.nameField,
    fields: Array.isArray(fields) ? Object.fromEntries(fields.map((f) => [f.name, f])) : fields,
  };
}

/**
 * The field the analytics service labels a grouped reference by: the same
 * ladder as its `pickDisplayField`, so the search reads the text the list shows.
 * `named` is false on the last rung, the first text field.
 */
function displayFieldOf({ nameField, fields }: ObjectDefinition): { field: string; named: boolean } | undefined {
  const named = typeof nameField === 'string' && fields[nameField] && !isVirtualSearchField(fields[nameField])
    ? nameField
    : ['name', 'title', 'label'].find((name) => !!fields[name]);
  if (named) return { field: named, named: true };
  const text = Object.keys(fields).find((name) => fields[name].type === 'text' || fields[name].type === 'string');
  return text === undefined ? undefined : { field: text, named: false };
}

/** Whether the server answers a text operator over the field, and over one value of it. */
function isTextMatchable(definition: FieldDefinition | undefined): boolean {
  const type = definition?.type;
  // A field nothing describes is matched as text.
  if (!type) return true;
  return !isVirtualSearchField(definition)
    && !isMultiValueField({ type, multiple: definition.multiple })
    && ![
      NUMERIC_VALUE_TYPES, BOOLEAN_VALUE_TYPES, CALENDAR_DATE_TYPES, INSTANT_TYPES, CLOCK_TIME_TYPES, STRUCTURED_JSON_TYPES,
    ].some((types) => types.has(type));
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

/** How the source's options are searched; `null` when the server cannot match their text. */
export async function filterOptionMatcher(
  dataSource: DataSource,
  from: FilterOptionSource,
): Promise<FilterOptionMatcher | null> {
  const field = from.labelField || from.valueField;
  const definition = (await readDefinition(dataSource, from.object))?.fields[field];
  const type = definition?.type ?? '';

  if (NUMERIC_VALUE_TYPES.has(type)) {
    return (term) => (Number.isFinite(Number(term)) ? { [field]: Number(term) } : null);
  }
  if (CALENDAR_DATE_TYPES.has(type) || INSTANT_TYPES.has(type)) {
    return (term) => {
      const range = periodRange(term);
      return range ? { [field]: range } : null;
    };
  }
  if (!isTextMatchable(definition)) return null;
  // `referenceTargetOf`, not `reference`: a `user` field may leave its target out.
  const target = referenceTargetOf(definition);
  if (target) {
    const related = await readDefinition(dataSource, target);
    if (!related) return null;
    const display = displayFieldOf(related);
    if (display) {
      if (!isTextMatchable(related.fields[display.field])) return null;
      return (term) => {
        // Nested, not dotted: the form the dataset door and the record door both take.
        const byName = { [field]: { [display.field]: { $icontains: term } } };
        // A first text field that is no name is often empty (the injected `queue`
        // is), and the list then shows the stored id, so that is matched as well.
        return display.named ? byName : { $or: [byName, { [field]: { $icontains: term } }] };
      };
    }
  }
  const options = definition?.options ?? [];
  return (term) => {
    const asText = { [field]: { $icontains: term } };
    const wanted = term.toLowerCase();
    const values = options
      .filter((option) => String(option.label ?? option.value).toLowerCase().includes(wanted))
      .map((option) => option.value);
    // A stored value no option declares is shown as stored, so it is matched as text.
    return values.length ? { $or: [{ [field]: { $in: values } }, asText] } : asText;
  };
}
