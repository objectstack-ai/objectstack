// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D3, D4] A person admitted by a unit row alone, on every SQL dialect
 * the product measures: the list, its count, a grouped aggregate and one record
 * by its id say the same, the predicate update writes what the edit check
 * allows, and a person who left the unit is refused at the next request.
 *
 * ## The dialect axis
 *
 * The SQLite cell always runs. The PostgreSQL and MySQL cells run where
 * `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` is set and are named skips
 * otherwise. Each owns one schema (PostgreSQL) or database (MySQL), created
 * before and dropped after. No CI job provisions either variable for this
 * package, so both are red-capable and un-run in CI; the change that landed
 * this file carries its local run of the two.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { A, B, DEAL, bootUnitShares, type UnitShares } from './__tests__/unit-share-arms.testkit.js';

const SPACE = `unit_arms_${process.pid}_${Date.now().toString(36)}`;

interface Cell {
  readonly id: string;
  readonly url?: string;
  /** The connection the test's tables live on. */
  readonly config: (url: string) => Record<string, unknown>;
  readonly create?: string;
  readonly drop?: string;
}

const inDatabase = (url: string, database: string) => {
  const target = new URL(url);
  target.pathname = `/${database}`;
  return target.toString();
};

const CELLS: Cell[] = [
  { id: 'sqlite', url: ':memory:', config: (filename) => ({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true }) },
  {
    id: 'postgres',
    url: process.env.OS_TEST_POSTGRES_URL,
    config: (connection) => ({ client: 'pg', connection, searchPath: [SPACE] }),
    create: `CREATE SCHEMA ${SPACE}`,
    drop: `DROP SCHEMA IF EXISTS ${SPACE} CASCADE`,
  },
  {
    id: 'mysql',
    url: process.env.OS_TEST_MYSQL_URL,
    config: (url) => ({ client: 'mysql2', connection: inDatabase(url, SPACE) }),
    create: `CREATE DATABASE ${SPACE}`,
    drop: `DROP DATABASE IF EXISTS ${SPACE}`,
  },
];

/** One statement on the server itself, outside the test's own schema or database. */
async function onServer(cell: Cell, statement: string | undefined): Promise<void> {
  if (!statement) return;
  const server = new SqlDriver({ client: cell.id === 'mysql' ? 'mysql2' : 'pg', connection: cell.url } as never);
  try {
    await server.execute(statement);
  } finally {
    await server.disconnect();
  }
}

for (const cell of CELLS) {
  describe.skipIf(!cell.url)(`[ADR-0170 D3] a person admitted by a unit row alone · ${cell.id}`, () => {
    let t: UnitShares;
    const PEOPLE = {
      /** In a_mid, and in b_low of the other organization. */
      ann: ['alone', 'below', 'in_b', 'twice'],
      /** Under a_mid. */
      low: ['below', 'twice'],
      /** In b_low only. */
      bob: ['in_b'],
      /** In no unit. */
      ben: [],
    } as const;

    beforeAll(async () => {
      await onServer(cell, cell.create);
      t = await bootUnitShares({ config: cell.config(cell.url!) });
      await t.units(A, [['a_top'], ['a_mid', 'a_top'], ['a_low', 'a_mid']]);
      await t.units(B, [['b_top'], ['b_low', 'b_top']]);
      await t.member('ann', 'a_mid', A);
      await t.member('ann', 'b_low', B);
      await t.member('low', 'a_low', A);
      await t.member('bob', 'b_low', B);
      await t.records(DEAL, ['alone', 'below', 'crossed', 'in_b', 'nobody', 'twice']);
      await t.share('alone', 'a_mid', { access_level: 'edit' });
      await t.share('below', 'a_mid', { recipient_type: 'unit_and_subordinates' });
      // Two rules and two widths reach it: one record, counted once.
      await t.share('twice', 'a_mid', { source_id: 'rule_2' });
      await t.share('twice', 'a_mid', { access_level: 'edit', recipient_type: 'unit_and_subordinates' });
      await t.share('in_b', 'b_top', { organization_id: B, recipient_type: 'unit_and_subordinates' });
      await t.share('crossed', 'b_low', { access_level: 'edit' }); // org_a's row, org_b's unit
      await t.share('nobody', 'a_mid', { source: 'manual', access_level: 'edit' });
    }, 120_000);

    afterAll(async () => {
      await t?.close();
      await onServer(cell, cell.drop);
    });

    it.each(Object.entries(PEOPLE))('%s: list, count, aggregate and one record by id agree', async (userId, expected) => {
      const context = { userId };
      expect(await t.list(context)).toEqual(expected);
      expect(await t.count(context)).toBe(expected.length);
      const [total] = await t.ql.aggregate(DEAL, {
        aggregations: [{ function: 'sum', field: 'amount', alias: 'total' }, { function: 'count', alias: 'n' }],
      } as never, { context } as never) as Array<Record<string, unknown>>;
      expect([Number(total?.total ?? 0), Number(total?.n ?? 0)]).toEqual([expected.length, expected.length]);
      for (const id of ['alone', 'below', 'crossed', 'in_b', 'nobody', 'twice']) {
        expect(await t.get(id, context), id).toBe((expected as readonly string[]).includes(id));
      }
    });

    it('a predicate update writes the records the edit check allows', async () => {
      const ids = ['alone', 'below', 'crossed', 'in_b', 'nobody', 'twice'];
      for (const [userId, editable] of Object.entries({ ann: ['alone', 'twice'], low: ['twice'], bob: [], ben: [] } as Record<string, string[]>)) {
        expect(await t.updateMany({ userId }), userId).toEqual(editable);
        const verdicts = await t.service.checkEditMany(DEAL, ids, { userId } as never);
        expect(ids.filter((_, i) => verdicts[i] === 'allow'), userId).toEqual(editable);
      }
    });

    it('a person who left the unit is refused at the next request', async () => {
      const context = { userId: 'low' };
      expect(await t.list(context)).toEqual(PEOPLE.low);
      await t.leave('low', 'a_low');
      expect(await t.list(context)).toEqual([]);
      expect(await t.count(context)).toBe(0);
      expect(await t.updateMany(context)).toEqual([]);
    });
  });
}
