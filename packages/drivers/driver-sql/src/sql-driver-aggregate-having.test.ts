// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47176] `aggregate()` applies the `having` the engine hands on the
 * order-and-cut directive inside its one statement: the order, the cut and the
 * count of groups are of the groups it keeps.
 *
 * Every condition is held to the SERVED rows: the groups it keeps are the ones
 * the same condition, read over the plain grouped answer, keeps. That is the
 * answer `having` has wherever the engine applies it (`objectql`
 * `having-filter.ts`, held to the same conditions in `aggregate-having-plan.test.ts`).
 *
 * Live cells run where the suite provisions them (`OS_TEST_POSTGRES_URL`,
 * `OS_TEST_MYSQL_URL`); SQLite always runs.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { SqlDriver } from './sql-driver.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';
import { AGGREGATE_ORDER_CUT_DIRECTIVE } from './sql-driver-aggregation.js';
import type { AggregateGroupCondition } from './sql-driver-aggregate-having.js';

const TABLE = 'os_agg_having_deal';
const COUNT_COLUMN = '__os_total_groups';

const ROWS = [
  { id: '1', region: 'north', amount: 0.1, score: 4 },
  { id: '2', region: 'north', amount: 0.2, score: 5 },
  { id: '3', region: 'south', amount: 19.99, score: null },
  { id: '4', region: 'east', amount: -3, score: 0 },
  { id: '5', region: 'west', amount: null, score: 2 },
  { id: '6', region: null, amount: 1234567.891, score: 7 },
  { id: '7', region: 'mid', amount: 10, score: 1 },
  { id: '8', region: 'mid', amount: 11, score: 2 },
  { id: '9', region: 'mid', amount: 12, score: 2 },
];

const GROUPED = {
  groupBy: ['region'],
  aggregations: [
    { function: 'sum' as const, field: 'amount', alias: 'total' },
    { function: 'count' as const, alias: 'n' },
    { function: 'avg' as const, field: 'score', alias: 'mean' },
    { function: 'min' as const, field: 'amount', alias: 'least' },
    { function: 'max' as const, field: 'amount', alias: 'most' },
    { function: 'count_distinct' as const, field: 'score', alias: 'scores' },
  ],
};

const compare = (column: string, op: '=' | '>' | '>=' | '<' | '<=', value: number): AggregateGroupCondition => ({ kind: 'compare', column, op, value });
const empty = (column: string): AggregateGroupCondition => ({ kind: 'empty', column });
const not = (of: AggregateGroupCondition): AggregateGroupCondition => ({ kind: 'not', of });
const among = (column: string, ...values: number[]): AggregateGroupCondition => ({ kind: 'in', column, values });

/** The condition over a served row. */
function holds(c: AggregateGroupCondition, row: Record<string, any>): boolean {
  switch (c.kind) {
    case 'and': return c.of.every((x) => holds(x, row));
    case 'or': return c.of.some((x) => holds(x, row));
    case 'not': return !holds(c.of, row);
    case 'empty': return row[c.column] === null;
    case 'in': return c.values.includes(row[c.column]);
    case 'compare': {
      const v = row[c.column];
      if (v === null) return false;
      return c.op === '=' ? v === c.value : c.op === '>' ? v > c.value : c.op === '>=' ? v >= c.value : c.op === '<' ? v < c.value : v <= c.value;
    }
  }
}

/** Each condition, and how many of the six groups it keeps. */
const CONDITIONS: ReadonlyArray<readonly [string, AggregateGroupCondition, number]> = [
  ['a total above', compare('total', '>', 10), 3],
  ['a total of the sum of two doubles', compare('total', '=', 0.1 + 0.2), 1],
  ['not that total', not(compare('total', '=', 0.1 + 0.2)), 5],
  ['a total over nothing, as the 0 it is served as', compare('total', '=', 0), 1],
  ['a total at most 0', compare('total', '<=', 0), 2],
  ['a total with no value: none, it is served as 0', empty('total'), 0],
  ['an exact decimal', compare('most', '=', 19.99), 1],
  ['an exact decimal, at least', compare('most', '>=', 1234567.891), 1],
  ['an average with a fraction', compare('mean', '=', 4.5), 1],
  ['an average that no decimal holds', compare('mean', '=', 5 / 3), 1],
  ['an average below: not of the group with none', compare('mean', '<', 3), 3],
  ['not below: of the group with none too', not(compare('mean', '<', 3)), 3],
  ['an average with no value', empty('mean'), 1],
  ['a list', among('n', 2, 3), 2],
  ['a list of decimals', among('least', 0.1, 19.99, 77), 2],
  ['not in the list: of the group with none too', not(among('least', 0.1, 19.99)), 4],
  ['a grouped field with no value', empty('region'), 1],
  ['a grouped field with one', not(empty('region')), 5],
  ['a distinct count over nothing', compare('scores', '=', 0), 1],
  ['both', { kind: 'and', of: [compare('total', '>=', 0), compare('n', '=', 1)] }, 3],
  ['either', { kind: 'or', of: [among('n', 3), empty('region'), { kind: 'and', of: [compare('least', '<', 0)] }] }, 3],
  ['neither', not({ kind: 'or', of: [among('n', 3), empty('region')] }), 4],
  ['an empty all', { kind: 'and', of: [] }, 6],
  ['an empty any', { kind: 'or', of: [] }, 0],
];

