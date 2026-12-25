// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44872] The isolation level a MongoDB transaction is asked for picks its read
 * concern, and a level MongoDB has nothing for is refused before a session is
 * opened. No server runs here: the pins are what the client is told.
 */

import { describe, expect, it, vi } from 'vitest';
import type { IsolationLevel } from '@objectstack/spec/shared';
import { MongoDBDriver } from './mongodb-driver.js';

function scene() {
  const startTransaction = vi.fn();
  const startSession = vi.fn(() => ({ startTransaction }));
  const driver = new MongoDBDriver({ url: 'mongodb://127.0.0.1:1/isolation_level' });
  (driver as unknown as { client: unknown }).client = { startSession };
  return { driver, startSession, startTransaction };
}

describe('[#44872] MongoDBDriver.beginTransaction({ isolationLevel })', () => {
  it.each([undefined, 'read_uncommitted', 'read_committed'] as const)('%s: the read concern the client has', async (isolationLevel) => {
    const { driver, startTransaction } = scene();
    await driver.beginTransaction({ isolationLevel });
    expect(startTransaction.mock.calls).toEqual([[undefined]]);
  });

  it.each(['repeatable_read', 'snapshot'] as const)('%s: one snapshot for the whole transaction', async (isolationLevel) => {
    const { driver, startTransaction } = scene();
    await driver.beginTransaction({ isolationLevel });
    expect(startTransaction.mock.calls).toEqual([[{ readConcern: { level: 'snapshot' } }]]);
  });

  it.each(['serializable', 'read committed', ''])('%j is refused, and no session is opened', async (level) => {
    const { driver, startSession } = scene();
    await expect(driver.beginTransaction({ isolationLevel: level as IsolationLevel }))
      .rejects.toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
    expect(startSession).not.toHaveBeenCalled();
  });
});
