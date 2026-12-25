// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44857, ADR-0170 D3] On MySQL, an analytics statement whose read scope
 * holds a fixed-read leaf (`SharedRecordIds`, `UnitSharedRecordIds`) reads the
 * grants once, not once per record.
 *
 * The native compiler states the plan hint `driver-sql` states
 * (`MYSQL_FIXED_READ_LEAF_PLAN_HINT`, `@objectstack/core`) after the
 * statement's own `SELECT`, the one place MySQL takes it, and the ObjectQL
 * face's echo prints it, since the driver that runs that statement states it.
 *
 *   - **text**, every run: which statement carries it, once, and which does not;
 *   - **mysql, EXECUTED** where `OS_TEST_MYSQL_URL` is set, a named skip
 *     otherwise (CI provisions it in the Temporal Conformance job): the
 *     statement answers the scope's rows, and the server's own
 *     `EXPLAIN FORMAT=TREE` shows the grants read once, against the same
 *     statement without the hint, where they are read for each record.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { MYSQL_FIXED_READ_LEAF_PLAN_HINT } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharedRecordIds, UnitSharedRecordIds } from '@objectstack/spec/data';
import type { Cube } from '@objectstack/spec/data';
import type { AnalyticsQuery } from '@objectstack/spec/contracts';

import { NativeSQLStrategy } from '../strategies/native-sql-strategy.js';
import { ObjectQLStrategy } from '../strategies/objectql-strategy.js';
import type { DatasetScopedStrategyContext } from '../strategies/types.js';

const DEAL = 'os44857_deal';
const ACCOUNT = 'os44857_account';
const GRANTS = 'sys_record_share';
const HINT = `/*+ ${MYSQL_FIXED_READ_LEAF_PLAN_HINT} */`;

const CUBE = {
  name: 'deals',
  title: 'Deals',
  sql: DEAL,
  public: true,
  measures: { n: { type: 'count', sql: '*', label: 'n' } },
  dimensions: {
    stage: { type: 'string', sql: 'stage', label: 'Stage' },
    'account.region': { type: 'string', sql: 'account.region', label: 'Region' },
  },
  joins: { account: { name: ACCOUNT, relationship: 'many_to_one', sql: '{CUBE}.account = {account}.id' } },
} as unknown as Cube;

const BY_STAGE = { cube: 'deals', measures: ['n'], dimensions: ['stage'] } as unknown as AnalyticsQuery;
const BY_REGION = { cube: 'deals', measures: ['n'], dimensions: ['account.region'] } as unknown as AnalyticsQuery;

const unitLeaf = (object: string) =>
  UnitSharedRecordIds.read({ object, user: 'u1', recipientType: 'business_unit', organization: 'org_a', units: ['bu_plan'] });
/** The shape a sharing scope has: the owner's own, or what a grant names. */
const scopeOf = (leaf: unknown) => ({ $or: [{ owner: 'u_none' }, { id: { $in: leaf } }] });

const ctxOf = (dialect: string, scopes: Record<string, unknown>, more: object = {}): DatasetScopedStrategyContext =>
  ({
    getCube: (name: string) => (name === CUBE.name ? CUBE : undefined),
    queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: true, inMemory: false }),
    sqlDialect: () => dialect,
    getReadScope: (object: string) => scopes[object],
    ...more,
  }) as unknown as DatasetScopedStrategyContext;

const native = async (dialect: string, query: AnalyticsQuery, scopes: Record<string, unknown>) =>
  (await new NativeSQLStrategy().generateSql(query, ctxOf(dialect, scopes))).sql;

/** Stated once, right after the statement's own SELECT. */
const expectHinted = (sql: string) => {
  expect(sql.startsWith(`SELECT ${HINT} `), sql).toBe(true);
  expect(sql.split(HINT)).toHaveLength(2);
};

describe('[#44857] the MySQL plan hint of a read scope that holds a fixed-read leaf', () => {
  it('the native statement states it once, for either leaf', async () => {
    expectHinted(await native('mysql', BY_STAGE, { [DEAL]: scopeOf(unitLeaf(DEAL)) }));
    expectHinted(await native('mysql', BY_STAGE, { [DEAL]: scopeOf(SharedRecordIds.read(DEAL, 'u1')) }));
  });

  it("the native statement states it for a joined object's scope too", async () => {
    expectHinted(await native('mysql', BY_REGION, { [ACCOUNT]: scopeOf(unitLeaf(ACCOUNT)) }));
  });

  it("the ObjectQL face's echo prints it, as the driver's statement carries it", async () => {
    const { sql } = await new ObjectQLStrategy().generateSql(BY_STAGE, ctxOf('mysql', { [DEAL]: scopeOf(unitLeaf(DEAL)) }));
    expectHinted(sql);
  });

  it('a scope with no leaf, and every other dialect, get none', async () => {
    expect(await native('mysql', BY_STAGE, { [DEAL]: { owner: 'u1' } })).not.toContain('/*+');
    expect(await native('mysql', BY_STAGE, {})).not.toContain('/*+');
    for (const dialect of ['sqlite', 'postgres']) {
      expect(await native(dialect, BY_STAGE, { [DEAL]: scopeOf(unitLeaf(DEAL)) }), dialect).not.toContain('/*+');
    }
  });
});

