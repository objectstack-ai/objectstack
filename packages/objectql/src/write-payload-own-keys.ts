// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A write's row, as the write's own copy and reduced to the columns that are
 * its own.
 *
 * A check judges the row that is written. A readable column of a row, and a
 * column the engine stores, can differ. This hands back a row whose every
 * readable column is one of its own, so the write chain and the stored record
 * read one image of the row.
 *
 * It is ALWAYS a copy, also of a plain record. The write chain puts values into
 * the row it is handed: the owner, the organization, an emptied queue. In the
 * caller's own object those values outlive the write, and a caller that sends
 * the same row a second time (an import does, one row at a time, after a batch
 * was refused) sends them as its own. Field security then refuses a person for
 * an owner that the platform itself filled in.
 *
 * The copy is shallow: it keeps the row's own columns and drops what it only
 * reads through its prototype; a nested value (a `Date`, a nested object, a
 * nested array) stays the same reference. A column that is already the row's
 * own column is kept as its own.
 */
export function writePayloadOwnKeys<T>(row: T): T {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) return row;
  return { ...(row as Record<string, unknown>) } as T;
}

/**
 * {@link writePayloadOwnKeys} over a write's `data`, whether one row or a batch
 * of them: a batch is a new array of new rows, in the caller's order. A
 * non-object `data` (a bare value an executor refuses on its own) is returned
 * unchanged.
 */
export function writeDataOwnKeys<T>(data: T): T {
  return (Array.isArray(data) ? data.map(writePayloadOwnKeys) : writePayloadOwnKeys(data)) as T;
}
