// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #44246: `TursoDriver.incrementById` gives one answer in both modes. Local mode
 * runs `SqlDriver`'s statement; remote mode builds its own from the same sum
 * (`sqliteIncrementSumSql`), so every case runs on both and names the answer.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TursoDriver } from './turso-driver.js';
import { makeLibsqlSqliteStub, type LibsqlSqliteStub } from './libsql-sqlite-stub.testkit.js';

const TABLE = 'os44246_stock';
const SHAPE = {
  name: TABLE,
  tenancy: { enabled: true },
  fields: {
    organization_id: { type: 'string' },
    status: { type: 'string' },
    qty: { type: 'number' },
    value: { type: 'currency' },
    stars: { type: 'rating' },
    done: { type: 'boolean' },
  },
} as any;

for (const mode of ['local', 'remote'] as const) {
  describe(`TursoDriver.incrementById, ${mode} mode`, () => {
    let driver: TursoDriver;
    let stub: LibsqlSqliteStub | undefined;
    const change = (asked: object, options?: object) => driver.incrementById(TABLE, 'r1', asked as any, options as any);
    const stored = async (id = 'r1') => (await driver.findOne(TABLE, { where: { id } }))!;

    beforeEach(async () => {
      stub = mode === 'remote' ? makeLibsqlSqliteStub() : undefined;
      driver = new TursoDriver(stub ? { url: 'libsql://stock.turso.io', client: stub as never } : { url: ':memory:' });
      await driver.connect();
      expect(driver.transportMode).toBe(mode);
      if (stub) await driver.syncSchema(TABLE, SHAPE); else await driver.initObjects([SHAPE]);
      await driver.create(TABLE, { id: 'r1', organization_id: 'org_a', status: 'open', qty: 10, value: 100, stars: 2, done: false });
    });
    afterEach(async () => {
      await driver.disconnect();
      stub?.close();
    });

    it('declares the capability', () => {
      expect(driver.supports.atomicIncrement).toBe(true);
      expect(driver.supports.lockRows === true).toBe(mode === 'local');
    });

    it('adds the amount, writes the other fields, and answers the stored row', async () => {
      const row = await change({ increment: { qty: { by: -3, min: 0 }, value: { by: 0.5 } }, set: { status: 'sold', done: true } });
      expect(row).toMatchObject({ id: 'r1', qty: 7, value: 100.5, status: 'sold', done: true });
      expect(await stored()).toEqual(row);
    });

    it('allows a result equal to a bound, and writes nothing past one', async () => {
      expect(await change({ increment: { qty: { by: -11, min: 0 } }, set: { status: 'x' } })).toBeNull();
      expect(await change({ increment: { qty: { by: 1, max: 10 } } })).toBeNull();
      expect(await change({ increment: { qty: { by: -3, min: 0 }, value: { by: -101, min: 0 } } })).toBeNull();
      expect(await stored()).toMatchObject({ qty: 10, value: 100, status: 'open' });
      expect(await change({ increment: { qty: { by: -10, min: 0, max: 0 } } })).toMatchObject({ qty: 0 });
    });

    it('never reads an empty field as 0', async () => {
      await driver.update(TABLE, 'r1', { qty: null });
      expect(await change({ increment: { qty: { by: 5 } }, set: { status: 'x' } })).toBeNull();
      expect(await stored()).toMatchObject({ qty: null, status: 'open' });
    });

    it('writes only where the condition holds, also on the field it changes', async () => {
      expect(await change({ increment: { qty: { by: 1 } }, where: { status: 'closed' } })).toBeNull();
      expect(await change({ increment: { qty: { by: 1 } }, where: { $and: [{ status: 'open' }, { qty: 9 }] } })).toBeNull();
      expect(await change({ increment: { qty: { by: 1 } }, where: { $or: [{ status: 'closed' }, { qty: 10 }] } })).toMatchObject({ qty: 11 });
      // The `$or` stays inside its own brackets: beside it, the bound still holds.
      expect(await change({ increment: { qty: { by: -99, min: 0 } }, where: { $or: [{ status: 'open' }, { qty: 11 }] } })).toBeNull();
    });

    it("answers a missing row, and another organization's row, with null", async () => {
      expect(await driver.incrementById(TABLE, 'nope', { increment: { qty: { by: 1 } } })).toBeNull();
      expect(await change({ increment: { qty: { by: 1 } } }, { tenantId: 'org_b' })).toBeNull();
      expect((await stored()).qty).toBe(10);
      expect(await change({ increment: { qty: { by: 1 } } }, { tenantId: 'org_a' })).toMatchObject({ qty: 11 });
    });

    it('answers the row it wrote when `set` moves it out of the scope', async () => {
      const row = await change({ increment: { qty: { by: -3, min: 0 } }, set: { organization_id: 'org_b' } }, { tenantId: 'org_a' });
      expect(row).toMatchObject({ id: 'r1', qty: 7, organization_id: 'org_b' });
    });

    it.each([
      [0.3, -0.1, 3, 0],
      [1.1, -0.1, 11, 0],
      [1000000.1, -1000000, 1, 0.1],
      [4.35, -0.01, 435, 0],
      [12345678901234.56, -0.01, 1, 12345678901234.55],
    ])('decimals: %d changed by %d, %d times, leaves %d', async (start, by, times, left) => {
      await driver.update(TABLE, 'r1', { qty: start });
      for (let i = 0; i < times; i++) expect(await change({ increment: { qty: { by, min: 0 } } }), `step ${i + 1}`).not.toBeNull();
      expect((await stored()).qty).toBe(left);
    });

    it.each([
      ['no field', { increment: {} }],
      ['by 0', { increment: { qty: { by: 0 } } }],
      ['min above max', { increment: { qty: { by: 1, min: 5, max: 4 } } }],
      ['the id in set', { increment: { qty: { by: 1 } }, set: { id: 'r2' } }],
      ['one field twice', { increment: { qty: { by: 1 } }, set: { qty: 4 } }],
    ])('refuses a malformed change: %s', async (_name, asked) => {
      await expect(change(asked)).rejects.toThrow(TypeError);
      expect(await stored()).toMatchObject({ qty: 10, stars: 2 });
    });

    it('refuses half a star with the field named, and writes nothing', async () => {
      await expect(change({ increment: { stars: { by: 0.5 } } })).rejects.toMatchObject({
        code: 'VALIDATION_FAILED', status: 400, fields: [{ field: 'stars', code: 'invalid_number' }],
      });
      expect(await stored()).toMatchObject({ qty: 10, stars: 2 });
    });

    it('40 buyers of 10: ten are served', async () => {
      const answers = await Promise.all(Array.from({ length: 40 }, () => change({ increment: { qty: { by: -1, min: 0 } } })));
      expect(answers.filter((row) => row !== null).map((row) => row!.qty).sort((a: any, b: any) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      expect((await stored()).qty).toBe(0);
    });
  });
}

describe('TursoDriver.incrementById on the wire', () => {
  const row = { id: 'r1', qty: 7 };
  const boot = (answer: () => unknown) => {
    const execute = vi.fn();
    const batch = vi.fn(async (_statements: Array<{ sql: string; args: unknown[] }>, _mode: string) => answer());
    return { execute, batch, driver: new TursoDriver({ url: 'libsql://stock.turso.io', client: { execute, batch, close() {} } as never }) };
  };
  const wrote = (rowsAffected: number, rows: object[]) => [{ rows: [], columns: [], rowsAffected }, { rows, columns: ['id', 'qty'], rowsAffected: 0 }];

  it('sends the write and its read-back as one round trip', async () => {
    const { driver, execute, batch } = boot(() => wrote(1, [row]));
    expect(await driver.incrementById('stock', 'r1', { increment: { qty: { by: -3, min: 0 } } })).toMatchObject(row);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
    const [statements, mode] = batch.mock.calls[0]!;
    expect(mode).toBe('write');
    expect(statements.map(({ sql }) => sql.split(' ')[0])).toEqual(['UPDATE', 'SELECT']);
  });

  it('nothing written is `null`, whatever the read-back holds; written but unreadable throws', async () => {
    const refused = boot(() => wrote(0, [row]));
    expect(await refused.driver.incrementById('stock', 'r1', { increment: { qty: { by: -3, min: 0 } } })).toBeNull();
    const lost = boot(() => wrote(1, []));
    await expect(lost.driver.incrementById('stock', 'r1', { increment: { qty: { by: -3, min: 0 } } })).rejects.toThrow(/could not be read back/);
  });

  it('refuses a transaction it cannot join, and sends nothing', async () => {
    const { driver, execute, batch } = boot(() => wrote(1, [row]));
    await expect(driver.incrementById('stock', 'r1', { increment: { qty: { by: 1 } } }, { transaction: {} } as never)).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
    expect(batch).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
});
