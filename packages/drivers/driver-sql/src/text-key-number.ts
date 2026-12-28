// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A caller's numeric id on a table whose key column holds text is written as
 * the number's text, on every dialect.
 *
 * A JSON body may carry `id: 12`. PostgreSQL and MySQL turn that number into
 * `'12'` in a `varchar` key column. better-sqlite3 binds a JavaScript number as
 * REAL, and a column of TEXT affinity stores REAL 12 as `'12.0'`, so the row
 * could never be reached again by the id a REST path sends (`'12'`). The text
 * is made here, before the row is formatted, so SQLite stores what the other
 * dialects store: `String(n)` (`12` → `'12'`, `12.5` → `'12.5'`).
 *
 * # Which tables
 *
 * Every table the platform makes (its key is `varchar`), and an imported table
 * whose key the catalog reads as text or uuid ({@link insertKeyReading} answers
 * `'nanoid'` or `'uuid'`). A table whose key the database makes (`'database'`:
 * an identity, `AUTO_INCREMENT`, SQLite's `INTEGER PRIMARY KEY`) takes the
 * number as it was given, and so does a number nothing fills in (`'unfilled'`),
 * which is refused only for a row that sends no key. The catalog is read only
 * when a row carries a numeric id, and once per table, as for a keyless row.
 *
 * Strings, bigints and non-finite numbers are left as they are: a number past
 * 2^53 lost its digits when the JSON was parsed, before any driver saw it.
 *
 * # An id sent empty
 *
 * [#43139] `create` and `bulkCreate` give a key to a row that came without one
 * before they ask here. A row of an external table that came with an empty one
 * ({@link dropEmptyKey}) is given its key here, so neither door stores it
 * without. `upsert` drops an empty key itself, because on SQL Server it makes
 * one another way.
 */

import type { DriverOptions } from '@objectstack/spec/data';
import { assignInsertKey, dropEmptyKey, insertKeyReading, insertKeySource, type InsertKeyHost } from './sql-driver-federated-key.js';

function hasNumericId(row: unknown): row is Record<string, any> & { id: number } {
  return !!row && typeof row === 'object' && typeof (row as { id?: unknown }).id === 'number'
    && Number.isFinite((row as { id: number }).id);
}

/** Give each row that sent an empty `id` a key, and write a finite numeric one as its text where `object`'s key column holds text. See the module docblock. */
export async function textKeyFromNumber(host: InsertKeyHost, object: string, rows: readonly unknown[], options?: DriverOptions): Promise<void> {
  for (const row of rows) {
    if (!row || typeof row !== 'object' || !('id' in row)) continue;
    dropEmptyKey(host, object, row);
    if (!('id' in row)) assignInsertKey(row, await insertKeySource(host, object, options));
  }
  if (!rows.some(hasNumericId)) return;
  const read = await insertKeyReading(host, object, options);
  if (read === 'database' || read === 'unfilled') return;
  for (const row of rows) {
    if (hasNumericId(row)) (row as Record<string, any>).id = String(row.id);
  }
}