function declareCell(cell: DialectCell): void {
  describe(`[#47176] driver-sql — a having inside the ordered and cut statement (${cell.label})`, () => {
    let driver: SqlDriver;
    let whole: Array<Record<string, any>>;

    const read = (having: unknown, over: Record<string, unknown> = {}) => driver.aggregate(TABLE, {
      ...GROUPED,
      [AGGREGATE_ORDER_CUT_DIRECTIVE]: {
        orderBy: [{ column: 'total', order: 'desc' }, { column: 'region', order: 'asc' }], totalGroupsColumn: COUNT_COLUMN, having, ...over,
      },
    } as unknown as DriverQuery);
    const regions = (rows: Array<Record<string, any>>) => rows.map((r) => r.region);

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      await driver.execute(`drop table if exists ${TABLE}`).catch(() => {});
      await driver.initObjects([{ name: TABLE, fields: { region: { type: 'text' }, amount: { type: 'number' }, score: { type: 'number' } } }] as never);
      for (const row of ROWS) await driver.create(TABLE, { ...row }, { bypassTenantAudit: true });
      whole = await read(undefined) as Array<Record<string, any>>;
    });

    afterAll(async () => {
      await driver?.execute(`drop table if exists ${TABLE}`).catch(() => {});
      await driver?.disconnect?.();
    });

    it('CONTROL — no having: every group, in order', () => {
      expect(regions(whole)).toEqual([null, 'mid', 'south', 'north', 'west', 'east']);
    });

    it.each(CONDITIONS)('%s', async (_name, condition, kept) => {
      const expected = whole.filter((row) => holds(condition, row));
      expect(expected, 'the condition over the served rows').toHaveLength(kept);
      const rows = await read(condition) as Array<Record<string, any>>;
      expect(rows).toEqual(expected.map((row) => ({ ...row, [COUNT_COLUMN]: kept })));
    });

    it.runIf(cell.id === 'pg')('no comparison holds of a stored NaN, which the database orders above every number', async () => {
      const top = [{ column: 'region', order: 'asc' }];
      await driver.execute(`insert into ${TABLE} (id, region, amount) values ('nan', 'nan', 'NaN')`);
      try {
        const among = (c: AggregateGroupCondition) => read(c, { orderBy: top }).then((rows) => regions(rows as any).includes('nan'));
        for (const column of ['total', 'most']) {
          expect(await among(compare(column, '>', 10)), column).toBe(false);
          expect(await among(compare(column, '<=', 10)), column).toBe(false);
          expect(await among({ kind: 'in', column, values: [1] }), column).toBe(false);
          expect(await among(not(compare(column, '>', 10))), column).toBe(true);
        }
      } finally {
        await driver.execute(`delete from ${TABLE} where id = 'nan'`);
      }
    });

    it('the page is cut from the kept groups, in one statement that carries the condition, the order and the limit', async () => {
      const seen: string[] = [];
      const knex = (driver as unknown as { knex: { on: Function; off: Function } }).knex;
      const listen = (q: { sql: string }) => { seen.push(q.sql); };
      knex.on('query', listen);
      let rows: Array<Record<string, any>>;
      try {
        rows = await read(compare('total', '<', 100), { limit: 2, offset: 1 }) as Array<Record<string, any>>;
      } finally {
        knex.off('query', listen);
      }
      expect(regions(rows)).toEqual(['south', 'north']);
      expect(rows.map((r) => r[COUNT_COLUMN])).toEqual([5, 5]);
      const statements = seen.filter((s) => /count\(\*\) over \(\)/i.test(s));
      expect(statements).toHaveLength(1);
      expect(statements[0]).toMatch(/__os_groups\W+ where .*__os_c1.* order by .*\blimit\b/is);
    });

    it('a condition the engine did not compose, or over a column the statement does not project, is refused before it runs', async () => {
      for (const bad of [
        { kind: 'compare', column: 'total', op: '> 0 or 1 =', value: 1 }, { kind: 'compare', column: 'total', op: '>', value: '1' },
        { kind: 'in', column: 'total', values: [] }, { kind: 'not' }, { kind: 'raw' }, null, compare('amount', '>', 1),
      ]) {
        const err = await read(bad).then(() => null, (e: Error & { code?: string }) => e);
        expect(err?.code, JSON.stringify(bad)).toBe('INTERNAL_ERROR');
      }
    });
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'aggregate having', declareCell);
