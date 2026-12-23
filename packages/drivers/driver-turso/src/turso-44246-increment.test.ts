// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** #44246: `incrementById` runs in local mode and is refused in remote mode, before anything is sent. */

import { describe, expect, it, vi } from 'vitest';
import { TursoDriver } from './turso-driver.js';

const CHANGE = { increment: { qty: { by: -3, min: 0 } } };

describe('TursoDriver.incrementById', () => {
  it('local mode runs the SQLite statement', async () => {
    const driver = new TursoDriver({ url: ':memory:' });
    await driver.connect();
    try {
      await driver.initObjects([{ name: 'stock', fields: { qty: { type: 'number' } } }] as never);
      await driver.create('stock', { id: 'r1', qty: 5 });
      expect(await driver.incrementById('stock', 'r1', CHANGE)).toMatchObject({ qty: 2 });
      expect(await driver.incrementById('stock', 'r1', CHANGE)).toBeNull();
    } finally {
      await driver.disconnect();
    }
  });

  it('remote mode answers NOT_IMPLEMENTED / 501 and sends nothing', async () => {
    const execute = vi.fn();
    const batch = vi.fn();
    const driver = new TursoDriver({ url: 'libsql://test.turso.io', client: { execute, batch, close() {} } as never });
    expect(driver.transportMode).toBe('remote');
    await expect(driver.incrementById('stock', 'r1', CHANGE)).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
    expect(execute).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();
  });
});
