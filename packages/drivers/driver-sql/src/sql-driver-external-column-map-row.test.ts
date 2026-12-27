// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The column map of an external object (ADR-0015 §18) presents a whole row at
 * once, from the row the remote table answered.
 *
 * A remote column may be spelled as ANOTHER field of the same object: a pair
 * that trades names, or a chain. Every field then carries the value of the
 * remote column the map names for it, in whatever order the map lists its
 * entries, through every door that answers rows and every door that writes.
 * Where the database ignores the case of a column name, the map may spell a
 * column in another case than the table does.
 *
 * SQLite always runs; the live cells run where the suite provisions them
 * (`OS_TEST_POSTGRES_URL`, `OS_TEST_MYSQL_URL`, `OS_TEST_MSSQL_URL`,
 * `OS_TEST_ORACLE_URL`).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import {
  DIALECT_CELLS,
  MSSQL_FEDERATION_CELL,
  ORACLE_CELL,
  declareDialectCell,
  type FederationDialectCell,
} from './live-dialect-matrix.testkit.js';

const REMOTE = 'os_column_map_row';

/** Remote columns `alpha`, `beta`, `gamma`, `flag`; each cell says which column it is in. */
const REMOTE_ROWS = [
  { id: 'r1', alpha: 'alpha-1', beta: 'beta-1', gamma: 'gamma-1', flag: 1 },
  { id: 'r2', alpha: 'alpha-2', beta: 'beta-2', gamma: 'gamma-2', flag: 2 },
  { id: 'r3', alpha: 'alpha-3', beta: 'beta-3', gamma: 'gamma-3', flag: 3 },
];

/** Each map as `[remote column, field]` pairs, in the order it is declared. */
const MAPS: Record<string, Array<[string, string]>> = {
  'a pair that trades names': [['alpha', 'beta'], ['beta', 'alpha']],
  'a chain, target listed first': [['gamma', 'alpha'], ['alpha', 'beta'], ['beta', 'delta']],
  'a chain, target listed last': [['beta', 'delta'], ['alpha', 'beta'], ['gamma', 'alpha']],
  'three columns in a ring': [['alpha', 'beta'], ['beta', 'gamma'], ['gamma', 'alpha']],
};

/** A federated cell answers to its own expectation flag: the job that provisions PostgreSQL and MySQL provisions no SQL Server. */
const MSSQL_CELL = {
  ...MSSQL_FEDERATION_CELL, expectEnv: 'OS_EXPECT_MSSQL_FEDERATION', live: true,
} as unknown as FederationDialectCell;

