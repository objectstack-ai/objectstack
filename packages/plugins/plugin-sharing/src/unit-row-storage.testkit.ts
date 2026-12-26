// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How a test runs under the storage its database would not answer: `unit rows`
 * before the database is proved, or `person rows` on one that is. A test takes the
 * answer from here and hands it to what it tests. `unit-row-storage.test.ts` holds
 * that no shipped file imports this.
 *
 * `.testkit.ts`, not `.test.ts`: it holds no assertions.
 */

import { decideUnitRowStorage, type UnitRowFacts, type UnitRowStorage } from './unit-row-storage.js';

/** Every condition of ADR-0170 D5 and P3 met. */
export const EVERY_FACT: UnitRowFacts = {
  onDefaultDatasource: true,
  transactions: true,
  rowLocks: true,
  lockWithoutWaiting: true,
  unitLeaf: true,
  lockedReadsCurrent: true,
  provedDialect: true,
};

/** The answer of a deployment that stores unit rows. */
export const UNIT_ROWS: UnitRowStorage = decideUnitRowStorage(EVERY_FACT);

/**
 * `driver`, declaring what node-sqlite3 does: no lock that does not wait. A deployment
 * on it stores a grant for each person, so a test of how those follow the members of a
 * unit runs on it.
 */
export function storingPersonRows<D extends object>(driver: D): D {
  const { supports } = driver as { supports?: Record<string, unknown> };
  Object.defineProperty(driver, 'supports', { value: { ...supports, skipLockedRows: false }, configurable: true });
  return driver;
}
