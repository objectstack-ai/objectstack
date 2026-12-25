// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44872] How the engine opens a transaction: always at read committed.
 *
 * Work in a unit takes a row lock and then reads what others have committed,
 * the row itself or a second table such as the list of sharing rules (ADR-0169
 * D4 "What it needs"). At read committed every read sees that. A server's own
 * default need not be this level: on MySQL it is repeatable read, where a plain
 * read after the lock answered older data, and a sharing rule created meanwhile
 * was missed without an error.
 *
 * Every engine unit opens through here, so that a new one cannot forget to ask;
 * `begin-unit.test.ts` holds the source to it and names the one exception. The
 * short units of a driver without ordinary transactions are `short-unit.ts`.
 */

import type { IDataDriver } from '@objectstack/core';

export function beginUnit(driver: Pick<IDataDriver, 'beginTransaction'>): Promise<unknown> {
  return driver.beginTransaction({ isolationLevel: 'read_committed' });
}
