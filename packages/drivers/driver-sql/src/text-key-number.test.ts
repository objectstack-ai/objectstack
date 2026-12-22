// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43179] A finite numeric id on a table whose key column holds text is stored
 * as the number's text on every dialect: `12` → `'12'`, found again by `'12'`.
 *
 * better-sqlite3 binds a JavaScript number as REAL, and a `varchar` key column
 * (TEXT affinity) stored REAL 12 as `'12.0'`, so `findOne` by the id a REST path
 * sends (`'12'`) missed the row. PostgreSQL and MySQL store `'12'`.
 *
 * Cells: SQLite always; live PostgreSQL and MySQL where provisioned, declared
 * un-run otherwise. The federated cells (a text key, and an integer key the
 * database makes) are SQLite-only: they measure which tables the rule reaches.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver } from './sql-driver.js';
import { DIALECT_CELLS, declareDialectCell } from './live-dialect-matrix.testkit.js';

const TABLE = 'os43179_text_key';
const ORG = 'org_a';
const OBJECT = {
  name: TABLE,
  fields: { organization_id: { type: 'string' }, title: { type: 'string' } },
} as any;

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, '[#43179] numeric id on a text key', () => {
    describe(`a numeric id on a managed object's text key (${cell.label}) [#43179]`, () => {
      let driver: SqlDriver;

      beforeEach(async () => {
        driver = new SqlDriver(cell.config());
        await driver.getKnex().schema.dropTableIfExists(TABLE);
        await driver.initObjects([OBJECT]);
      });

      afterEach(async () => {
        await driver.getKnex().schema.dropTableIfExists(TABLE);
        await driver.disconnect();
      });

      /** The key as the column holds it, with SQLite's storage class where there is one. */
      async function storedKeys(): Promise<Array<{ id: unknown; kind?: string }>> {
        if (cell.id === 'sqlite') {
          return (await driver.getKnex().raw(`select id, typeof(id) as kind from ${TABLE} order by id`)) as any;
        }
        return (await driver.getKnex()(TABLE).select('id').orderBy('id')) as any;
      }

      async function expectFoundAs(id: string): Promise<void> {
        const row = await driver.findOne(TABLE, { where: { id } });
        expect(row, `no row found by id '${id}'`).not.toBeNull();
        expect(row!.id).toBe(id);
      }

      it('create: id 12 is stored as the text 12 and found by it', async () => {
        await driver.create(TABLE, { id: 12, organization_id: ORG, title: 'twelve' });
        const [stored] = await storedKeys();
        expect(stored!.id).toBe('12');
        if (cell.id === 'sqlite') expect(stored!.kind).toBe('text');
        await expectFoundAs('12');
      });

      it('create: a fraction keeps its text form, and a numeric _id is written the same way', async () => {
        await driver.create(TABLE, { id: 12.5, organization_id: ORG, title: 'fraction' });
        await driver.create(TABLE, { _id: 7, organization_id: ORG, title: 'underscore' });
        expect((await storedKeys()).map((r) => r.id)).toEqual(['12.5', '7']);
        await expectFoundAs('12.5');
        await expectFoundAs('7');
      });

      it('create: a string id is written unchanged', async () => {
        await driver.create(TABLE, { id: '0012', organization_id: ORG, title: 'string' });
        expect((await storedKeys()).map((r) => r.id)).toEqual(['0012']);
        await expectFoundAs('0012');
      });

      it('bulkCreate: each numeric id is stored as its text, a string id unchanged', async () => {
        await driver.bulkCreate(TABLE, [
          { id: 12, organization_id: ORG, title: 'a' },
          { id: 12.5, organization_id: ORG, title: 'b' },
          { id: 'x1', organization_id: ORG, title: 'c' },
        ]);
        const stored = await storedKeys();
        expect(stored.map((r) => r.id)).toEqual(['12', '12.5', 'x1']);
        if (cell.id === 'sqlite') expect(stored.map((r) => r.kind)).toEqual(['text', 'text', 'text']);
        await expectFoundAs('12');
        await expectFoundAs('12.5');
      });

      it('upsert: id 12 is stored as the text 12, and a second upsert by 12 merges onto that row', async () => {
        await driver.upsert(TABLE, { id: 12, organization_id: ORG, title: 'first' });
        await driver.upsert(TABLE, { id: 12, organization_id: ORG, title: 'second' });
        const stored = await storedKeys();
        expect(stored.map((r) => r.id)).toEqual(['12']);
        if (cell.id === 'sqlite') expect(stored[0]!.kind).toBe('text');
        await expectFoundAs('12');
        expect((await driver.findOne(TABLE, { where: { id: '12' } }))!.title).toBe('second');
      });
    });
  });
}

describe('[#43179] which federated tables the rule reaches (sqlite)', () => {
  let driver: SqlDriver;
  const cell = DIALECT_CELLS.find((c) => c.id === 'sqlite')!;

  beforeEach(() => {
    driver = new SqlDriver({ ...cell.config(), schemaMode: 'external' } as any);
  });

  afterEach(async () => {
    await driver.disconnect();
  });

  function register(name: string): void {
    (driver as any).registerExternalObject({
      name,
      external: { remoteName: name },
      fields: { id: { type: 'number' }, title: { type: 'text' } },
    });
  }

  it('an integer key the database makes still takes the number', async () => {
    await driver.getKnex().raw('create table os43179_int_key (id INTEGER PRIMARY KEY, title text)');
    register('os43179_int_key');
    await driver.create('os43179_int_key', { id: 12, title: 'one' }, { bypassTenantAudit: true } as any);
    await driver.bulkCreate('os43179_int_key', [{ id: 13, title: 'two' }], { bypassTenantAudit: true } as any);
    await driver.upsert('os43179_int_key', { id: 14, title: 'three' }, undefined, { bypassTenantAudit: true } as any);
    const rows = (await driver.getKnex().raw('select id, typeof(id) as kind from os43179_int_key order by id')) as any[];
    expect(rows).toEqual([
      { id: 12, kind: 'integer' },
      { id: 13, kind: 'integer' },
      { id: 14, kind: 'integer' },
    ]);
  });

  it('a text key is written as the number\'s text', async () => {
    await driver.getKnex().raw('create table os43179_txt_key (id varchar(64) primary key, title text)');
    register('os43179_txt_key');
    await driver.create('os43179_txt_key', { id: 12, title: 'one' }, { bypassTenantAudit: true } as any);
    const rows = (await driver.getKnex().raw('select id, typeof(id) as kind from os43179_txt_key')) as any[];
    expect(rows).toEqual([{ id: '12', kind: 'text' }]);
  });
});
