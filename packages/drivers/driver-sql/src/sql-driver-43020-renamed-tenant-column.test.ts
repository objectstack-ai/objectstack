// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43020] The tenant scope of an external object whose `external.columnMap`
 * renames its organization column (ADR-0015 §18, ADR-0131 D8).
 *
 * `applyTenantScope` wrote the declared field name into its predicate, not the
 * remote column the map names, so every tenant-scoped read of such an object
 * was refused `INVALID_FILTER` and every scoped update and delete failed.
 *
 * Two tenants own rows in one remote table, and every door that routes through
 * the scope is asked as one of them: it answers that tenant's rows, and never
 * a row of the other tenant or a row with no tenant. The two directions the
 * fix must not move are pinned beside it: an object without a map keeps its
 * statement, and a tenant column the remote table does not have is refused,
 * never read without the scope.
 *
 * SQLite always runs; the live cells run where the suite provisions them
 * (`OS_TEST_POSTGRES_URL`, `OS_TEST_MYSQL_URL`, `OS_TEST_MSSQL_URL`,
 * `OS_TEST_ORACLE_URL`).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { ReadableIds, type DriverOptions } from '@objectstack/spec/data';
import { SqlDriver } from './sql-driver.js';
import { LATEST_PER_DIRECTIVE } from './sql-driver-latest-per.js';
import {
  DIALECT_CELLS,
  MSSQL_FEDERATION_CELL,
  ORACLE_CELL,
  declareDialectCell,
  type FederationDialectCell,
} from './live-dialect-matrix.testkit.js';

/** The remote table: no column of it is spelled as the field that reads it. */
const REMOTE = 'OS43020_ORDERS';
/** The same rows under the field names: the object that needs no map. */
const PLAIN = 'os43020_plain';

const ROWS = [
  { id: 'a1', organization_id: 'org_a', label: 'a-one', amount: 10 },
  { id: 'a2', organization_id: 'org_a', label: 'a-two', amount: 20 },
  { id: 'b1', organization_id: 'org_b', label: 'b-one', amount: 100 },
  { id: 'b2', organization_id: 'org_b', label: 'b-two', amount: 200 },
  { id: 'b3', organization_id: 'org_b', label: 'b-three', amount: 300 },
  { id: 'n1', organization_id: null, label: 'nobody', amount: 1000 },
];

const FIELDS = {
  organization_id: { type: 'text' }, label: { type: 'text' }, amount: { type: 'number' },
};
const COLUMN_MAP = { ORDER_NO: 'id', TENANT_CODE: 'organization_id', LABEL_TXT: 'label', AMOUNT_NO: 'amount' };

const A: DriverOptions = { tenantId: 'org_a' };
const B: DriverOptions = { tenantId: 'org_b' };

const idsOf = (rows: any[]) => rows.map((r) => String(r.id)).sort();
const refusalOf = (run: () => Promise<unknown>): Promise<any> =>
  run().then((value) => expect.fail(`expected a refusal, got ${JSON.stringify(value)}`), (e) => e);

/**
 * SQL Server answers to its own expectation flag, as Oracle does: the CI job
 * that provisions PostgreSQL and MySQL does not provision it.
 */
const MSSQL_CELL = {
  ...MSSQL_FEDERATION_CELL, expectEnv: 'OS_EXPECT_MSSQL_FEDERATION', live: true,
} as unknown as FederationDialectCell;

