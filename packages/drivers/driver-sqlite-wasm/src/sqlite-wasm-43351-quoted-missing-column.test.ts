// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43351] The table rebuild must not put back an index over a dropped column.
 *
 * `SqliteWasmDriver extends SqlDriver`, so the rebuild is inherited. What
 * differs is the engine: sql.js accepts a double-quoted name that is no column
 * as a string literal, so running the stored statement again SUCCEEDS and keys
 * the index on a constant. A UNIQUE one would then refuse every second row.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SqliteWasmDriver } from './sqlite-wasm-driver.js';

describe('a rebuild on sql.js and an index over the dropped column (#43351)', () => {
  let driver: SqliteWasmDriver;

  afterEach(async () => {
    await driver?.disconnect();
  });

  it('removes it, keeps the others, and the table still takes rows', async () => {
    driver = new SqliteWasmDriver({ filename: ':memory:' });
    const warn = vi.fn();
    (driver as unknown as { logger: unknown }).logger = { warn };
    const text = { type: 'text' };
    await driver.initObjects([{ name: 'item', fields: { code: text, extra: text } }]);
    const knex = driver.getKnex();
    await knex.raw('CREATE UNIQUE INDEX on_key ON item ("extra")');
    await knex.raw('CREATE UNIQUE INDEX on_expression ON item (lower("extra"))');
    await knex.raw('CREATE UNIQUE INDEX on_code ON item ("code")');

    await driver.initObjects([{ name: 'item', fields: { code: text } }]);
    warn.mockClear();
    const { applied } = await driver.applyMigrationEntries(await driver.detectManagedDrift(), { allowDestructive: true });

    expect(applied.map((d) => d.op.type)).toEqual(['drop_column']);
    const rows = (await knex.raw(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'item'`)) as Array<{ name: string }>;
    const names = rows.map((r) => r.name);
    expect(names).toContain('on_code');
    expect(names).not.toContain('on_key');
    expect(names).not.toContain('on_expression');
    expect(warn).toHaveBeenCalledTimes(2);

    await knex('item').insert({ id: 'a', code: 'X' });
    await knex('item').insert({ id: 'b', code: 'Y' });
    await expect(knex('item').insert({ id: 'c', code: 'X' })).rejects.toThrow(/UNIQUE constraint failed: item\.code/);
  }, 60_000);
});
