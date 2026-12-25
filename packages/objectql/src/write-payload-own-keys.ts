// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A write's row, reduced to the columns that are its own.
 *
 * A check judges the row that is written. A readable column of a row, and a
 * column the engine stores, can differ. This hands back a row whose every
 * readable column is one of its own, so the write chain and the stored record
 * read one image of the row.
 *
 * A plain record — one whose prototype is `Object.prototype` or `null` —
 * already meets that, so it is handed back as the same reference, at one
 * constant-time check and no allocation. Any other row is copied shallowly
 * into a plain record, which keeps its own columns and drops what it only
 * reads through its prototype; a nested value (a `Date`, a nested object, a
 * nested array) stays the same reference. A column that is already the row's
 * own column is kept as its own.
 */
export function writePayloadOwnKeys<T>(row: T): T {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) return row;
  const proto = Object.getPrototypeOf(row as object);
  if (proto === Object.prototype || proto === null) return row;
  return { ...(row as Record<string, unknown>) } as T;
}

/**
 * {@link writePayloadOwnKeys} over a write's `data`, whether one row or a batch
 * of them. A non-object `data` (a bare value an executor refuses on its own) is
 * returned unchanged.
 */
export function writeDataOwnKeys<T>(data: T): T {
  if (Array.isArray(data)) {
    let changed = false;
    const out = data.map((row) => {
      const copy = writePayloadOwnKeys(row);
      if (copy !== row) changed = true;
      return copy;
    });
    // Hand back the caller's own array when no row changed, as the value
    // normalisers do, so an ordinary batch is the same reference.
    return (changed ? out : data) as T;
  }
  return writePayloadOwnKeys(data);
}
