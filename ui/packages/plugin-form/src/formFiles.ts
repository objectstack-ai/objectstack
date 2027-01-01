/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The files of a record, in the two forms a form meets them (objectstack#47744).
 *
 * A file field (`FILE_REFERENCE_TYPES`) STORES the file's id, and a write takes
 * nothing else (ADR-0104). A READ serves the file's details in its place:
 * `{ id, name, size, mimeType, url }`, or `{ id, metadataRefused: true }`. A
 * form holds what was read, because its controls draw the name from it, so
 * every save turns it back into the id here, and compares in that form too.
 */

import { fileIdOf } from '@object-ui/fields';
import { FILE_REFERENCE_TYPES } from '@objectstack/spec/browser-safe';
import type { LoadedRecordSnapshot } from './sanitize';

type FieldDefs = Readonly<Record<string, unknown>> | null | undefined;

const isFileField = (def: unknown): boolean => {
  const type = (def as { type?: unknown } | null | undefined)?.type;
  return typeof type === 'string' && FILE_REFERENCE_TYPES.has(type);
};

/** One file as stored. A value with no id (an inline file from before file records) is stored as it is. */
const storedFile = (item: unknown): unknown => fileIdOf(item) ?? item;

/**
 * `record` with every file field of `fields` as the server stores it: the id,
 * or the list of ids. Everything else is untouched, and a record that holds no
 * file is returned as the same object.
 */
export function withStoredFiles<T extends Record<string, unknown>>(record: T, fields: FieldDefs): T {
  if (!record || typeof record !== 'object' || !fields) return record;
  let out: Record<string, unknown> | null = null;
  for (const [name, value] of Object.entries(record)) {
    if (!value || !isFileField(fields[name])) continue;
    const stored = Array.isArray(value) ? value.map(storedFile) : storedFile(value);
    (out ??= { ...record })[name] = stored;
  }
  return (out as T | null) ?? record;
}

/** The object's fields, and the inline members it does not declare. */
function formFieldDefs(objectFields: FieldDefs, customFields: readonly unknown[] | null | undefined): FieldDefs {
  if (!Array.isArray(customFields) || customFields.length === 0) return objectFields;
  const members = customFields.flatMap((member: { name?: unknown } | null | undefined) =>
    typeof member?.name === 'string' ? [[member.name, member] as const] : []);
  return { ...Object.fromEntries(members), ...objectFields };
}

/**
 * What a record form's save starts from: the values it holds and the record it
 * read, both with their files as stored. Reducing the two together is what
 * keeps an untouched file out of an edit's changed fields.
 */
export function formFilesAsStored(
  values: Record<string, unknown>,
  snapshot: LoadedRecordSnapshot | null | undefined,
  objectFields: FieldDefs,
  customFields?: readonly unknown[] | null,
): { values: Record<string, unknown>; snapshot: LoadedRecordSnapshot | null | undefined } {
  const fields = formFieldDefs(objectFields, customFields);
  return {
    values: withStoredFiles(values, fields),
    snapshot: snapshot && { ...snapshot, record: withStoredFiles(snapshot.record, fields) },
  };
}

/**
 * `values` a line's own form hands back, with each file the line already holds
 * as the line holds it. That form answers ids, and an id alone draws no name.
 */
export function withHeldFiles(
  values: Record<string, unknown>,
  line: Readonly<Record<string, unknown>>,
  fields: FieldDefs,
): Record<string, unknown> {
  if (!fields) return values;
  const out = { ...values };
  for (const [name, value] of Object.entries(values)) {
    if (!value || !isFileField(fields[name])) continue;
    const held = [line[name]].flat();
    const asHeld = (item: unknown): unknown =>
      held.find((file) => fileIdOf(file) !== undefined && fileIdOf(file) === fileIdOf(item)) ?? item;
    out[name] = Array.isArray(value) ? value.map(asHeld) : asHeld(value);
  }
  return out;
}
