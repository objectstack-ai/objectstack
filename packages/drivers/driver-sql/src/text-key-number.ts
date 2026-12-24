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
 * whose key the catalog reads as text or uuid ({@link insertKeySource} answers
 * `'nanoid'` or `'uuid'`). A table whose key the database makes (`'database'`:
 * an identity, `AUTO_INCREMENT`, SQLite's `INTEGER PRIMARY KEY`) takes the
 * number as it was given. The catalog is read only when a row carries a
 * numeric id, and once per table, as for a keyless row.
 *
 * Strings, bigints and non-finite numbers are left as they are: a number past
 * 2^53 lost its digits when the JSON was parsed, before any driver saw it.
 */

import type { DriverOptions } from '@objectstack/spec/data';
import { insertKeySource, type InsertKeyHost } from './sql-driver-federated-key.js';

function hasNumericId(row: unknown): row is Record<string, any> & { id: number } {
  return !!row && typeof row === 'object' && typeof (row as { id?: unknown }).id === 'number'
    && Number.isFinite((row as { id: number }).id);
}

/** Write each row's finite numeric `id` as its text where `object`'s key column holds text. See the module docblock. */
export async function textKeyFromNumber(host: InsertKeyHost, object: string, rows: readonly unknown[], options?: DriverOptions): Promise<void> {
  if (!rows.some(hasNumericId)) return;
  if ((await insertKeySource(host, object, options)) === 'database') return;
  for (const row of rows) {
    if (hasNumericId(row)) (row as Record<string, any>).id = String(row.id);
  }
}
