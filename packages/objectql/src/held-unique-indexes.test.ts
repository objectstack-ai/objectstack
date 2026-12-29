// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46668] What {@link HeldUniqueIndexes} asks the catalog, and what it leaves
 * out. The indexes themselves are pinned on real servers by
 * `packages/cli/src/commands/migrate/organization-ownership.live-dialects.refused-boot.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { HeldUniqueIndexes } from './held-unique-indexes.js';

const SEQ = { fields: ['event_seq'], unique: 'global' };
const LINEAGE = { fields: ['type', 'name'], unique: 'global' };
const PLAIN = { fields: ['type'] };

const entry = (name: string, extra: Record<string, unknown> = {}) =>
  ({ tableName: name, obj: { name, fields: { type: {} }, indexes: [SEQ, LINEAGE, PLAIN], ...extra } }) as any;

/** A SQL driver whose catalog answers `tables` with the retired column and `keys` as unique indexes. */
function driverOf(opts: { tables?: string[]; keys?: Array<[string, string, string]>; fail?: boolean } & Record<string, unknown> = {}) {
  const { tables = [], keys = [], fail, ...rest } = opts;
  const asked: string[] = [];
  return {
    asked,
    dialectName: 'sqlite',
    async execute(sql: string) {
      asked.push(sql);
      if (fail) throw new Error('catalog refused');
      return sql.includes('index_name')
        ? keys.map(([table_name, index_name, column_name]) => ({ table_name, index_name, column_name }))
        : tables.map((table_name) => ({ table_name }));
    },
    ...rest,
  };
}

const held = (certified = false) => new HeldUniqueIndexes(async () => certified);
const indexesOf = async (h: HeldUniqueIndexes, driver: unknown, e = entry('history')) => (await h.withhold(driver, [e]))[0].obj.indexes;

describe('HeldUniqueIndexes', () => {
  it('leaves the unique indexes out of a table with the retired column, and owes them', async () => {
    const h = held();
    const e = entry('history');
    expect(await indexesOf(h, driverOf({ tables: ['history'] }), e)).toEqual([PLAIN]);
    expect(e.obj.indexes, 'the registered object is untouched').toHaveLength(3);
    expect(h.release()).toEqual(['history']);
    expect(h.release()).toEqual([]);
  });

  it('holds nothing back once the boot went on', async () => {
    const h = held();
    h.release();
    const driver = driverOf({ tables: ['history'] });
    expect(await indexesOf(h, driver)).toHaveLength(3);
    expect(driver.asked).toEqual([]);
  });

  it('keeps an index that stands already, and one whose key only starts alike is not it', async () => {
    const keys: Array<[string, string, string]> = [
      ['history', 'a', 'event_seq'],
      ['history', 'b', 'type'], ['history', 'b', 'name'], ['history', 'b', 'version'],
    ];
    expect(await indexesOf(held(), driverOf({ tables: ['history'], keys }))).toEqual([SEQ, PLAIN]);
  });

  it('asks one statement of a database without the column, and holds nothing', async () => {
    const h = held();
    const driver = driverOf({ tables: ['something_else'] });
    expect(await indexesOf(h, driver)).toHaveLength(3);
    expect(driver.asked).toHaveLength(1);
    expect(h.release()).toEqual([]);
  });

  it('holds nothing on a certified database', async () => {
    expect(await indexesOf(held(true), driverOf({ tables: ['history'] }))).toHaveLength(3);
  });

  it('holds nothing where the object still declares the column', async () => {
    const e = entry('task', { fields: { organization_id: {} } });
    expect(await indexesOf(held(), driverOf({ tables: ['task'] }), e)).toHaveLength(3);
  });

  it('holds every candidate when the catalog cannot be read', async () => {
    const h = held();
    expect(await indexesOf(h, driverOf({ fail: true }))).toEqual([PLAIN]);
    expect(h.release()).toEqual(['history']);
  });

  it.each([
    ['a driver holding its DDL back', { schemaDdlDeferred: true }],
    ['a driver that is not SQL', { dialectName: undefined }],
    ['a dialect with no catalog statement here', { dialectName: 'mssql' }],
    ['a driver with no raw seam', { execute: undefined }],
  ])('leaves %s alone', async (_label, extra) => {
    const driver = driverOf({ tables: ['history'], ...extra });
    expect(await indexesOf(held(), driver)).toHaveLength(3);
    expect(driver.asked).toEqual([]);
  });
});
