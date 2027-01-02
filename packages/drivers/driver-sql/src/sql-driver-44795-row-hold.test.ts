// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44795] `rowHoldFor`: the held reads a save and a delete of the engine take,
 * and the databases that get none.
 *
 * What the holds are for, end to end, is in
 * `packages/runtime/src/cascade-delete-multivalue-lookup-real-driver-against-save.integration.test.ts`.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqlDriver } from '../src/index.js';
import { DIALECT_CELLS, MYSQL_CELL, PG_CELL, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const TABLE = 'os44795_row_hold';
const SHAPE = { name: TABLE, fields: { status: { type: 'string' } } } as any;
/** Long enough for a statement that waits for nobody to finish. */
const SETTLE_MS = 400;
const row = { object: TABLE, where: { id: 'r1' }, fields: ['id'] } as any;

describe('[#44795] rowHoldFor: which databases promise a hold', () => {
  const driverFor = (client: string) => new SqlDriver({ client, connection: {} } as any);

  // `mysql2` here has not read its server yet; what a connected one promises is in `sql-driver-48445-row-hold-mysql.test.ts`.
  it.each(['mysql2', 'mssql', 'oracledb'])('%s promises none', async (client) => {
    const driver = driverFor(client);
    expect(driver.rowHoldFor(TABLE, 'keep')).toBeUndefined();
    expect(driver.rowHoldFor(TABLE, 'remove')).toBeUndefined();
    expect(driver.rowHoldFor(TABLE, 'change')).toBeUndefined();
  });

  it('a driver without row locks promises none, on any dialect', () => {
    class NoLocks extends SqlDriver {
      override get supports() { return { ...super.supports, lockRows: false } as unknown as SqlDriver['supports']; }
    }
    expect(new NoLocks({ client: 'pg', connection: {} } as any).rowHoldFor(TABLE, 'keep')).toBeUndefined();
  });
});

function sqliteSuite(cell: DialectCell) {
  let driver: SqlDriver;
  beforeEach(async () => {
    driver = new SqlDriver(cell.config());
    await driver.initObjects([SHAPE]);
    await driver.create(TABLE, { id: 'r1', status: 'open' });
  });
  afterEach(async () => { await driver.disconnect(); });

  it('a rotated object gets none: its name is a view over its parts', async () => {
    const rotated = `${TABLE}_rotated`;
    await driver.initObjects([{ ...SHAPE, name: rotated, lifecycle: { class: 'telemetry', storage: { strategy: 'rotation', shards: 2, unit: 'day' } } }] as any);
    expect(driver.rowHoldFor(rotated, 'keep')).toBeUndefined();
    expect(driver.rowHoldFor(TABLE, 'keep')).toBeTypeOf('function');
  });

  it.each(['keep', 'remove', 'change'] as const)('%s answers the rows, inside a transaction only', async (hold) => {
    const read = driver.rowHoldFor(TABLE, hold)!;
    await expect(read(row, {})).rejects.toMatchObject({ code: 'PRECONDITION_REQUIRED', status: 428 });
    const transaction = await driver.beginTransaction();
    expect(await read(row, { transaction })).toEqual([{ id: 'r1' }]);
    expect(await read({ ...row, where: { id: 'nobody' } }, { transaction })).toEqual([]);
    await driver.rollback(transaction);
  });
}

function liveSuite(cell: DialectCell) {
  let driver: SqlDriver;
  beforeEach(async () => {
    driver = new SqlDriver(cell.config());
    await driver.connect();
    await driver.initObjects([SHAPE]);
    // The live table outlives the case before.
    await driver.delete(TABLE, 'r1');
    await driver.create(TABLE, { id: 'r1', status: 'open' });
  });
  afterEach(async () => { await driver.disconnect(); });

  /** Does the second read or write wait while the first one's transaction is open? */
  async function waits(first: 'keep' | 'remove' | 'change', second: 'keep' | 'remove' | 'change' | 'update' | 'delete'): Promise<boolean> {
    // The level the contract assumes, and the engine asks for: on MySQL it is not the server's default.
    const a = await driver.beginTransaction({ isolationLevel: 'read_committed' });
    const b = await driver.beginTransaction({ isolationLevel: 'read_committed' });
    await driver.rowHoldFor(TABLE, first)!(row, { transaction: a });
    let done = false;
    const other = (second === 'update' ? driver.update(TABLE, 'r1', { status: 'changed' }, { transaction: b })
      : second === 'delete' ? driver.delete(TABLE, 'r1', { transaction: b })
      : driver.rowHoldFor(TABLE, second)!(row, { transaction: b })) as Promise<unknown>;
    const settled = other.then(() => { done = true; });
    await Promise.race([settled, new Promise((resolve) => setTimeout(resolve, SETTLE_MS))]);
    const waited = !done;
    await driver.commit(a);
    await settled;
    await driver.rollback(b);
    return waited;
  }

  it('keep: any number together, and updates go on beside them; only a delete waits', async () => {
    expect(await waits('keep', 'keep')).toBe(false);
    expect(await waits('keep', 'update')).toBe(false);
    expect(await waits('keep', 'change')).toBe(false);
    expect(await waits('keep', 'remove')).toBe(true);
    // On MySQL only a delete that asks for `remove` waits: the hold is not on the record.
    expect(await waits('keep', 'delete')).toBe(cell.id === 'pg');
  });

  it('remove: everybody waits, a keep too', async () => {
    expect(await waits('remove', 'keep')).toBe(true);
    expect(await waits('remove', 'update')).toBe(true);
  });

  it('change: a keep goes on, a change and a delete wait', async () => {
    expect(await waits('change', 'keep')).toBe(false);
    expect(await waits('change', 'change')).toBe(true);
    expect(await waits('change', 'remove')).toBe(true);
  });
}

declareDialectCell(DIALECT_CELLS[0]!, '[#44795] rowHoldFor', sqliteSuite);
declareDialectCell(PG_CELL, '[#44795] rowHoldFor', liveSuite);
declareDialectCell(MYSQL_CELL, '[#48445] rowHoldFor', liveSuite);
