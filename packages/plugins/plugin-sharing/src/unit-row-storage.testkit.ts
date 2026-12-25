// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The one way to run under `unit rows` before a database is proved: a test takes
 * the answer from here and hands it to what it tests. `unit-row-storage.test.ts`
 * holds that no shipped file imports this.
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
