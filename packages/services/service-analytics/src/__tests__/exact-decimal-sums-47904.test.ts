// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47904] A sum of amounts holds the digits the amounts hold: 0.10 and 0.20
 * answer 0.3, never 0.30000000000000004, in the answer of a dataset and in the
 * total a parent stores, on SQLite, PostgreSQL and MySQL.
 *
 * Asked of both strategies (`NativeSQLStrategy` and the engine's aggregate), of
 * the rows path, of a roll-up, and of what analytics reads beside a sum: a
 * total, a comparison, a group of a related record.
 * Every expected number is written by hand.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL, applyInMemoryAggregation } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const ORDER = 'os47904_order';
const LINE = 'os47904_line';
const UNIT = 'os47904_unit';
const RANDOM = 'os47904_random';

const OBJECTS = [
  {
    name: ORDER,
    label: 'Order',
    fields: {
      name: { name: 'name', type: 'text' as const },
      total: { name: 'total', type: 'summary' as const, summaryOperations: { object: LINE, field: 'amount', function: 'sum', relationshipField: 'order' } },
      mean: { name: 'mean', type: 'summary' as const, summaryOperations: { object: LINE, field: 'amount', function: 'avg', relationshipField: 'order' } },
    },
  },
  { name: UNIT, label: 'Unit', fields: { region: { name: 'region', type: 'text' as const } } },
  {
    name: LINE,
    label: 'Line',
    fields: {
      order: { name: 'order', type: 'master_detail' as const, reference: ORDER },
      unit: { name: 'unit', type: 'lookup' as const, reference: UNIT },
      kind: { name: 'kind', type: 'text' as const },
      day: { name: 'day', type: 'date' as const },
      amount: { name: 'amount', type: 'currency' as const },
      qty: { name: 'qty', type: 'number' as const },
    },
  },
  {
    name: RANDOM,
    label: 'Random',
    fields: { kind: { name: 'kind', type: 'text' as const }, amount: { name: 'amount', type: 'number' as const } },
  },
];

/** Per order: the amounts, then their sum and mean. */
const ORDERS: Record<string, { amounts: (number | null)[]; sum: number; avg: number | null }> = {
  two: { amounts: [0.1, 0.2], sum: 0.3, avg: 0.15 },
  three: { amounts: [0.1, 0.2, 0.3], sum: 0.6, avg: 0.2 },
  card: { amounts: [19.99, 0.01, 0.07], sum: 20.07, avg: 6.69 },
  parts: { amounts: [100.3, 130.06], sum: 230.36, avg: 115.18 },
  // Ends at zero on the way and below it: nothing is left behind.
  undo: { amounts: [0.1, 0.2, -0.3], sum: 0, avg: 0 },
  debit: { amounts: [-0.1, -0.2], sum: -0.3, avg: -0.15 },
  // More decimals than the currency has stay in the sum.
  fine: { amounts: [0.1, 0.2, 0.0000012345], sum: 0.3000012345, avg: 0.1000004115 },
  large: { amounts: [12345678901.23, 0.01, 98765432109.87], sum: 111111111011.11, avg: 37037037003.70333 },
  long: { amounts: [0.1234567890123, 0.1], sum: 0.2234567890123, avg: 0.11172839450615 },
  empty: { amounts: [null, null], sum: 0, avg: null },
  many: { amounts: Array.from({ length: 300 }, () => 0.01), sum: 3, avg: 0.01 },
};
const KEYS = Object.keys(ORDERS);

const SUMS = ['amount', 'qty'].map((field) => ({ name: `sum_${field}`, aggregate: 'sum', field }));
const DATASET = {
  name: 'os47904_ds',
  label: 'Lines',
  object: LINE,
  include: ['unit'],
  dimensions: [
    { name: 'kind', field: 'kind', type: 'string' },
    { name: 'region', field: 'unit.region', type: 'string' },
    { name: 'day', field: 'day', type: 'date' },
  ],
  measures: [
    { name: 'cnt', aggregate: 'count' },
    ...SUMS,
    { name: 'avg_amount', aggregate: 'avg', field: 'amount' },
    { name: 'min_amount', aggregate: 'min', field: 'amount' },
    { name: 'max_amount', aggregate: 'max', field: 'amount' },
    { name: 'small', aggregate: 'sum', field: 'amount', filter: { amount: { $lt: 0.25 } } },
    { name: 'small_avg', aggregate: 'avg', field: 'amount', filter: { amount: { $lt: 0.25 } } },
    { name: 'rest', derived: { op: 'difference', of: ['sum_amount', 'min_amount'] } },
    { name: 'both', derived: { op: 'sum', of: ['rest', 'sum_amount'] } },
    { name: 'times', derived: { op: 'product', of: ['sum_amount', 'min_amount'] } },
  ],
};

