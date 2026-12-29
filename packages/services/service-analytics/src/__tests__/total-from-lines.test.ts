// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47027] A total that is a plain sum of the lines is not read a second time.
 *
 * The reference for every total is the same selection asked for with that
 * grouping as its lines, which always reads the table. The statements say which
 * totals were read: only the native strategy on PostgreSQL adds one up.
 *
 * The SQLite cell always runs. The live cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set; each owns its tables, dropped before and after.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { AnalyticsQuery, AnalyticsResult } from '@objectstack/spec/contracts';
import { DatasetSchema } from '@objectstack/spec/ui';
import { AnalyticsServicePlugin } from '../plugin.js';
import type { AnalyticsService } from '../analytics-service.js';
import { KeptLines, answerLinesRequest } from '../total-from-lines.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null },
];

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;
const ITEM = 'os47027_item';
const ENTRY = 'os47027_entry';

/** item, day, kind, place, rank, quantity, amount. One entry has no item, one place is empty text and one is none. */
const ENTRIES: Array<[string | null, string, string, string | null, number, number, number]> = [
  ['bolt', '2026-02-10', 'buy', 'north', 1, 50, 100.1],
  ['bolt', '2026-02-20', 'use', 'south', 1, -3, -6.2],
  ['bolt', '2026-03-02', 'buy', 'north', 1, 10, 25.35],
  ['bolt', '2026-03-09', 'use', 'south', 2, -4, -9.7],
  ['nut', '2026-02-01', 'buy', '', 2, 7, 14.05],
  ['nut', '2026-03-05', 'use', null, 1, -2, -4.4],
  ['gear', '2026-03-05', 'buy', 'north', 2, 5, 10.1],
  ['gear', '2026-03-06', 'buy', 'north', 2, -5, -10.1],
  [null, '2026-03-07', 'buy', null, 1, 1, 3.3],
];

const kind = (is: string) => ({ kind: { $in: [is] } });
const DATASET = DatasetSchema.parse({
  name: 'stock_47027',
  label: 'Stock',
  object: ENTRY,
  include: ['item'],
  dimensions: [
    { name: 'item', field: 'item', type: 'lookup' },
    { name: 'code', field: 'item.code', type: 'string' },
    { name: 'place', field: 'place', type: 'string' },
    { name: 'rank', field: 'rank', type: 'number' },
    { name: 'posted', field: 'day', type: 'date' },
  ],
  measures: [
    { name: 'quantity', aggregate: 'sum', field: 'qty' },
    { name: 'value', aggregate: 'sum', field: 'amount' },
    { name: 'entries', aggregate: 'count' },
    { name: 'placed', aggregate: 'count', field: 'place' },
    { name: 'value_in', aggregate: 'sum', field: 'amount', filter: kind('buy') },
    { name: 'value_out', aggregate: 'sum', field: 'amount', filter: kind('use'), reverseSign: true },
    { name: 'before', aggregate: 'sum', field: 'qty', balance: { at: 'start' } },
    { name: 'by_end', aggregate: 'sum', field: 'qty', balance: { at: 'end' } },
    { name: 'nothing', aggregate: 'sum', field: 'qty', filter: kind('lost') },
    { name: 'average', aggregate: 'avg', field: 'amount' },
    { name: 'places', aggregate: 'count_distinct', field: 'place' },
    { name: 'dearest', aggregate: 'max', field: 'amount' },
    { name: 'net', derived: { op: 'difference', of: ['value_in', 'value_out'] } },
    { name: 'share', derived: { op: 'ratio', of: ['value_out', 'value_in'] } },
  ],
});

const PLAIN = ['quantity', 'value', 'entries', 'placed', 'value_in', 'value_out', 'before', 'by_end', 'nothing', 'net', 'share'];
const march = { timeDimensions: [{ dimension: 'posted', dateRange: ['2026-03-01', '2026-03-31'] }] };
const compareTo = { kind: 'previousPeriod', dimension: 'posted' };

