// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A field of an external object that `external.columnMap` names no column for
 * reads the remote column of its own name (ADR-0015 §18), unless the map gives
 * that column to another field. The field then has no remote column: a
 * projection answers what it answers for any field the table has no column
 * for, and a filter or a write that names the field is refused before it sends
 * a statement, so a transaction it ran in goes on.
 *
 * SQLite always runs; the live cells run where the suite provisions them
 * (`OS_TEST_POSTGRES_URL`, `OS_TEST_MYSQL_URL`, `OS_TEST_MSSQL_URL`,
 * `OS_TEST_ORACLE_URL`).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DriverOptions } from '@objectstack/spec/data';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import {
  DIALECT_CELLS,
  MSSQL_FEDERATION_CELL,
  ORACLE_CELL,
  declareDialectCell,
  type FederationDialectCell,
} from './live-dialect-matrix.testkit.js';

const REMOTE = 'os_field_without_column';
const ROWS = [
  { id: 'r1', alpha: 'a-1', beta: 'b-1', created_at: null },
  { id: 'r2', alpha: 'a-2', beta: 'b-2', created_at: null },
];

/** A federated cell answers to its own expectation flag: the job that provisions PostgreSQL and MySQL provisions no SQL Server. */
const MSSQL_CELL = {
  ...MSSQL_FEDERATION_CELL, expectEnv: 'OS_EXPECT_MSSQL_FEDERATION', live: true,
} as unknown as FederationDialectCell;

const refusalOf = (run: () => Promise<unknown>): Promise<any> =>
  run().then((value) => expect.fail(`expected a refusal, got ${JSON.stringify(value)}`), (e) => e);