const CELLS = [
  { id: 'sqlite', url: 'always', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { id: 'postgres', url: process.env.OS_TEST_POSTGRES_URL, config: { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } },
  { id: 'mysql', url: process.env.OS_TEST_MYSQL_URL, config: { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } },
] as const;

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };
type Answer = Record<string, any>;

for (const cell of CELLS) {
  describe.skipIf(!cell.url)(`[#47904] a sum holds the digits of its amounts (${cell.id})`, () => {
    let driver: any;
    let engine: any;
    const faces: Record<'native' | 'objectql', AnalyticsService> = {} as never;
    const orderId: Record<string, string> = {};
    const dropTables = async () => {
      if (cell.id !== 'sqlite') for (const table of [LINE, UNIT, ORDER, RANDOM]) await driver?.execute(`drop table if exists ${table}`).catch(() => {});
    };

    beforeAll(async () => {
      driver = new SqlDriver(cell.config as any);
      await dropTables();
      engine = new ObjectQL({ logger: quiet } as any);
      engine.registerDriver(driver, true);
      await engine.init();
      for (const object of OBJECTS) engine.registry.registerObject(object);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      for (const region of ['north', 'south']) await engine.insert(UNIT, { id: region, region });
      for (const key of KEYS) orderId[key] = (await engine.insert(ORDER, { name: key })).id;
      for (const key of KEYS) {
        await engine.insert(LINE, ORDERS[key]!.amounts.map((amount, i) => ({
          order: orderId[key], kind: key, unit: i % 2 ? 'north' : 'south', day: `2026-0${1 + (i % 3)}-15`, amount, qty: amount,
        })));
      }
      for (const [face, caps] of [['native', undefined], ['objectql', () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false })]] as const) {
        const registered: Record<string, unknown> = {};
        await new AnalyticsServicePlugin({ ...(caps ? { queryCapabilities: caps } : {}) } as any).init({
          getService: (name: string) => (name === 'data' ? engine : registered[name]),
          registerService: (name: string, svc: unknown) => { registered[name] = svc; },
          replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
          hook: () => {},
          logger: quiet,
        } as never);
        faces[face] = registered.analytics as AnalyticsService;
      }
    }, 120_000);

    afterAll(async () => {
      await dropTables();
      try { await engine?.destroy(); } catch { /* noop */ }
    });

    const ask = async (face: 'native' | 'objectql', selection: object): Promise<Answer> =>
      faces[face].queryDataset(DATASET as any, selection as any) as Promise<Answer>;
    const byKind = (rows: Answer[], column: string) => Object.fromEntries(rows.map((r) => [r.kind, r[column]]));
    const want = (of: (o: (typeof ORDERS)[string]) => unknown) => Object.fromEntries(KEYS.map((k) => [k, of(ORDERS[k]!)]));
    const measured = (key: string) => ORDERS[key]!.amounts.filter((a): a is number => a !== null);

    describe.each(['native', 'objectql'] as const)('%s strategy', (face) => {
      it('sum, avg, min and max by group', async () => {
        const { rows } = await ask(face, { dimensions: ['kind'], measures: ['cnt', 'sum_amount', 'sum_qty', 'avg_amount', 'min_amount', 'max_amount'] });
        for (const column of ['sum_amount', 'sum_qty']) expect(byKind(rows, column), column).toEqual(want((o) => o.sum));
        const means = byKind(rows, 'avg_amount');
        for (const key of KEYS) {
          if (ORDERS[key]!.avg === null) expect(means[key], key).toBeNull();
          else if (key === 'large') expect(means[key]).toBeCloseTo(ORDERS[key]!.avg!, 4);
          else expect(means[key], `avg ${key}`).toBe(ORDERS[key]!.avg);
        }
        expect(byKind(rows, 'min_amount')).toEqual(Object.fromEntries(KEYS.map((k) => [k, measured(k).length ? Math.min(...measured(k)) : null])));
        expect(byKind(rows, 'max_amount')).toEqual(Object.fromEntries(KEYS.map((k) => [k, measured(k).length ? Math.max(...measured(k)) : null])));
      });

      it('a filter on the measure', async () => {
        const { rows } = await ask(face, { dimensions: ['kind'], measures: ['cnt', 'sum_amount', 'small', 'small_avg'] });
        const row = (kind: string) => rows.find((r: Answer) => r.kind === kind);
        expect(row('two')).toMatchObject({ small: 0.3, small_avg: 0.15 });
        expect(row('three')).toMatchObject({ small: 0.3 });
        expect(row('card')).toMatchObject({ small: 0.08, small_avg: 0.04 });
        expect(row('parts')).toMatchObject({ small: 0 });
      });

      it('totals, a comparison, and a group read through a relation', async () => {
        const filter = { kind: { $in: ['card', 'parts'] } };
        const { rows, totals } = await ask(face, { dimensions: ['kind'], measures: ['sum_amount'], runtimeFilter: filter, totals: { groupings: [[]] } });
        expect(byKind(rows, 'sum_amount')).toEqual({ card: 20.07, parts: 230.36 });
        expect(totals[0].rows[0].sum_amount).toBe(250.43);
        const related = await ask(face, { dimensions: ['region'], measures: ['sum_amount'], runtimeFilter: { kind: 'card' } });
        expect(Object.fromEntries(related.rows.map((r: Answer) => [r.region, r.sum_amount]))).toEqual({ south: 20.06, north: 0.01 });
        const compared = await ask(face, {
          measures: ['sum_amount'], runtimeFilter: { kind: { $in: ['two', 'three'] } },
          timeDimensions: [{ dimension: 'day', dateRange: ['2026-02-01', '2026-02-28'] }], compareTo: { kind: 'previousPeriod' },
        });
        expect(compared.rows[0].sum_amount).toBe(0.4);
      });

      it('[#48120] measures derived from the amounts, per group and in the totals', async () => {
        const { rows, totals } = await ask(face, {
          dimensions: ['kind'], measures: ['rest', 'both', 'times'], runtimeFilter: { kind: { $in: ['two', 'card', 'parts'] } }, totals: { groupings: [[]] },
        });
        expect(byKind(rows, 'rest')).toEqual({ two: 0.2, card: 20.06, parts: 130.06 });
        expect(byKind(rows, 'both')).toEqual({ two: 0.5, card: 40.13, parts: 360.42 });
        expect(byKind(rows, 'times')).toEqual({ two: 0.03, card: 0.2007, parts: 23105.108 });
        expect(totals[0].rows[0]).toMatchObject({ rest: 250.72, both: 501.45, times: 2.5073 });
      });
    });

    it('a condition on the sum', async () => {
      const query = { groupBy: ['kind'], aggregations: [{ function: 'sum', field: 'amount', alias: 's' }, { function: 'avg', field: 'amount', alias: 'a' }] };
      const kept = await engine.aggregate(LINE, { ...query, having: { s: { $eq: 0.3 } } });
      expect(kept.map((r: Answer) => r.kind)).toEqual(['two']);
    });

    it('the rows path answers the same doubles as the database', async () => {
      const records = await engine.find(LINE, { limit: 1000 });
      const query = { groupBy: ['kind'], aggregations: [{ function: 'sum', field: 'amount', alias: 's' }, { function: 'avg', field: 'amount', alias: 'a' }] };
      const pick = (rows: Answer[]) => Object.fromEntries(rows.map((r) => [r.kind, [r.s, r.a]]));
      expect(pick(applyInMemoryAggregation(records, query as any) as Answer[])).toEqual(pick(await engine.aggregate(LINE, query)));
    });

    it('random groups answer the exact sum on both paths', async () => {
      // Whole numbers of the last place, added as integers: the expectation uses no fraction.
      let seed = 47904;
      const next = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
      const expected: Record<string, [number, number]> = {};
      const records: Answer[] = [];
      for (let g = 0; g < 120; g++) {
        const places = [2, 2, 2, 3, 4, 6, 9][next(7)];
        const scale = Number(`1e${places}`);
        const size = 1 + next(40);
        let total = 0;
        for (let i = 0; i < size; i++) {
          const unit = (next(5) === 0 ? -1 : 1) * next(next(2) ? 2_000_000_000 : 20_000);
          total += unit;
          records.push({ id: `r${g}-${i}`, kind: `g${g}`, amount: unit / scale });
        }
        expected[`g${g}`] = [total / scale || 0, total / (scale * size) || 0];
      }
      await engine.insert(RANDOM, records);
      const query = { groupBy: ['kind'], aggregations: [{ function: 'sum', field: 'amount', alias: 's' }, { function: 'avg', field: 'amount', alias: 'a' }] };
      const pick = (rows: Answer[]) => Object.fromEntries(rows.map((r) => [r.kind, [r.s || 0, r.a || 0]]));
      expect(pick(await engine.aggregate(RANDOM, query))).toEqual(expected);
      expect(pick(applyInMemoryAggregation(records, query as any) as Answer[])).toEqual(expected);
    });

    it('a parent stores the same total', async () => {
      const orders: Answer[] = await engine.find(ORDER, {});
      expect(Object.fromEntries(orders.map((o) => [o.name, o.total]))).toEqual(want((o) => o.sum));
      expect(orders.find((o) => o.name === 'three')!.mean).toBe(0.2);
      const [raw] = await driver.knex(ORDER).where({ name: 'two' }).select('total');
      expect(String(raw.total)).toMatch(/^0\.30*$/);
    });
  });
}