for (const cell of [...DIALECT_CELLS, MSSQL_CELL, ORACLE_CELL]) {
  declareDialectCell(cell, 'external column map row', () => {
    describe.each(Object.entries(MAPS))(`external column map, whole row: %s (${cell.label})`, (_label, entries) => {
      const fieldOf = new Map(entries);
      const columnOf = new Map(entries.map(([column, field]) => [field, column]));
      const fields = ['alpha', 'beta', 'gamma'].map((column) => fieldOf.get(column) ?? column);
      /** A remote row as the object must present it. */
      const presented = (row: Record<string, unknown>) =>
        Object.fromEntries(Object.entries(row).map(([column, value]) => [fieldOf.get(column) ?? column, value]));
      const sorted = (rows: any[]) => rows.map((r) => ({ ...r })).sort((x, y) => (x.id < y.id ? -1 : 1));

      let driver: SqlDriver;
      let knex: Knex;
      const stored = async (id: string) => ({ ...(await knex(REMOTE).where('id', id).first()) });

      beforeEach(async () => {
        driver = new SqlDriver({ ...cell.config(), schemaMode: 'external' } as any);
        await driver.connect();
        knex = driver.getKnex();
        await knex.schema.dropTable(REMOTE).catch(() => {});
        await knex.schema.createTable(REMOTE, (t) => {
          t.string('id', 40).notNullable().primary();
          for (const column of ['alpha', 'beta', 'gamma']) t.string(column, 40);
          t.integer('flag');
        });
        for (const row of REMOTE_ROWS) await knex(REMOTE).insert(row);
        driver.registerExternalObject({
          name: 'ext_row',
          external: { remoteName: REMOTE, columnMap: Object.fromEntries(entries) },
          fields: { ...Object.fromEntries(fields.map((f) => [f, { type: 'text' }])), flag: { type: 'number' } },
        });
      });

      afterEach(async () => {
        await knex?.schema.dropTable(REMOTE).catch(() => {});
        await driver?.disconnect();
      });

      it('find and findOne answer every field from the column the map names', async () => {
        expect(sorted(await driver.find('ext_row', {}))).toEqual(REMOTE_ROWS.map(presented));
        expect({ ...(await driver.findOne('ext_row', { where: { id: 'r2' } })) }).toEqual(presented(REMOTE_ROWS[1]));
      });

      it('find: a projection of one field, and of all of them, answers the same values', async () => {
        for (const field of fields) {
          const column = columnOf.get(field) ?? field;
          expect(sorted(await driver.find('ext_row', { fields: ['id', field] })), field)
            .toEqual(REMOTE_ROWS.map((r: Record<string, unknown>) => ({ id: r.id, [field]: r[column] })));
        }
        expect(sorted(await driver.find('ext_row', { fields: ['id', ...fields, 'flag'] }))).toEqual(REMOTE_ROWS.map(presented));
      });

      it('a filter and a sort read the column the answer shows', async () => {
        for (const field of fields) {
          const value = presented(REMOTE_ROWS[1])[field] as string;
          expect((await driver.find('ext_row', { where: { [field]: value } })).map((r: any) => [r.id, r[field]]), field).toEqual([['r2', value]]);
          const rows = await driver.find('ext_row', { orderBy: [{ field, order: 'desc' }] });
          expect(rows.map((r: any) => r.id), field).toEqual(['r3', 'r2', 'r1']);
        }
      });

      it('findWithWindowFunctions answers the same rows', async () => {
        const rows = await driver.findWithWindowFunctions('ext_row', {
          windowFunctions: [{ function: 'ROW_NUMBER', alias: 'position', orderBy: [{ field: 'id', order: 'asc' }] }],
        } as any);
        expect(sorted(rows).map(({ position, ...row }: any) => ({ ...row, position: Number(position) })))
          .toEqual(REMOTE_ROWS.map((r, i) => ({ ...presented(r), position: i + 1 })));
      });

      it('create, bulkCreate and update store each field in its own column, and answer the stored row', async () => {
        const row = (id: string) => ({ id, alpha: `alpha-${id}`, beta: `beta-${id}`, gamma: `gamma-${id}`, flag: 9 });
        expect({ ...(await driver.create('ext_row', presented(row('n1')))) }).toEqual(presented(row('n1')));
        expect(await stored('n1')).toEqual(row('n1'));

        expect(sorted(await driver.bulkCreate('ext_row', [presented(row('n2')), presented(row('n3'))]) as any[]))
          .toEqual([presented(row('n2')), presented(row('n3'))]);
        expect(await stored('n3')).toEqual(row('n3'));

        for (const field of fields) {
          const column = columnOf.get(field) ?? field;
          const before = await stored('r1');
          const after = { ...before, [column]: `set-${field}` };
          expect({ ...(await driver.update('ext_row', 'r1', { [field]: `set-${field}` })) }, field).toEqual(presented(after));
          expect(await stored('r1'), field).toEqual(after);
        }
      });

      // The query builder has no merging insert for SQL Server or Oracle, on any object.
      it.skipIf(cell === MSSQL_CELL || cell === ORACLE_CELL)('upsert answers the stored row', async () => {
        const merged = { ...REMOTE_ROWS[0], alpha: 'alpha-up', beta: 'beta-up' };
        expect({ ...(await driver.upsert('ext_row', presented(merged))) }).toEqual(presented(merged));
        expect(await stored('r1')).toEqual(merged);
      });

      it('distinct and aggregate read the column the row shows', async () => {
        for (const field of fields) {
          const values = REMOTE_ROWS.map((r) => presented(r)[field]);
          expect([...(await driver.distinct('ext_row', field))].sort(), field).toEqual(values);
          const groups = await driver.aggregate('ext_row', {
            groupBy: [field], aggregations: [{ function: 'count', alias: 'n' }],
          });
          expect(groups.map((g: any) => [g[field], Number(g.n)]).sort(), field).toEqual(values.map((v) => [v, 1]));
        }
        const [first, second] = fields;
        const pairs = await driver.aggregate('ext_row', {
          groupBy: [first, second], aggregations: [{ function: 'max', field: fields[2], alias: 'top' }],
        });
        expect(pairs.map((g: any) => ({ ...g })).sort((x, y) => (x[first] < y[first] ? -1 : 1)))
          .toEqual(REMOTE_ROWS.map(presented).map((r) => ({ [first]: r[first], [second]: r[second], top: r[fields[2]] })));
      });
    });

    // PostgreSQL and Oracle tell the two spellings apart, so there the map names no column of the table.
    describe.skipIf(cell.id === 'pg' || cell === ORACLE_CELL)(`external column map in another case than the table's (${cell.label})`, () => {
      let driver: SqlDriver;
      let knex: Knex;
      const stored = async () => (await knex(REMOTE).select('*').orderBy('id')).map((r: any) => ({ ...r }));

      beforeEach(async () => {
        driver = new SqlDriver({ ...cell.config(), schemaMode: 'external' } as any);
        await driver.connect();
        knex = driver.getKnex();
        await knex.schema.dropTable(REMOTE).catch(() => {});
        await knex.schema.createTable(REMOTE, (t) => {
          t.string('id', 40).notNullable().primary();
          t.string('alpha', 40);
          t.string('beta', 40);
        });
        driver.registerExternalObject({
          name: 'ext_case',
          external: { remoteName: REMOTE, columnMap: { ID: 'id', ALPHA: 'title' } },
          fields: { title: { type: 'text' }, beta: { type: 'text' } },
        });
      });

      afterEach(async () => {
        await knex?.schema.dropTable(REMOTE).catch(() => {});
        await driver?.disconnect();
      });

      it('create answers the stored row, with a given and a generated key', async () => {
        expect({ ...(await driver.create('ext_case', { id: 'n1', title: 't-1', beta: 'b-1' })) }).toEqual({ id: 'n1', title: 't-1', beta: 'b-1' });
        const made = await driver.create('ext_case', { title: 't-2', beta: 'b-2' });
        expect({ ...made }).toEqual({ id: expect.stringMatching(/./), title: 't-2', beta: 'b-2' });
        expect(await stored()).toHaveLength(2);
        expect(await stored()).toEqual(expect.arrayContaining([
          { id: 'n1', alpha: 't-1', beta: 'b-1' }, { id: made.id, alpha: 't-2', beta: 'b-2' },
        ]));
      });

      it('bulkCreate answers the stored rows in the order given, with given and generated keys', async () => {
        const made = (await driver.bulkCreate('ext_case', [
          { id: 'z1', title: 't-1', beta: 'b-1' }, { title: 't-2', beta: 'b-2' }, { id: 'a1', title: 't-3', beta: 'b-3' },
        ])) as Array<Record<string, unknown>>;
        expect(made.map((r) => ({ ...r }))).toEqual([
          { id: 'z1', title: 't-1', beta: 'b-1' },
          { id: expect.stringMatching(/./), title: 't-2', beta: 'b-2' },
          { id: 'a1', title: 't-3', beta: 'b-3' },
        ]);
        expect((await stored()).map((r) => r.id).sort()).toEqual(made.map((r) => r.id).sort());
      });

      it('distinct answers the stored values', async () => {
        for (const n of [1, 2, 2]) await knex(REMOTE).insert({ id: `r${Math.random()}`, alpha: `t-${n}`, beta: 'b' });
        expect([...(await driver.distinct('ext_case', 'title'))].sort()).toEqual(['t-1', 't-2']);
        expect(await driver.distinct('ext_case', 'title', { title: 't-2' })).toEqual(['t-2']);
      });
    });
  });
}
