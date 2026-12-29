/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Which blanks an insert stores as `null` (objectstack#44589). The server
 * settles them BEFORE its defaults run, so a default that reads a cleared date
 * sees `null` there, and a form that works the same default out must too: a
 * cleared date or time control holds `''`.
 *
 * The rule is the server's `blankAsNullColumns` / `blankStorageForm`
 * (`@objectstack/core`, a server package the console cannot load), stated over
 * the same type classes of the spec. `insertBlanks-44589.test.ts` compares the
 * two over every field type, so a change of the server's rule turns it red.
 */

import {
  BOOLEAN_VALUE_TYPES,
  CALENDAR_DATE_TYPES,
  CLOCK_TIME_TYPES,
  FILE_REFERENCE_TYPES,
  INSTANT_TYPES,
  NUMERIC_VALUE_TYPES,
  REFERENCE_VALUE_TYPES,
  SINGLE_OPTION_TYPES,
  STRING_VALUE_TYPES,
  isMultiValueField,
} from '@objectstack/spec/browser-safe';

/** A field as this rule reads it; the served definition carries more. */
interface BlankableField {
  readonly type?: unknown;
  readonly multiple?: unknown;
  readonly required?: unknown;
  readonly readonly?: unknown;
  readonly unique?: unknown;
}

export interface BlankableSchema {
  readonly fields?: Readonly<Record<string, unknown>>;
  readonly indexes?: unknown;
}

const NON_TEXT_CLASSES = [NUMERIC_VALUE_TYPES, BOOLEAN_VALUE_TYPES, CALENDAR_DATE_TYPES, INSTANT_TYPES, CLOCK_TIME_TYPES];
const ONE_STRING_CLASSES = [SINGLE_OPTION_TYPES, REFERENCE_VALUE_TYPES, FILE_REFERENCE_TYPES];
const CREDENTIAL_TYPES: ReadonlySet<string> = new Set(['password', 'secret']);
const LIFECYCLE_COLUMNS: ReadonlySet<string> = new Set(['id', 'created_at', 'created_by', 'updated_at', 'updated_by']);

const isUnique = (unique: unknown): boolean => 
  unique === true || unique === 'global' || unique === 'organization' || unique === 'company';

function hasUniqueConstraint(name: string, field: BlankableField, indexes: unknown): boolean {
  if (isUnique(field.unique)) return true;
  return (
    Array.isArray(indexes) &&
    indexes.some(
      (index: { unique?: unknown; fields?: unknown } | null) =>
        isUnique(index?.unique) && Array.isArray(index?.fields) && index.fields.includes(name),
    )
  );
}

/**
 * Does an insert store `value`, a blank or not, as `null` in this field? Not
 * `undefined`: such a key never reaches the insert, which is another answer to
 * `has()` than `null` is.
 */
export function isStoredAsNull(name: string, value: unknown, schema: BlankableSchema): boolean {
  if (value === null) return true;
  const emptyList = Array.isArray(value) && value.length === 0;
  if (!emptyList && !(typeof value === 'string' && value.trim() === '')) return false;
  const field = schema.fields?.[name] as BlankableField | undefined;
  if (typeof field?.type !== 'string') return false;
  const { type } = field;
  if (NON_TEXT_CLASSES.some((types) => types.has(type))) return !emptyList;
  if (LIFECYCLE_COLUMNS.has(name) || field.required === true) return false;
  if (isMultiValueField({ type, multiple: field.multiple === true })) {
    return field.readonly !== true && (emptyList || value === '');
  }
  if (value !== '') return false;
  if (STRING_VALUE_TYPES.has(type)) return !CREDENTIAL_TYPES.has(type) && hasUniqueConstraint(name, field, schema.indexes);
  return ONE_STRING_CLASSES.some((types) => types.has(type));
}
