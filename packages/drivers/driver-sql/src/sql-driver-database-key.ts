// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44981] Whether the database makes the key of a new row that carries none.
 *
 * The answer to `IDataDriver.databaseMakesKey`, for a caller that decides who
 * names a row before it writes it. It is the reading `create()` acts on
 * (`insertKeyReading`), so the two never disagree, and it costs the same one
 * catalog read per table, held afterwards.
 *
 * A key that a create is refused without (`'unfilled'`, and on MySQL
 * `'unreported'`, `'unset'` and `'unfit'`) answers `true` as well: a key made elsewhere
 * would be no better there, and a row sent without one is refused with the
 * sentence that says what to do.
 */

import type { DriverOptions } from '@objectstack/spec/data';
import { insertKeyReading, type InsertKeyHost } from './sql-driver-federated-key.js';

export async function databaseMakesKey(host: InsertKeyHost, object: string, options?: DriverOptions): Promise<boolean> {
  const read = await insertKeyReading(host, object, options);
  return read !== 'nanoid' && read !== 'uuid';
}
