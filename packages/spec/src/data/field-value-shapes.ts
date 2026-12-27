// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Zod-free readings of field value shapes that a browser's first load needs
 * (#40029): `./field-value.zod` builds its schemas from the constants here, and
 * `@objectstack/spec/browser-safe` serves both, so a file cell can tell a
 * refused file value without the schema graph.
 *
 * ⛔ Each predicate answers exactly what its schema's `safeParse(v).success`
 * answers. `field-value-shapes.test.ts` pins that over a corpus; a change to
 * the schema that the predicate does not follow reds the pin.
 */
import type { FileRefusedValue } from './field-value.zod';

/**
 * An opaque `sys_file` id: what `FileReferenceIdValueSchema` accepts (it is
 * built from this pattern).
 */
export const FILE_REFERENCE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A wall-clock time of day, `HH:MM[:SS[.fff]]` with no zone: what
 * `ClockTimeValueSchema` accepts (it is built from this pattern).
 */
export const CLOCK_TIME_VALUE_PATTERN = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?$/;

const FILE_REFUSED_KEYS: ReadonlySet<string> = new Set(['id', 'metadataRefused']);

/**
 * Whether `value` is a refused file value, `{ id, metadataRefused: true }`:
 * the answer `FileRefusedValueSchema.safeParse(value).success` gives. A
 * non-array object whose enumerable keys (inherited ones included) are only
 * `id` and `metadataRefused`, whose `id` is a file id and whose
 * `metadataRefused` is `true`.
 */
export function isFileRefusedValueShape(value: unknown): value is FileRefusedValue {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  // Every enumerable key, inherited ones included, as the schema's strict key
  // check walks them (an extra key on the prototype refuses there too).
  for (const key in value) {
    if (!FILE_REFUSED_KEYS.has(key)) return false;
  }
  const { id, metadataRefused } = value as { id?: unknown; metadataRefused?: unknown };
  return typeof id === 'string' && FILE_REFERENCE_ID_PATTERN.test(id) && metadataRefused === true;
}
