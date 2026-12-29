// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46775] Measures of a dataset with the same filter are read by one query.
 *
 * The reference is the same measure asked for alone, which is one query with
 * its own filter whatever else the dataset declares. Every answer of the joined
 * read must equal it: rows, `compareTo`, totals, `hideZeroRowsBy`, balances and
 * derived measures, with the filter on the record itself and on a related one,
 * on both strategies.
 *
 * The SQLite cell always runs. The live cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set; each owns its tables, dropped before and after.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { DatasetSchema } from '@objectstack/spec/ui';
import { AnalyticsService } from '../analytics-service.js';
import { measureFilterKey } from '../measure-filter-in-where.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null },
];

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;
const DOC = 'os46775_doc';
const ENTRY = 'os46775_entry';

/** item, day, kind, quantity, amount. `gear` nets to 0, `pin` has neither kind, `nut` only comes in before March. */
const ENTRIES: Array<[string, string, string, number, number]> = [
  ['bolt', '2026-02-10', 'buy', 50, 100],
  ['bolt', '2026-03-02', 'buy', 10, 25],
  ['bolt', '2026-03-09', 'use', -4, -9],
  ['bolt', '2026-02-20', 'use', -3, -6],
  ['nut', '2026-02-01', 'buy', 7, 14],
  ['nut', '2026-03-05', 'use', -2, -4],
  ['gear', '2026-03-05', 'buy', 5, 10],
  ['gear', '2026-03-06', 'buy', -5, -10],
  ['pin', '2026-03-07', 'count', 1, 3],
];

/** The filters of the four measures, on the record's own kind or on its document's. */
const FILTERS = {
  own: (kind: string) => ({ kind: { $in: [kind] } }),
  related: (kind: string) => ({ 'doc.kind': { $in: [kind] } }),
};

const datasetOf = (on: keyof typeof FILTERS) => {
  const [IN, OUT] = [FILTERS[on]('buy'), FILTERS[on]('use')];
  return DatasetSchema.parse({
    name: `stock_${on}`,
    label: 'Stock',
    object: ENTRY,
    include: ['doc'],
    dimensions: [
      { name: 'item', field: 'item', type: 'string' },
      { name: 'posted', field: 'day', type: 'date' },
    ],
    measures: [
      { name: 'quantity_in', aggregate: 'sum', field: 'qty', filter: IN },
      { name: 'quantity_out', aggregate: 'sum', field: 'qty', filter: OUT, reverseSign: true },
      { name: 'value_in', aggregate: 'sum', field: 'amount', filter: IN },
      { name: 'value_out', aggregate: 'sum', field: 'amount', filter: OUT, reverseSign: true },
      { name: 'dearest_in', aggregate: 'max', field: 'amount', filter: IN },
      { name: 'moved', aggregate: 'sum', field: 'qty' },
      { name: 'bought_before', aggregate: 'sum', field: 'qty', filter: IN, balance: { at: 'start' } },
      { name: 'paid_before', aggregate: 'sum', field: 'amount', filter: IN, balance: { at: 'start' } },
      { name: 'bought_by_end', aggregate: 'sum', field: 'qty', filter: IN, balance: { at: 'end' } },
      { name: 'used_before', aggregate: 'sum', field: 'qty', filter: OUT, balance: { at: 'start' } },
      { name: 'net', derived: { op: 'difference', of: ['value_in', 'value_out'] } },
    ],
  });
};

/** Two balances alike but for the date they go by. Every purchase is paid on its day, the first one in March. */
const TWO_DATES = DatasetSchema.parse({
  name: 'stock_two_dates',
  label: 'Stock',
  object: ENTRY,
  dimensions: [
    { name: 'item', field: 'item', type: 'string' },
    { name: 'posted', field: 'day', type: 'date' },
    { name: 'paid', field: 'paid_on', type: 'date' },
  ],
  measures: [
    { name: 'by_posted', aggregate: 'sum', field: 'qty', filter: FILTERS.own('buy'), balance: { at: 'end', dimension: 'posted' } },
    { name: 'by_paid', aggregate: 'sum', field: 'qty', filter: FILTERS.own('buy'), balance: { at: 'end', dimension: 'paid' } },
  ],
});