for (const cell of [...DIALECT_CELLS, MSSQL_CELL, ORACLE_CELL]) {
  declareDialectCell(cell, 'external field without a column', () => {
    /** Column names resolve without regard to case on every dialect but these two. */
    const exactNames = cell === ORACLE_CELL || cell.id === 'pg';

    describe(`an external field whose column the map gives to another field (${cell.label})`, () => {
      let driver: SqlDriver;
      let knex: Knex;
      const stored = async () => (await knex(REMOTE).select('*').orderBy('id')).map((r: any) => ({ ...r }));
      const register = (columnMap: Record<string, string>, fields: string[]) =>
        driver.registerExternalObject({
          name: 'ext_field',
          external: { remoteName: REMOTE, columnMap },
          fields: Object.fromEntries(fields.map((f) => [f, { type: 'text' }])),
        });

      beforeEach(async () => {
        driver = new SqlDriver({ ...cell.config(), schemaMode: 'external' } as any);
        (driver as any).logger = { debug() {}, info() {}, warn() {}, error() {} };
        await driver.connect();
        knex = driver.getKnex();
        await knex.schema.dropTable(REMOTE).catch(() => {});
        await knex.schema.createTable(REMOTE, (t) => {
          t.string('id', 40).notNullable().primary();
          t.string('alpha', 40);
          t.string('beta', 40);
          t.string('created_at', 40);
        });
        for (const row of ROWS) await knex(REMOTE).insert(row);
        // `alpha` is declared, and the remote column `alpha` belongs to `gamma`.
        register({ alpha: 'gamma' }, ['alpha', 'beta', 'gamma']);
      });

      afterEach(async () => {
        await knex?.schema.dropTable(REMOTE).catch(() => {});
        await driver?.disconnect();
      });

      it('a row carries the value under the mapped field only, whatever the projection', async () => {
        for (const query of [{}, { fields: ['id', 'alpha'] }, { fields: ['id', 'alpha', 'gamma'] }]) {
          const rows = await driver.find('ext_field', query);
          expect(rows.map((r: any) => r.id).sort()).toEqual(['r1', 'r2']);
          for (const row of rows as any[]) expect(row).not.toHaveProperty('alpha');
        }
        expect(await driver.findOne('ext_field', { where: { gamma: 'a-1' } })).toMatchObject({ id: 'r1', gamma: 'a-1', beta: 'b-1' });
      });

      it('a filter by the field is refused, at every door that takes one', async () => {
        for (const where of [{ alpha: 'a-1' }, { $or: [{ alpha: { $contains: 'a' } }, { id: 'r1' }] }, { beta: { $ne: { $field: 'alpha' } } }]) {
          expect(await refusalOf(() => driver.find('ext_field', { where }))).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
          expect(await refusalOf(() => driver.count('ext_field', { where }))).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
          expect(await refusalOf(() => driver.updateMany('ext_field', { where }, { beta: 'x' }))).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
          expect(await refusalOf(() => driver.deleteMany('ext_field', { where }))).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
        }
        expect(await stored()).toEqual(ROWS);
      });

      it('a group, an aggregate and a distinct over the field are refused', async () => {
        for (const read of [
          () => driver.aggregate('ext_field', { groupBy: ['alpha'], aggregations: [{ function: 'count', alias: 'n' }] }),
          () => driver.aggregate('ext_field', { aggregations: [{ function: 'max', field: 'alpha', alias: 'm' }] }),
          () => driver.distinct('ext_field', 'alpha'),
        ]) expect(await refusalOf(read)).toMatchObject({ status: 400 });
        expect([...(await driver.distinct('ext_field', 'gamma'))].sort()).toEqual(['a-1', 'a-2']);
      });

      it('a write that names the field is refused and stores nothing', async () => {
        const row = (id: string) => ({ id, alpha: 'x', beta: 'y' });
        for (const write of [
          () => driver.create('ext_field', row('n1')),
          () => driver.create('ext_field', { ...row('n1'), gamma: 'z' }),
          () => driver.bulkCreate('ext_field', [{ id: 'n1', beta: 'y' }, row('n2')]),
          () => driver.update('ext_field', 'r1', { alpha: 'x' }),
          () => driver.updateMany('ext_field', {}, { alpha: null }),
          // Oracle refuses every upsert, before it reads the row.
          ...(cell === ORACLE_CELL ? [] : [() => driver.upsert('ext_field', row('r1'))]),
        ]) {
          expect(await refusalOf(write)).toMatchObject({ code: 'INVALID_FIELD', status: 400, field: 'alpha', object: 'ext_field' });
        }
        expect(await stored()).toEqual(ROWS);
      });

      it('a write that leaves the field out, or undefined, reaches the mapped column', async () => {
        await driver.update('ext_field', 'r1', { gamma: 'set', alpha: undefined });
        await driver.create('ext_field', { id: 'n1', gamma: 'new', beta: 'y' });
        expect((await stored()).map((r: any) => [r.id, r.alpha])).toEqual([['n1', 'new'], ['r1', 'set'], ['r2', 'a-2']]);
      });

      it('a field the map leaves to its own column reads and writes that column', async () => {
        expect((await driver.find('ext_field', { where: { beta: 'b-2' } })).map((r: any) => r.id)).toEqual(['r2']);
        await driver.update('ext_field', 'r1', { beta: 'set' });
        expect((await stored())[0].beta).toBe('set');
        // `createdAt` is an alias of the mapped field, not another field.
        register({ created_at: 'created_at', alpha: 'gamma' }, ['gamma', 'created_at']);
        expect((await driver.find('ext_field', { orderBy: [{ field: 'createdAt', order: 'asc' }, { field: 'id', order: 'desc' }] })).map((r: any) => r.id)).toEqual(['r2', 'r1']);
      });

      it('the tenant field is held to the same rule: a scoped call is refused, never answered unscoped', async () => {
        register({ organization_id: 'site', alpha: 'gamma' }, ['organization_id', 'site', 'gamma']);
        await knex.schema.alterTable(REMOTE, (t) => { t.string('organization_id', 40); });
        await knex(REMOTE).update({ organization_id: 'org_a' });
        expect(await refusalOf(() => driver.find('ext_field', {}, { tenantId: 'org_a' }))).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
        await refusalOf(() => driver.update('ext_field', 'r1', { gamma: 'x' }, { tenantId: 'org_a' }));
        await refusalOf(() => driver.delete('ext_field', 'r1', { tenantId: 'org_a' }));
        expect((await stored()).map((r: any) => r.alpha)).toEqual(['a-1', 'a-2']);
      });

      it.skipIf(exactNames)('a map that spells the column in another case names the same column', async () => {
        register({ ALPHA: 'gamma' }, ['alpha', 'gamma']);
        expect(await refusalOf(() => driver.find('ext_field', { where: { alpha: 'a-1' } }))).toMatchObject({ code: 'INVALID_FILTER' });
        expect(await refusalOf(() => driver.update('ext_field', 'r1', { alpha: 'x' }))).toMatchObject({ code: 'INVALID_FIELD' });
        for (const query of [{}, { fields: ['id', 'gamma'] }, { fields: ['id', 'alpha'] }, { where: { gamma: 'a-1' } }]) {
          const row = (await driver.find('ext_field', query)).find((r) => r.id === 'r1')!;
          expect(row).toMatchObject({ id: 'r1', gamma: 'a-1' });
          for (const key of ['alpha', 'ALPHA']) expect(row).not.toHaveProperty(key);
        }
        const detail = await driver.findOne('ext_field', { where: { id: 'r1' } });
        expect(detail).toMatchObject({ id: 'r1', gamma: 'a-1' });
        for (const key of ['alpha', 'ALPHA']) expect(detail).not.toHaveProperty(key);
        await driver.update('ext_field', 'r1', { gamma: 'set' });
        expect((await stored())[0]).toMatchObject({ id: 'r1', alpha: 'set' });
      });

      it.skipIf(exactNames)('a row with both spellings of a name takes the mapped value from the spelling of the map', () => {
        // A SQL Server database with a case-sensitive collation holds both columns in one table.
        register({ ALPHA: 'gamma' }, ['alpha', 'gamma']);
        const present = (row: Record<string, unknown>) =>
          (driver as unknown as { formatOutput(object: string, row: Record<string, unknown>): unknown }).formatOutput('ext_field', row);
        expect(present({ ALPHA: 'mapped', alpha: 'own' })).toEqual({ gamma: 'mapped', alpha: 'own' });
        expect(present({ alpha: 'own', ALPHA: 'mapped' })).toEqual({ gamma: 'mapped', alpha: 'own' });
      });

      it.skipIf(exactNames)('a map that spells the key column in another case still reads pages in order', async () => {
        register({ ID: 'code' }, ['code', 'alpha', 'beta']);
        const pages = [];
        for (const offset of [0, 1]) pages.push(...(await driver.find('ext_field', { limit: 1, offset, orderBy: [{ field: 'code', order: 'desc' }] })));
        expect(pages.map((r) => r.code)).toEqual(['r2', 'r1']);
        expect((await driver.find('ext_field', { limit: 5, offset: 0 })).map((r) => r.code).sort()).toEqual(['r1', 'r2']);
      });

      it('an object whose id column is mapped to another field refuses every write that needs the id, and stores nothing', async () => {
        register({ id: 'code' }, ['code', 'alpha', 'beta']);
        for (const run of [
          () => driver.create('ext_field', { code: 'n1', beta: 'x' }),
          () => driver.bulkCreate('ext_field', [{ code: 'n1', beta: 'x' }]),
          () => driver.update('ext_field', 'r1', { beta: 'x' }),
          () => driver.bulkUpdate('ext_field', [{ id: 'r1', data: { beta: 'x' } }]),
          () => driver.delete('ext_field', 'r1'),
          () => driver.bulkDelete('ext_field', ['r1']),
        ]) {
          expect(await refusalOf(run)).toMatchObject({ code: 'INVALID_FIELD', status: 400, field: 'id', object: 'ext_field' });
        }
        expect(await stored()).toEqual(ROWS);
        // The other field reads the column, and a bulk write by it goes through.
        expect((await driver.find('ext_field', { where: { code: 'r1' } })).map((r) => [r.code, r.beta])).toEqual([['r1', 'b-1']]);
        await driver.updateMany('ext_field', { where: { code: 'r1' } }, { beta: 'set' });
        expect((await stored())[0]).toMatchObject({ id: 'r1', beta: 'set' });
      });

      // Oracle refuses every upsert, before it reads the conflict key.
      it.skipIf(cell === ORACLE_CELL)('an upsert whose conflict key is the field is refused', async () => {
        const run = () => driver.upsert('ext_field', { id: 'r1', beta: 'x' }, ['alpha']);
        expect(await refusalOf(run)).toMatchObject({ code: 'INVALID_FIELD', status: 400, field: 'alpha', object: 'ext_field' });
        expect(await stored()).toEqual(ROWS);
      });

      describe('a refusal is made before the statement', () => {
        /** By id where the map gives the remote `id` to another field, and by any other field it leaves without a column. */
        const writes: Array<[string, string, (options?: DriverOptions) => Promise<unknown>]> = [
          ['update', 'id', (o) => driver.update('ext_field', 'r1', { beta: 'x' }, o)],
          ['delete', 'id', (o) => driver.delete('ext_field', 'r1', o)],
          ['bulkDelete', 'id', (o) => driver.bulkDelete('ext_field', ['r1', 'r2'], o)],
          ...(cell === ORACLE_CELL ? [] : [
            ['upsert', 'id', (o) => driver.upsert('ext_field', { id: 'r1', beta: 'x' }, undefined, o)],
            ['upsert by a conflict key', 'gamma', (o) => driver.upsert('ext_field', { beta: 'x' }, ['gamma'], o)],
          ] as Array<[string, string, (options?: DriverOptions) => Promise<unknown>]>),
        ];
        const filters: Array<[string, (options?: DriverOptions) => Promise<unknown>]> = [
          ['find by id', (o) => driver.find('ext_field', { where: { id: 'r1' } }, o)],
          ['findOne by id', (o) => driver.findOne('ext_field', { where: { id: 'r1' } }, o)],
          ['find by an operator', (o) => driver.find('ext_field', { where: { id: { $in: ['r1'] } } }, o)],
          ['find in a group', (o) => driver.find('ext_field', { where: { $or: [{ gamma: 'x' }, { beta: { $eq: 'b-1' } }] } }, o)],
          ['count', (o) => driver.count('ext_field', { where: { gamma: 'x' } }, o)],
          ['distinct', (o) => driver.distinct('ext_field', 'beta', { gamma: 'x' }, o)],
          ['aggregate', (o) => driver.aggregate('ext_field', { where: { gamma: 'x' }, aggregations: [{ function: 'count', alias: 'n' }] }, o)],
          ['updateMany', (o) => driver.updateMany('ext_field', { where: { gamma: 'x' } }, { beta: 'x' }, o)],
          ['deleteMany', (o) => driver.deleteMany('ext_field', { where: { gamma: 'x' } }, o)],
        ];
        beforeEach(() => register({ id: 'number', gamma: 'delta' }, ['number', 'alpha', 'beta', 'gamma', 'delta']));

        /** The refusal of `run`, and the statements it sent. */
        const refused = async (run: () => Promise<unknown>) => {
          const statements: string[] = [];
          const seen = ({ sql }: { sql: string }) => { statements.push(sql); };
          knex.on('query', seen);
          const error = await refusalOf(run).finally(() => knex.removeListener('query', seen));
          expect(error.message).not.toContain('no_remote_column');
          return { error, statements };
        };

        it('a write that finds its rows by the field sends none', async () => {
          for (const [door, field, run] of writes) {
            const { error, statements } = await refused(() => run());
            expect(error, door).toMatchObject({ code: 'INVALID_FIELD', status: 400, field, object: 'ext_field' });
            expect(statements, door).toEqual([]);
          }
          expect(await stored()).toEqual(ROWS);
        });

        it('a bulkDelete of no ids has no row to find, and still succeeds', async () => {
          await driver.bulkDelete('ext_field', []);
          expect(await stored()).toEqual(ROWS);
        });

        it('a filter by the field sends none to the table', async () => {
          for (const [door, run] of filters) {
            const { error, statements } = await refused(() => run());
            expect(error, door).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
            // Oracle's catalog is read before a filter compiles; that statement succeeds.
            expect(statements.filter((sql) => sql.includes(REMOTE)), door).toEqual([]);
          }
          expect(await stored()).toEqual(ROWS);
        });

        it('the transaction it ran in goes on', async () => {
          const doors = [...writes.map(([door, , run]) => [door, run] as const), ...filters];
          await knex.transaction(async (transaction) => {
            for (const [door, run] of doors) {
              await refusalOf(() => run({ transaction }));
              const next = await driver.find('ext_field', { where: { number: 'r1' } }, { transaction });
              expect(next.map((r) => r.beta), door).toEqual(['b-1']);
            }
            await driver.updateMany('ext_field', { where: { number: 'r1' } }, { beta: 'after' }, { transaction });
          });
          expect((await stored()).map((r) => r.beta)).toEqual(['after', 'b-2']);
        });

        it('an id mapped to a key column of its own still finds its row', async () => {
          register({ id: 'number', alpha: 'id' }, ['number', 'beta']);
          expect(await driver.findOne('ext_field', { where: { id: 'a-1' } })).toMatchObject({ id: 'a-1', number: 'r1' });
          expect(await driver.update('ext_field', 'a-1', { beta: 'set' })).toMatchObject({ id: 'a-1', beta: 'set' });
          expect(await driver.delete('ext_field', 'a-2')).toBe(true);
          expect(await stored()).toEqual([{ ...ROWS[0], beta: 'set' }]);
        });
      });

      it.runIf(exactNames)('a column that differs in case only is a column of its own', async () => {
        await knex.schema.alterTable(REMOTE, (t) => { t.string('ALPHA', 40); });
        await knex(REMOTE).where('id', 'r1').update({ ALPHA: 'upper' });
        register({ ALPHA: 'gamma' }, ['alpha', 'beta', 'gamma']);
        expect(await driver.findOne('ext_field', { where: { alpha: 'a-1' } })).toMatchObject({ id: 'r1', alpha: 'a-1', gamma: 'upper' });
        expect((await driver.find('ext_field', { orderBy: [{ field: 'id', order: 'asc' }] })).map((r) => [r.id, r.alpha, r.gamma ?? null]))
          .toEqual([['r1', 'a-1', 'upper'], ['r2', 'a-2', null]]);
        expect((await driver.find('ext_field', { where: { gamma: 'upper' } })).map((r) => r.id)).toEqual(['r1']);
        await driver.update('ext_field', 'r1', { alpha: 'set' });
        expect((await stored())[0]).toMatchObject({ alpha: 'set', ALPHA: 'upper' });
      });
    });
  });
}

