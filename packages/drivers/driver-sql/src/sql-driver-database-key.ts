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
 *
 * [#47314] {@link makeKeys} is the other half of the question: where the driver
 * makes the key, the keys themselves, from the same reading. An import gave
 * every row a UUID, which a text key of 16 to 35 characters cannot hold,
 * although a create gives the row an id of 16.
 */

import type { DriverOptions } from '@objectstack/spec/data';
import { insertKeyReading, isExternal, newInsertKey, type InsertKeyHost } from './sql-driver-federated-key.js';

export async function databaseMakesKey(host: InsertKeyHost, object: string, options?: DriverOptions): Promise<boolean> {
  const read = await insertKeyReading(host, object, options);
  return read !== 'nanoid' && read !== 'uuid';
}

/** The answer to `IDataDriver.makeKeys`. A table this driver created has no form to ask for: its key column holds any id. */
export async function makeKeys(host: InsertKeyHost, object: string, count: number, options?: DriverOptions): Promise<string[] | undefined> {
  if (!isExternal(host, object)) return undefined;
  const read = await insertKeyReading(host, object, options);
  return read === 'nanoid' || read === 'uuid' ? Array.from({ length: count }, () => newInsertKey(read)) : undefined;
}