for (const cell of [...DIALECT_CELLS, MSSQL_CELL, ORACLE_CELL]) {
  declareDialectCell(cell, '#43020 renamed tenant column', () => {
    describe(`[#43020] an external object whose columnMap renames its tenant column (${cell.label})`, () => {
      const isOracle = cell.label.toLowerCase().includes('oracle');
      let driver: SqlDriver;
      let knex: Knex;

      /** The remote rows as they stand, read past the driver, keyed by field name. */
      const stored = async () => {
        const rows: any[] = await knex(REMOTE).select('*');
        return rows
          .map((r) => ({ id: r.ORDER_NO, organization_id: r.TENANT_CODE, label: r.LABEL_TXT, amount: Number(r.AMOUNT_NO) }))
          .sort((x, y) => (x.id < y.id ? -1 : 1));
      };
      const without = (...ids: string[]) => ROWS.filter((r) => !ids.includes(r.id));

      beforeEach(async () => {
        driver = new SqlDriver({ ...cell.config(), schemaMode: 'external' } as any);
        (driver as any).logger = { debug() {}, info() {}, warn() {}, error() {} };
        await driver.connect();
        knex = driver.getKnex();
        for (const t of [REMOTE, PLAIN]) await knex.schema.dropTable(t).catch(() => {});
        await knex.schema.createTable(REMOTE, (t) => {
          t.string('ORDER_NO', 40).notNullable().primary();
          t.string('TENANT_CODE', 40);
          t.string('LABEL_TXT', 40);
          t.integer('AMOUNT_NO');
        });
        await knex.schema.createTable(PLAIN, (t) => {
          t.string('id', 40).notNullable().primary();
          t.string('organization_id', 40);
          t.string('label', 40);
          t.integer('amount');
        });
        for (const r of ROWS) {
          await knex(REMOTE).insert({ ORDER_NO: r.id, TENANT_CODE: r.organization_id, LABEL_TXT: r.label, AMOUNT_NO: r.amount });
          await knex(PLAIN).insert(r);
        }
        driver.registerExternalObject({ name: 'ext_order', external: { remoteName: REMOTE, columnMap: COLUMN_MAP }, fields: FIELDS });
        driver.registerExternalObject({ name: 'ext_plain', external: { remoteName: PLAIN }, fields: FIELDS });
      });

      afterEach(async () => {
        for (const t of [REMOTE, PLAIN]) await knex?.schema.dropTable(t).catch(() => {});
        await driver?.disconnect();
      });

      it('find answers the caller tenant’s rows only, each under its field names', async () => {
        const a = await driver.find('ext_order', { orderBy: [{ field: 'id', order: 'asc' }] }, A);
        expect(a.map((r: any) => ({ ...r, amount: Number(r.amount) }))).toEqual(ROWS.slice(0, 2));
        expect(idsOf(await driver.find('ext_order', {}, B))).toEqual(['b1', 'b2', 'b3']);
      });

      it('find: a filter, a projection, a sort and a page stay inside the tenant', async () => {
        const where = { amount: { $gte: 20 } };
        expect(idsOf(await driver.find('ext_order', { where }, A))).toEqual(['a2']);
        expect(idsOf(await driver.find('ext_order', { where: { $or: [{ id: 'b1' }, { id: 'a1' }] } }, A))).toEqual(['a1']);
        expect(await driver.find('ext_order', { where: { organization_id: 'org_b' } }, A)).toEqual([]);
        const page = await driver.find(
          'ext_order',
          { fields: ['id', 'label'], orderBy: [{ field: 'amount', order: 'desc' }], limit: 2, offset: 1 },
          B,
        );
        expect(page).toEqual([{ id: 'b2', label: 'b-two' }, { id: 'b1', label: 'b-one' }]);
      });

      it('findOne answers an own row, and null for another tenant’s id or a row with no tenant', async () => {
        expect(await driver.findOne('ext_order', { where: { id: 'a1' } }, A)).toMatchObject({ id: 'a1', organization_id: 'org_a' });
        expect(await driver.findOne('ext_order', { where: { id: 'b1' } }, A)).toBeNull();
        expect(await driver.findOne('ext_order', { where: { id: 'n1' } }, A)).toBeNull();
      });

      it('the group posture’s membership set reads its members and nobody else', async () => {
        const c = { tenantId: 'org_a', tenantIds: ['org_a', 'org_c'] } as DriverOptions;
        expect(idsOf(await driver.find('ext_order', {}, c))).toEqual(['a1', 'a2']);
        const both = { tenantId: 'org_a', tenantIds: ['org_a', 'org_b'] } as DriverOptions;
        expect(idsOf(await driver.find('ext_order', {}, both))).toEqual(['a1', 'a2', 'b1', 'b2', 'b3']);
      });

      it('count, aggregate and distinct cover the tenant’s rows only', async () => {
        expect(await driver.count('ext_order', {}, A)).toBe(2);
        expect(await driver.count('ext_order', {}, B)).toBe(3);
        const total = async (o: DriverOptions) => {
          const [row] = await driver.aggregate(
            'ext_order',
            { aggregations: [{ function: 'sum', field: 'amount', alias: 'total' }, { function: 'count', alias: 'n' }] },
            o,
          );
          return { total: Number((row as any).total), n: Number((row as any).n) };
        };
        expect(await total(A)).toEqual({ total: 30, n: 2 });
        expect(await total(B)).toEqual({ total: 600, n: 3 });
        const grouped = await driver.aggregate(
          'ext_order', { groupBy: ['organization_id'], aggregations: [{ function: 'count', alias: 'n' }] }, A,
        );
        expect(grouped.map((r: any) => ({ ...r, n: Number(r.n) }))).toEqual([{ organization_id: 'org_a', n: 2 }]);
        expect((await driver.distinct('ext_order', 'label', undefined, A)).sort()).toEqual(['a-one', 'a-two']);
        expect(await driver.distinct('ext_order', 'organization_id', undefined, A)).toEqual(['org_a']);
      });

      it('the window-function read, latest-per-group and explain carry the same scope', async () => {
        expect(idsOf(await driver.findWithWindowFunctions('ext_order', {}, A))).toEqual(['a1', 'a2']);
        const newest = {
          [LATEST_PER_DIRECTIVE]: { by: ['organization_id'], orderBy: [{ field: 'amount', order: 'desc' }] },
        } as any;
        expect(idsOf(await driver.find('ext_order', newest, A))).toEqual(['a2']);
        if (isOracle) return; // `explain` runs its own plan statement there.
        const plan: any = await driver.explain('ext_order', {}, A);
        expect(plan.sql).toContain('TENANT_CODE');
        expect(plan.sql).not.toContain('organization_id');
      });

      it('a readable-parent leaf reads only parents of the caller’s tenant', async () => {
        const leaf = ReadableIds.compose(ReadableIds.of('ext_order'), undefined);
        const where = { id: { $in: leaf } };
        expect(idsOf(await driver.find('ext_plain', { where }, A))).toEqual(['a1', 'a2']);
      });

      it('update writes an own row and answers it; another tenant’s row is not found and not written', async () => {
        expect(await driver.update('ext_order', 'a1', { label: 'mine' }, A)).toMatchObject({ id: 'a1', label: 'mine' });
        expect(await driver.update('ext_order', 'b1', { label: 'stolen' }, A)).toBeNull();
        expect(await driver.update('ext_order', 'n1', { label: 'stolen' }, A)).toBeNull();
        expect(await stored()).toEqual(ROWS.map((r) => (r.id === 'a1' ? { ...r, label: 'mine' } : r)));
      });

      it('updateMany and deleteMany reach the tenant’s rows only, whatever the filter admits', async () => {
        expect(await driver.updateMany('ext_order', { where: { amount: { $gte: 0 } } }, { label: 'all' }, A)).toBe(2);
        expect(await stored()).toEqual(ROWS.map((r) => (r.organization_id === 'org_a' ? { ...r, label: 'all' } : r)));
        expect(await driver.deleteMany('ext_order', { where: { amount: { $gte: 0 } } }, B)).toBe(3);
        expect(idsOf(await stored())).toEqual(['a1', 'a2', 'n1']);
      });

      it('delete and bulkDelete remove own rows and leave every other row', async () => {
        expect(await driver.delete('ext_order', 'b1', A)).toBe(false);
        expect(await driver.delete('ext_order', 'a1', A)).toBe(true);
        expect(await stored()).toEqual(without('a1'));
        await driver.bulkDelete('ext_order', ['a2', 'b1', 'n1'], A);
        expect(await stored()).toEqual(without('a1', 'a2'));
      });

      it('create stamps the caller’s tenant on the remote column and reads the row back', async () => {
        expect(await driver.create('ext_order', { id: 'a9', label: 'new', amount: 1 }, A))
          .toMatchObject({ id: 'a9', organization_id: 'org_a', label: 'new' });
        expect((await stored()).find((r) => r.id === 'a9')?.organization_id).toBe('org_a');
      });

      // The query builder has no merging insert for SQL Server or Oracle, on any object.
      it.skipIf(isOracle || cell === MSSQL_CELL)('upsert merges an own row, and is refused on another tenant’s', async () => {
        expect(await driver.upsert('ext_order', { id: 'a1', label: 'again' }, undefined, A)).toMatchObject({ id: 'a1', label: 'again' });
        expect(await refusalOf(() => driver.upsert('ext_order', { id: 'b1', label: 'stolen' }, undefined, A)))
          .toMatchObject({ code: 'UNIQUE_VIOLATION' });
        expect((await stored()).find((r) => r.id === 'b1')).toEqual(ROWS[2]);
      });

      it('a call with no tenant is unscoped, as before', async () => {
        expect(await driver.count('ext_order', {}, { bypassTenantAudit: true })).toBe(ROWS.length);
      });

      it('an object without a map keeps its statement', async () => {
        expect(idsOf(await driver.find('ext_plain', {}, A))).toEqual(['a1', 'a2']);
        const probe = (driver as any).getBuilder('ext_plain');
        (driver as any).applyTenantScope(probe, 'ext_plain', A);
        const twin = knex(PLAIN).where('organization_id', 'org_a');
        expect(probe.toSQL().sql).toBe(twin.toSQL().sql);
        expect(probe.toSQL().bindings).toEqual(twin.toSQL().bindings);
      });

      describe('a tenant column the remote table does not have is refused, never read unscoped', () => {
        it.each([
          ['the map names no column for it', { ORDER_NO: 'id', LABEL_TXT: 'label', AMOUNT_NO: 'amount' }],
          ['the map names a column that is not there', { ORDER_NO: 'id', LABEL_TXT: 'label', AMOUNT_NO: 'amount', GONE: 'organization_id' }],
        ])('%s', async (_name, columnMap) => {
          driver.registerExternalObject({ name: 'ext_lost', external: { remoteName: REMOTE, columnMap }, fields: FIELDS });
          for (const read of [
            () => driver.find('ext_lost', {}, A),
            () => driver.find('ext_lost', { fields: ['id'], orderBy: [{ field: 'amount', order: 'asc' }] }, A),
            () => driver.findOne('ext_lost', { where: { id: 'b1' } }, A),
            () => driver.count('ext_lost', {}, A),
          ]) {
            expect(await refusalOf(read)).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
          }
          await refusalOf(() => driver.aggregate('ext_lost', { aggregations: [{ function: 'count', alias: 'n' }] }, A));
          await refusalOf(() => driver.distinct('ext_lost', 'label', undefined, A));
          await refusalOf(() => driver.findWithWindowFunctions('ext_lost', {}, A));
          await refusalOf(() => driver.update('ext_lost', 'b1', { amount: 0 }, A));
          await refusalOf(() => driver.updateMany('ext_lost', {}, { amount: 0 }, A));
          await refusalOf(() => driver.delete('ext_lost', 'b1', A));
          await refusalOf(() => driver.deleteMany('ext_lost', {}, A));
          await refusalOf(() => driver.bulkDelete('ext_lost', ['b1'], A));
          expect(await stored()).toEqual(ROWS);
        });
      });
    });
  });
}