describe('a field and a row key match the column map alike, under every client name', () => {
  // No server: `remoteColumn` and `formatOutput` are asked directly.
  for (const [client, exact] of [
    ['better-sqlite3', false], ['mysql2', false], ['mssql', false], ['redshift', false],
    ['pg', true], ['pgnative', true], ['cockroachdb', true], ['oracledb', true],
  ] as const) {
    it(`${client}: names that differ in case only are ${exact ? 'two columns' : 'one column'}`, async () => {
      const driver = new SqlDriver({ client, connection: {}, useNullAsDefault: true, schemaMode: 'external' } as unknown as ConstructorParameters<typeof SqlDriver>[0]);
      try {
        driver.registerExternalObject({
          name: 'ext_field',
          external: { remoteName: REMOTE, columnMap: { ALPHA: 'gamma' } },
          fields: { alpha: { type: 'text' }, gamma: { type: 'text' } },
        });
        const asked = driver as unknown as {
          remoteColumn(object: string, field: string, fallback: string): string;
          formatOutput(object: string, row: Record<string, unknown>): Record<string, unknown>;
        };
        expect(asked.remoteColumn('ext_field', 'alpha', 'alpha') === 'alpha').toBe(exact);
        expect(asked.formatOutput('ext_field', { id: 'r1', alpha: 'a-1' })).toEqual({ id: 'r1', [exact ? 'alpha' : 'gamma']: 'a-1' });
      } finally {
        await driver.disconnect().catch(() => {});
      }
    });
  }
});
