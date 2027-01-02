/**
 * The files of a record, as the server stores them (objectstack#47744).
 *
 * A file field (`FILE_REFERENCE_TYPES`) STORES the file's id, and a write takes
 * nothing else (ADR-0104). A READ serves the file's details in its place:
 * `{ id, name, size, mimeType, url }`, or `{ id, metadataRefused: true }`. An
 * editor holds what was read, because its control draws the name from it, and
 * a list hands those back beside the ids of its new files. So every save of an
 * edited record turns them back into ids with the one function below: the
 * record forms (`@object-ui/plugin-form`) and the record page's own edits
 * (`@object-ui/plugin-detail`).
 */

import { FILE_REFERENCE_TYPES } from '@objectstack/spec/browser-safe';
import { fileIdOf } from './file-value.js';

/** One file as stored. A value with no id (an inline file from before file records) is stored as it is. */
const storedFile = (item: unknown): unknown => fileIdOf(item) ?? item;

/**
 * `record` with every file field of `fields` as the server stores it: the id,
 * or the list of ids. Everything else is untouched, and a record that holds no
 * file is returned as the same object.
 */
export function withStoredFiles<T extends Record<string, unknown>>(
  record: T,
  fields: Readonly<Record<string, unknown>> | null | undefined,
): T {
  if (!record || typeof record !== 'object' || !fields) return record;
  let out: Record<string, unknown> | null = null;
  for (const [name, value] of Object.entries(record)) {
    const type = (fields[name] as { type?: unknown } | null | undefined)?.type;
    if (!value || typeof type !== 'string' || !FILE_REFERENCE_TYPES.has(type)) continue;
    const stored = Array.isArray(value) ? value.map(storedFile) : storedFile(value);
    (out ??= { ...record })[name] = stored;
  }
  return (out as T | null) ?? record;
}