const MYSQL_URL = process.env.OS_TEST_MYSQL_URL;

describe.skipIf(!MYSQL_URL)(
  `[#44857] the plan MySQL picks for the native statement${MYSQL_URL ? '' : ' (skipped: set OS_TEST_MYSQL_URL to run this cell)'}`,
  () => {
    const DATABASE = 'os44857_analytics';
    const RECORDS = 4000;
    const GRANTED = 1500;
    /** How the plan names a subquery it runs for each record. */
    const DEPENDENT = /subquery in condition; dependent/;
    let driver: any;
    let conn: any;

    const run = async (sql: string, params: readonly unknown[]): Promise<Record<string, unknown>[]> =>
      (await conn.raw(sql.replace(/\$\d+/g, '?'), params))[0];

    beforeAll(async () => {
      // A database of its own: `sys_record_share` is a name every live suite shares.
      const admin: any = new SqlDriver({ client: 'mysql2', connection: MYSQL_URL! } as never);
      await admin.execute(`drop database if exists ${DATABASE}`);
      await admin.execute(`create database ${DATABASE}`);
      await admin.disconnect();
      const url = new URL(MYSQL_URL!);
      url.pathname = `/${DATABASE}`;
      // One connection, so the limit set below holds for every statement.
      driver = new SqlDriver({ client: 'mysql2', connection: url.toString(), pool: { min: 1, max: 1 } } as never);
      const text = { type: 'text', maxLength: 100 };
      await driver.initObjects([
        { name: DEAL, fields: { owner: text, stage: text, account: text } },
        {
          name: GRANTS,
          fields: Object.fromEntries(
            ['object_name', 'recipient_type', 'recipient_id', 'source', 'source_id', 'record_id', 'access_level', 'organization_id'].map((f) => [f, text]),
          ),
          // The product's own (`sys-record-share.object.ts`): the plan turns on them.
          indexes: [
            { fields: ['object_name', 'recipient_type', 'recipient_id'] },
            { fields: ['object_name', 'record_id'] },
            { fields: ['source', 'source_id'] },
          ],
        },
      ]);
      conn = driver.knex;
      const id = (i: number) => `r${String(i).padStart(6, '0')}`;
      await conn.batchInsert(DEAL, Array.from({ length: RECORDS }, (_, i) => ({ id: id(i), owner: `o${i % 50}`, stage: `s${i % 2}` })), 1000);
      await conn.batchInsert(GRANTS, Array.from({ length: GRANTED }, (_, i) => ({
        id: `g${i}`, object_name: DEAL, recipient_type: 'business_unit', recipient_id: 'bu_plan', source: 'rule', source_id: 'rule_1',
        record_id: id(i), access_level: 'read', organization_id: 'org_a',
      })), 1000);
      await conn.raw(`analyze table ${DEAL}, ${GRANTS}`);
      // MySQL prices the id list against this limit, so 16 KB meets 1,500 grants
      // as the 16 MB default meets tens of thousands.
      await conn.raw('set session max_heap_table_size = 16384');
    }, 60_000);

    afterAll(async () => {
      await driver?.execute(`drop database if exists ${DATABASE}`).catch(() => {});
      await driver?.disconnect?.();
    });

    it("answers the scope's rows, and reads the grants once", async () => {
      const { sql, params } = await new NativeSQLStrategy().generateSql(BY_STAGE, ctxOf('mysql', { [DEAL]: scopeOf(unitLeaf(DEAL)) }));
      expectHinted(sql);
      const rows = await run(sql, params);
      expect(rows.map((r) => [r.stage, Number(r.n)]).sort()).toEqual([['s0', GRANTED / 2], ['s1', GRANTED / 2]]);

      const planOf = async (statement: string) => String((await run(`explain format=tree ${statement}`, params))[0].EXPLAIN);
      expect(await planOf(sql)).not.toMatch(DEPENDENT);
      // CONTROL: without the hint this server reads the grants for each record.
      expect(await planOf(sql.replace(`${HINT} `, ''))).toMatch(DEPENDENT);
    }, 60_000);
  },
);