for (const { label, config } of CELLS) {
  describe.skipIf(!config)(`a total from the lines (${label})`, () => {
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
      for (const table of [ENTRY, ITEM]) await driver.execute(`drop table if exists ${table}`);
    };

    beforeAll(async () => {
      driver = new SqlDriver(config as never);
      engine = new ObjectQL({ logger: quiet } as any);
      engine.registerDriver(driver as never, true);
      await engine.init();
      await dropTables();
      const field = (name: string, type: string, extra: object = {}) => ({ [name]: { name, type, ...extra } });
      engine.registry.registerObject({ name: ITEM, label: 'Item', fields: { ...field('code', 'text') } } as never);
      engine.registry.registerObject({
        name: ENTRY,
        label: 'Entry',
        fields: {
          ...field('item', 'lookup', { reference: ITEM }), ...field('day', 'date'), ...field('kind', 'text'), ...field('place', 'text'),
          ...field('rank', 'number'), ...field('qty', 'number'), ...field('amount', 'number'),
        },
      } as never);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      // Two items have one code, so a subtotal by the code joins their lines.
      for (const [id, code] of [['bolt', 'A'], ['nut', 'B'], ['gear', 'A']]) await engine.insert(ITEM, { id, code });
      await engine.insert(ENTRY, ENTRIES.map(([item, day, kind, place, rank, qty, amount], i) => ({ id: `e${i}`, item, day, kind, place, rank, qty, amount })));
      services.native = await service({});
      services.engine = await service({ queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) });
    });

    afterAll(async () => {
      if (!driver) return;
      await dropTables();
      await engine.destroy();
    });

    describe.each(['native', 'engine'] as const)('%s path', (path) => {
      const adds = path === 'native' && label === 'live postgres';

      const ask = async (selection: Record<string, unknown>) => {
        let statements = 0;
        const note = ({ sql }: { sql: string }) => { if (/(sum|count|avg|max)\(/i.test(sql) && sql.includes(ENTRY)) statements += 1; };
        const { knex } = driver as unknown as { knex: { on(e: 'query', f: typeof note): void; removeListener(e: 'query', f: typeof note): void } };
        knex.on('query', note);
        try {
          const { rows, totals } = await services[path].queryDataset(DATASET as any, { ...march, ...selection } as any);
          return { rows, totals, statements };
        } finally {
          knex.removeListener('query', note);
        }
      };

      /** Rows by their keys, numbers to nine decimals: a sum of fractions has no fixed last digits on PostgreSQL. */
      const tableOf = (rows: Record<string, unknown>[], keys: string[]) => new Map(
        rows.map((row) => [
          JSON.stringify(keys.map((k) => row[k] ?? null)),
          Object.fromEntries(Object.entries(row).filter(([c]) => !keys.includes(c))
            .map(([c, v]) => [c, typeof v === 'number' ? Number(v.toFixed(9)) + 0 : v])),
        ]),
      );

      /** Ask with one total and check it against its own read. Answers how many statements the total took. */
      const totalReads = async (selection: Record<string, unknown> & { measures: string[] }, grouping: string[]) => {
        const lines = await ask(selection);
        const both = await ask({ ...selection, totals: { groupings: [grouping] } });
        const { limit: _limit, order: _order, ...whole } = selection as Record<string, unknown>;
        // A date the total leaves out is a period alone, so its buckets go with it (#46357).
        const timeDimensions = ((selection.timeDimensions ?? march.timeDimensions) as Array<{ dimension: string }>)
          .map((t) => (grouping.includes(t.dimension) ? t : { ...t, granularity: undefined }));
        const alone = await ask({ ...whole, timeDimensions, dimensions: grouping });
        const [total] = both.totals!;
        expect(total.rows).toHaveLength(alone.rows.length);
        expect(tableOf(total.rows, grouping)).toEqual(tableOf(alone.rows, grouping));
        expect(both.rows).toHaveLength(lines.rows.length);
        return both.statements - lines.statements;
      };

      it.each<[string, string[]]>([
        ['the grand total', []],
        ['a subtotal by a lookup', ['item']],
        ['a subtotal by a related column, one code for two items', ['code']],
        ['a subtotal by a text that is empty or missing', ['place']],
      ])('%s of sums, counts, balances and what is worked out from them', async (_, grouping) => {
        const read = await totalReads({ dimensions: ['item', 'code', 'place'], measures: PLAIN }, grouping);
        if (adds) expect(read).toBe(0);
        else expect(read).toBeGreaterThan(0);
      });

      it('a comparison with an earlier period', async () => {
        const read = await totalReads({ dimensions: ['item', 'place'], measures: ['value', 'value_in', 'net'], compareTo }, ['item']);
        if (adds) expect(read).toBe(0);
        else expect(read).toBeGreaterThan(0);
      });

      it('lines the executor cuts itself, after it has read them all', async () => {
        const read = await totalReads({ dimensions: ['item'], measures: ['value_in', 'value_out'], limit: 2, order: { value_in: 'desc' } }, []);
        if (adds) expect(read).toBe(0);
        else expect(read).toBeGreaterThan(0);
      });

      it('a total is the sum of the lines shown, at the decimals shown', async () => {
        const measures = ['quantity', 'value', 'entries', 'value_in', 'value_out'];
        const { rows, totals } = await ask({ dimensions: ['item', 'place'], measures, totals: { groupings: [[]] } });
        for (const measure of measures) {
          const cents = rows.reduce((sum, row) => sum + Math.round(Number(row[measure]) * 100), 0);
          expect(Number(totals![0].rows[0][measure]).toFixed(2), measure).toBe((cents / 100).toFixed(2));
        }
      });

      it('the rows left out as zero are still in the total', async () => {
        const measures = ['quantity', 'value'];
        const { rows, totals } = await ask({ dimensions: ['item'], measures, hideZeroRowsBy: ['item'], totals: { groupings: [['item'], []] } });
        expect(rows).toHaveLength(3);
        expect(totals![0].rows).toHaveLength(4);
        expect(Number(totals![1].rows[0].quantity)).toBe(5);
      });

      it('no record at all is a total of zero', async () => {
        const nobody = { runtimeFilter: { place: 'nowhere' } };
        const { rows, totals } = await ask({ dimensions: ['item'], measures: ['quantity', 'entries'], ...nobody, totals: { groupings: [[], ['item']] } });
        expect(rows).toEqual([]);
        expect(totals!.map((t) => t.rows)).toEqual([[{ quantity: 0, entries: 0 }], []]);
      });

      it.each<[string, Record<string, unknown> & { measures: string[] }, string[]]>([
        ['an average', { dimensions: ['item'], measures: ['average'] }, []],
        ['a distinct count', { dimensions: ['item'], measures: ['places'] }, []],
        ['a greatest value', { dimensions: ['item'], measures: ['dearest'] }, []],
        ['a sum beside an average', { dimensions: ['item'], measures: ['quantity', 'average'] }, []],
        ['lines the statement cuts', { dimensions: ['place'], measures: ['quantity'], limit: 2, order: { quantity: 'desc' } }, []],
        // The native strategy serves no bucketed date.
        ['a total of weeks', {
          dimensions: ['item', 'posted'], measures: ['value', 'value_in'], compareTo,
          timeDimensions: [{ dimension: 'posted', dateRange: ['2026-03-01', '2026-03-31'], granularity: 'week' }],
        }, ['item']],
        // [#46472] Its lines are read as an opening and a movement; the opening alone can be added up.
        ['a total of balances per month', {
          dimensions: ['item', 'posted'], measures: ['before', 'by_end'],
          timeDimensions: [{ dimension: 'posted', dateRange: ['2026-02-15', '2026-03-31'], granularity: 'month' }],
        }, ['item']],
        ['a subtotal by a number', { dimensions: ['item', 'rank'], measures: ['quantity'] }, ['rank']],
      ])('%s is read again', async (_, selection, grouping) => {
        expect(await totalReads(selection, grouping)).toBeGreaterThan(0);
      });
    });
  });
}