const FOUR = ['quantity_in', 'quantity_out', 'value_in', 'value_out'];
const march = { timeDimensions: [{ dimension: 'posted', dateRange: ['2026-03-01', '2026-03-31'] }] };

/** One measure's numbers by item, its comparison beside it. An item the read has no row for is no entry. */
const numbersOf = (rows: Record<string, unknown>[], measure: string) => Object.fromEntries(
  rows.map((r) => [String(r.item), [measure, `${measure}__compare`].map((c) => (r[c] == null ? null : Number(r[c])))]),
);

for (const { label, config } of CELLS) {
  describe.skipIf(!config)(`measures with one filter (${label})`, () => {
    let driver: SqlDriver;
    let engine: ObjectQL;
    const services: Record<string, AnalyticsService> = {};

    const service = async (options: Record<string, unknown>) => {
      const registered: Record<string, unknown> = {};
      await new AnalyticsServicePlugin(options as any).init({
        getService: (name: string) => (name === 'data' ? engine : registered[name]),
        registerService: (name: string, svc: unknown) => { registered[name] = svc; },
        replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
        hook: () => {},
        logger: quiet,
      } as never);
      return registered.analytics as AnalyticsService;
    };

    const dropTables = async () => {
      for (const table of [ENTRY, DOC]) await driver.execute(`drop table if exists ${table}`);
    };

    beforeAll(async () => {
      driver = new SqlDriver(config as never);
      engine = new ObjectQL({ logger: quiet } as any);
      engine.registerDriver(driver as never, true);
      await engine.init();
      await dropTables();
      const field = (name: string, type: string, extra: object = {}) => ({ [name]: { name, type, ...extra } });
      engine.registry.registerObject({ name: DOC, label: 'Document', fields: { ...field('kind', 'text') } } as never);
      engine.registry.registerObject({
        name: ENTRY,
        label: 'Entry',
        fields: {
          ...field('item', 'text'), ...field('day', 'date'), ...field('paid_on', 'date'), ...field('qty', 'number'), ...field('amount', 'number'),
          ...field('kind', 'text'), ...field('doc', 'lookup', { reference: DOC }),
        },
      } as never);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      for (const kind of ['buy', 'use', 'count']) await engine.insert(DOC, { id: kind, kind });
      await engine.insert(ENTRY, ENTRIES.map(([item, day, kind, qty, amount], i) => ({ id: `e${i}`, item, day, paid_on: i === 0 ? '2026-03-20' : day, qty, amount, kind, doc: kind })));
      services.native = await service({});
      services.engine = await service({ queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) });
    });

    afterAll(async () => {
      if (!driver) return;
      await dropTables();
      await engine.destroy();
    });

    it.each(['native', 'engine'])('%s path: balances by two dates are not one read', async (path) => {
      const dateRange = ['2026-03-01', '2026-03-31'];
      const { rows } = await services[path].queryDataset(TWO_DATES as any, {
        dimensions: ['item'], measures: ['by_posted', 'by_paid'],
        timeDimensions: [{ dimension: 'posted', dateRange }, { dimension: 'paid', dateRange }],
      } as any);
      const bolt = rows.find((r) => r.item === 'bolt')!;
      // Each goes up to the end of March by its own date, and within March by the other.
      expect([Number(bolt.by_posted), Number(bolt.by_paid)]).toEqual([60, 10]);
    });

    describe.each([
      ['native', 'own'], ['native', 'related'], ['engine', 'own'], ['engine', 'related'],
    ] as const)('%s path, filter on the %s record', (path, on) => {
      const ask = (selection: Record<string, unknown>) =>
        services[path].queryDataset(datasetOf(on) as any, { dimensions: ['item'], ...march, ...selection } as any);

      /** How many statements read the entries for `selection`. */
      const statementsOf = async (selection: Record<string, unknown>) => {
        const sent: string[] = [];
        const note = ({ sql }: { sql: string }) => { if (/sum\(/i.test(sql) && sql.includes(ENTRY)) sent.push(sql); };
        const { knex } = driver as unknown as { knex: { on(e: 'query', f: typeof note): void; removeListener(e: 'query', f: typeof note): void } };
        knex.on('query', note);
        try {
          await ask(selection);
        } finally {
          knex.removeListener('query', note);
        }
        return sent.length;
      };

      it('two filters are two statements, however many measures have them', async () => {
        expect(await statementsOf({ measures: FOUR })).toBe(2);
      });

      it('totals and a comparison take two for each of their reads', async () => {
        const compareTo = { kind: 'previousPeriod', dimension: 'posted' };
        // [#47027] On PostgreSQL the native path adds the totals up from the lines.
        const reads = path === 'native' && label === 'live postgres' ? 1 : 2;
        expect(await statementsOf({ measures: FOUR, totals: { groupings: [[]] } })).toBe(2 * reads);
        expect(await statementsOf({ measures: FOUR, totals: { groupings: [[]] }, compareTo })).toBe(4 * reads);
      });

      it('balances share a statement where both the end and the filter are the same', async () => {
        expect(await statementsOf({ measures: ['bought_before', 'paid_before'] })).toBe(1);
        expect(await statementsOf({ measures: ['bought_before', 'paid_before', 'bought_by_end', 'used_before'] })).toBe(3);
      });

      it.each<[string, Record<string, unknown>]>([
        ['the lines', {}],
        ['a comparison', { compareTo: { kind: 'previousPeriod', dimension: 'posted' } }],
      ])('answers what each measure answers alone: %s', async (_, extra) => {
        const measures = [...FOUR, 'dearest_in', 'moved', 'bought_before', 'paid_before', 'bought_by_end', 'used_before', 'net'];
        const together = await ask({ measures, totals: { groupings: [[]] }, ...extra });
        for (const measure of measures) {
          const alone = await ask({ measures: [measure], totals: { groupings: [[]] }, ...extra });
          const [got, expected] = [numbersOf(together.rows, measure), numbersOf(alone.rows, measure)];
          expect(Object.keys(expected).length, measure).toBeGreaterThan(0);
          expect(got, measure).toMatchObject(expected);
          // An item only another measure has a row for holds nothing of this one.
          for (const item of Object.keys(got)) if (!(item in expected)) expect(got[item].every((n) => !n), `${measure} ${item}`).toBe(true);
          expect(numbersOf(together.totals![0].rows, measure), `${measure} in total`).toEqual(numbersOf(alone.totals![0].rows, measure));
        }
      });

      it('the numbers themselves', async () => {
        const { rows, totals } = await ask({ measures: [...FOUR, 'net'], totals: { groupings: [[]] } });
        const of = (row: Record<string, unknown>) => [...FOUR, 'net'].map((m) => Number(row[m]));
        expect(Object.fromEntries(rows.map((r) => [r.item, of(r)]))).toEqual({
          bolt: [10, 4, 25, 9, 16], nut: [0, 2, 0, 4, -4], gear: [0, 0, 0, 0, 0],
        });
        expect(of(totals![0].rows[0])).toEqual([10, 6, 25, 13, 12]);
      });

      it('leaves out a row whose every number is zero', async () => {
        const { rows } = await ask({ measures: FOUR, hideZeroRowsBy: ['item'] });
        expect(rows.map((r) => r.item).sort()).toEqual(['bolt', 'nut']);
      });

      it('describes the columns in the order they were asked for', async () => {
        const { fields } = await ask({ measures: FOUR });
        expect(fields.map((f) => f.name)).toEqual(['item', ...FOUR]);
      });
    });
  });
}

describe('measureFilterKey', () => {
  it('is one for a condition written with its keys in another order', () => {
    expect(measureFilterKey({ a: 1, b: { $in: ['x', 'y'] } })).toBe(measureFilterKey({ b: { $in: ['x', 'y'] }, a: 1 }));
  });

  it('is another for a value of another type, a list in another order or a missing value', () => {
    const day = new Date('2026-03-01T00:00:00.000Z');
    const filters = [
      { a: 7 }, { a: '7' }, { a: true }, { a: 'true' }, { a: null }, { a: undefined }, {}, { a: day }, { a: day.toISOString() },
      { a: { $in: ['x', 'y'] } }, { a: { $in: ['y', 'x'] } }, { a: { $in: ['x,y'] } }, { a: { $in: 'x,y' } }, undefined,
    ];
    expect(new Set(filters.map(measureFilterKey)).size).toBe(filters.length);
  });
});
