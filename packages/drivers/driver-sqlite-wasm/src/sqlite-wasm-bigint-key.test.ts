// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An INTEGER past 2^53 read by `SqliteWasmDriver` keeps its digits, so the key a
 * list answers reaches its own row. sql.js alone answers the nearest double,
 * which is the neighbouring row's key. `driver-sql`'s
 * `sql-driver-federated-bigint-key.test.ts` pins the same on every other dialect.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SqliteWasmDriver } from './index.js';

const T = 'bigint_keys';
const BYPASS = { bypassTenantAudit: true } as const;

describe('driver-sqlite-wasm: a bigint key past 2^53', () => {
  let driver: SqliteWasmDriver;

  beforeAll(async () => {
    driver = new SqliteWasmDriver({ filename: ':memory:', schemaMode: 'external' } as never);
    await driver.execute(`create table ${T} (id integer primary key, title text, ratio real)`);
    await driver.execute(
      `insert into ${T} values (1, 'one', 0.5), (9007199254740992, 'even', 1e300), (9007199254740993, 'odd', 9007199254740992.0)`,
    );
    driver.registerExternalObject({
      name: T, external: { remoteName: T },
      fields: { id: { type: 'number' }, title: { type: 'text' }, ratio: { type: 'number' } },
    } as never);
  }, 60_000);

  afterAll(async () => { await driver.disconnect(); });

  it('each key is answered as itself; a REAL that large stays a number', async () => {
    const rows = await driver.find(T, { orderBy: [{ field: 'id', order: 'asc' }] } as never, BYPASS);
    expect(rows.map((row) => [row.id, row.ratio])).toEqual([
      [1, 0.5], ['9007199254740992', 1e300], ['9007199254740993', 9007199254740992],
    ]);
  });

  it('a delete by the answered key removes that row only', async () => {
    expect(await driver.delete(T, '9007199254740993', BYPASS)).toBe(true);
    const rows = await driver.find(T, { orderBy: [{ field: 'id', order: 'asc' }] } as never, BYPASS);
    expect(rows.map((row) => row.title)).toEqual(['one', 'even']);
  });

  it('a key text SQLite would round is refused, whatever `id` is declared', async () => {
    const texts = 'bigint_keys_as_text';
    await driver.execute(`create table ${texts} (id bigint primary key, title text)`);
    await driver.execute(`insert into ${texts} values (9007199254740992, 'even'), (9007199254740994, 'next')`);
    driver.registerExternalObject({
      name: texts, external: { remoteName: texts }, fields: { id: { type: 'text' }, title: { type: 'text' } },
    } as never);
    for (const id of ['9007199254740993.0', '9007199254740993.5', '-9223372036854775809']) {
      await expect(driver.delete(texts, id, BYPASS), id).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
      await expect(driver.find(texts, { where: { id } } as never, BYPASS), id).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
    }
    expect(await driver.count(texts, {} as never, BYPASS as never)).toBe(2);
  });
});