describe('KeptLines', () => {
  const lines: AnalyticsQuery = { cube: 'c', measures: ['m', 'n'], dimensions: ['a', 'b'], where: { x: 1 } } as AnalyticsQuery;
  const total: AnalyticsQuery = { ...lines, dimensions: [] };
  const kept = async (rows: Record<string, unknown>[], arrived = rows, dialect: 'postgres' | 'mysql' = 'postgres') => {
    const keeper = new KeptLines();
    await keeper.keep(lines, async (query) => {
      answerLinesRequest(query, rows, dialect, (measure) => (measure === 'm' ? 'sum' : 'count'));
      return { rows: arrived, fields: ['a', 'b', 'm', 'n'].map((name) => ({ name, type: 'string' })) } as AnalyticsResult;
    });
    return keeper;
  };
  const row = (m: unknown, a: unknown = 'x') => ({ a, b: 'y', m, n: 1 });

  it('adds up without an error of its own', async () => {
    const answer = (await kept([row(1e15), row(0.3), row(-1e15)])).total(total)!;
    expect(answer.rows).toEqual([{ m: 0.3, n: 3 }]);
    expect(answer.fields.map((f) => f.name)).toEqual(['m', 'n']);
  });

  it('answers the subtotals by their keys, whatever order the lines came in', async () => {
    const byKey = { ...total, dimensions: ['a'] };
    const answers = await Promise.all([[row(1, 'z'), row(2, 'x')], [row(2, 'x'), row(1, 'z')]].map(async (rows) => (await kept(rows)).total(byKey)!.rows));
    expect(answers[0].map((r) => r.a)).toEqual(['x', 'z']);
    expect(answers[1]).toEqual(answers[0]);
  });

  it('adds the lines in one order, whatever order they came in', async () => {
    const values = [0.1, 0.2, -0.3, 1e15, 0.7, -1e15, 3.3];
    const orders = [values, [...values].reverse(), [...values.slice(3), ...values.slice(0, 3)]];
    const answers = await Promise.all(orders.map(async (order) => (await kept(order.map((v) => row(v)))).total(total)!.rows[0].m));
    expect(new Set(answers).size).toBe(1);
  });

  it('keeps its own copy of the lines', async () => {
    const rows = [row(1), row(2)];
    const keeper = await kept(rows);
    rows[0].m = 100;
    expect(keeper.total(total)!.rows).toEqual([{ m: 3, n: 2 }]);
  });

  it.each<[string, () => Promise<AnalyticsResult | undefined>]>([
    ['another database', async () => (await kept([row(1)], [row(1)], 'mysql')).total(total)],
    ['a strategy that vouches for nothing', async () => {
      const keeper = new KeptLines();
      await keeper.keep(lines, async () => ({ rows: [row(1)], fields: [] }));
      return keeper.total(total);
    }],
    ['fewer rows than were read', async () => (await kept([row(1), row(2)], [row(1)])).total(total)],
    ['other conditions', async () => (await kept([row(1)])).total({ ...total, where: { x: 2 } })],
    ['another period', async () => (await kept([row(1)])).total({ ...total, timeDimensions: [{ dimension: 'd', dateRange: 'today' }] })],
    ['another size of a date’s buckets', async () => (await kept([row(1)])).total({ ...total, dimensions: ['a'], timeDimensions: [{ dimension: 'a', granularity: 'year' }] })],
    ['a dimension the lines lack', async () => (await kept([row(1)])).total({ ...total, dimensions: ['z'] })],
    ['a measure the lines lack', async () => (await kept([row(1)])).total({ ...total, measures: ['m', 'z'] })],
    ['a value that is no number', async () => (await kept([row('1')])).total(total)],
    ['a missing value', async () => (await kept([row(null)])).total(total)],
    ['a whole number past 2^53', async () => (await kept([row(2 ** 53)])).total(total)],
    ['a total past 2^53', async () => (await kept([row(2 ** 52), row(2 ** 52)])).total(total)],
    ['a subtotal by an instant', async () => (await kept([row(1, new Date(0))])).total({ ...total, dimensions: ['a'] })],
  ])('leaves %s to a read', async (_, answer) => {
    expect(await answer()).toBeUndefined();
  });
});
