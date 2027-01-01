// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46472] A balance measure grouped by its own date: the balance in each bucket.
 *
 * The rule every case comes back to: the balance of a bucket is the one the same
 * selection answers for a period that ends (or starts) with that bucket.
 *
 * The SQLite cell always runs. The live cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set; each owns its table, dropped before and after.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { DatasetSchema } from '@objectstack/spec/ui';
import { AnalyticsService } from '../analytics-service.js';
import { fillBalances, MAX_BALANCE_GRID_ROWS } from '../balance-buckets.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null },
];

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;
const ENTRY = 'os46472_entry';
const ZONE = 'Asia/Shanghai';

/** item, day, moment, quantity, kind. The moments sit at the edges of a Shanghai day. */
const ENTRIES: Array<[string, string | null, string | null, number, string]> = [
  ['bolt', '2026-01-10', '2026-01-10T02:00:00.000Z', 100, 'buy'],
  ['bolt', '2026-02-28', '2026-02-28T15:30:00.000Z', 10, 'buy'],
  ['bolt', '2026-03-01', '2026-02-28T16:30:00.000Z', 20, 'buy'],
  ['bolt', '2026-03-31', '2026-03-31T15:30:00.000Z', -5, 'use'],
  // Nothing in April.
  ['bolt', '2026-05-01', '2026-04-30T16:30:00.000Z', -7, 'use'],
  // Only before March, so it never moves in the period.
  ['nut', '2026-01-05', '2026-01-05T02:00:00.000Z', 40, 'buy'],
  // Its first record is in the period.
  ['pin', '2026-04-15', '2026-04-15T02:00:00.000Z', 3, 'buy'],
  // Never dated.
  ['bolt', null, null, 1000, 'buy'],
];

/** The cost of each entry, in the same order: decimals that are no exact doubles, back to zero in May. */
const COSTS = [0.1, 0.2, 1234567.89, -1234567.89, -0.3, 0, 0, 5];

const dataset = (date: 'day' | 'moment') => DatasetSchema.parse({
  name: 'stock_months',
  label: 'Stock',
  object: ENTRY,
  dimensions: [
    { name: 'item', field: 'item', type: 'string' },
    { name: 'kind', field: 'kind', type: 'string' },
    { name: 'posted', field: date, type: 'date' },
    { name: 'posted_again', field: date, type: 'date' },
    { name: 'other', field: date === 'day' ? 'moment' : 'day', type: 'date' },
  ],
  measures: [
    { name: 'moved', aggregate: 'sum', field: 'qty' },
    { name: 'opening', aggregate: 'sum', field: 'qty', balance: { at: 'start', dimension: 'posted' } },
    { name: 'closing', aggregate: 'sum', field: 'qty', balance: { at: 'end', dimension: 'posted' } },
    { name: 'closing_other', aggregate: 'sum', field: 'qty', balance: { at: 'end', dimension: 'other' } },
    { name: 'owed', aggregate: 'sum', field: 'qty', reverseSign: true, balance: { at: 'end', dimension: 'posted' } },
    { name: 'cost', aggregate: 'sum', field: 'cost', balance: { at: 'end', dimension: 'posted' } },
    { name: 'uses', aggregate: 'count', filter: { kind: 'use' }, balance: { at: 'end', dimension: 'posted' } },
    { name: 'growth', derived: { op: 'difference', of: ['closing', 'opening'] } },
  ],
});

const between = (from: string, to: string) => ({ timeDimensions: [{ dimension: 'posted', dateRange: [from, to] }] });
const monthly = { dimensions: ['posted'], dateGranularity: 'month' };
const monthlyByItem = { dimensions: ['posted', 'item'], dateGranularity: 'month' };
const spring = between('2026-03-01', '2026-05-31');
const cells = (rows: Record<string, unknown>[], names: string[]) =>
  rows.map((r) => names.map((n) => (r[n] == null || typeof r[n] === 'string' && Number.isNaN(Number(r[n])) ? r[n] ?? null : Number(r[n]))));
const sorted = (rows: unknown[][]) => [...rows].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

type Ask = (selection: Record<string, unknown>, date?: 'day' | 'moment') => Promise<any>;

/** The numbers, the same wherever the rows come from. */
function sameNumbersEverywhere(ask: Ask) {
  describe.each(['day', 'moment'] as const)('over the %s column', (date) => {
    it('a balance in each month, one without records included', async () => {
      const { rows } = await ask({ measures: ['opening', 'moved', 'closing', 'uses', 'owed', 'growth'], ...monthly, ...spring }, date);
      expect(cells(rows, ['posted', 'opening', 'moved', 'closing', 'uses', 'owed', 'growth'])).toEqual([
        ['2026-03', 150, 15, 165, 1, -165, 15],
        ['2026-04', 165, 3, 168, 1, -168, 3],
        ['2026-05', 168, -7, 161, 2, -161, -7],
      ]);
    });

    it('an item that does not move keeps its balance, one that starts later opens at 0', async () => {
      const { rows } = await ask({ measures: ['opening', 'closing'], ...monthlyByItem, ...spring }, date);
      expect(sorted(cells(rows, ['item', 'posted', 'opening', 'closing']))).toEqual([
        ['bolt', '2026-03', 110, 125], ['bolt', '2026-04', 125, 125], ['bolt', '2026-05', 125, 118],
        ['nut', '2026-03', 40, 40], ['nut', '2026-04', 40, 40], ['nut', '2026-05', 40, 40],
        ['pin', '2026-03', 0, 0], ['pin', '2026-04', 0, 3], ['pin', '2026-05', 3, 3],
      ]);
    });

    it('no period: from the first month to the last, and no balance on the undated line', async () => {
      const { rows } = await ask({ measures: ['opening', 'moved', 'closing'], ...monthly }, date);
      expect(sorted(cells(rows, ['posted', 'opening', 'moved', 'closing']))).toEqual(sorted([
        ['2026-01', 0, 140, 140], ['2026-02', 140, 10, 150], ['2026-03', 150, 15, 165],
        ['2026-04', 165, 3, 168], ['2026-05', 168, -7, 161], [null, null, 1000, null],
      ]));
    });
  });

  it('the period cuts the first and the last bucket', async () => {
    const { rows } = await ask({ measures: ['opening', 'moved', 'closing'], ...monthly, ...between('2026-02-15', '2026-03-15') });
    expect(cells(rows, ['posted', 'opening', 'moved', 'closing'])).toEqual([['2026-02', 140, 10, 150], ['2026-03', 150, 20, 170]]);
  });

  // Every sum of the platform is a double, a decimal column's too, so the last
  // places are not promised. Far above them the numbers are the same.
  it('decimals: the balance of a month is the one of a period that ends with it', async () => {
    const { rows, totals } = await ask({ measures: ['cost'], ...monthly, ...spring, totals: { groupings: [[]] } });
    for (const [i, end] of ['2026-03-31', '2026-04-30', '2026-05-31'].entries()) {
      const alone = await ask({ measures: ['cost'], ...between('2026-03-01', end) });
      expect(Number(rows[i].cost)).toBeCloseTo(Number(alone.rows[0].cost), 8);
      expect(Number(rows[i].cost)).toBeCloseTo([0.3, 0.3, 0][i], 8);
    }
    expect(Number(totals[0].rows[0].cost)).toBeCloseTo(Number(rows[2].cost), 8);
  });

  it('a period with no record in it still has every balance', async () => {
    const { rows } = await ask({ measures: ['closing'], ...monthly, ...between('2026-06-01', '2026-08-31') });
    expect(cells(rows, ['posted', 'closing'])).toEqual([['2026-06', 161], ['2026-07', 161], ['2026-08', 161]]);
  });

  it('a dashboard filter is the period as well, open on either side', async () => {
    const from = await ask({ measures: ['closing'], ...monthly, runtimeFilter: { posted: { $gte: '2026-04-01' } } });
    expect(cells(from.rows, ['posted', 'closing'])).toEqual([['2026-04', 168], ['2026-05', 161]]);
    const to = await ask({ measures: ['closing'], ...monthly, runtimeFilter: { posted: { $lte: '2026-02-28' } } });
    expect(cells(to.rows, ['posted', 'closing'])).toEqual([['2026-01', 140], ['2026-02', 150]]);
  });

  it('the bucket size on the period itself is the same grid', async () => {
    const { rows } = await ask({ measures: ['closing'], timeDimensions: [{ ...spring.timeDimensions[0], granularity: 'month' }] });
    expect(cells(rows, ['posted', 'closing'])).toEqual([['2026-03', 165], ['2026-04', 168], ['2026-05', 161]]);
  });

  it('sort and row limit apply to the filled grid', async () => {
    const { rows } = await ask({
      measures: ['closing'], ...monthlyByItem, ...spring, order: { closing: 'asc', posted: 'asc' }, limit: 3, offset: 1,
    });
    expect(cells(rows, ['item', 'posted', 'closing'])).toEqual([['pin', '2026-04', 3], ['pin', '2026-05', 3], ['nut', '2026-03', 40]]);
  });

  it('a total takes the end of the period, a total by month the end of the month', async () => {
    const { totals } = await ask({
      measures: ['opening', 'moved', 'closing'], ...monthlyByItem, ...spring, totals: { groupings: [[], ['item'], ['posted']] },
    });
    expect(cells(totals[0].rows, ['opening', 'moved', 'closing'])).toEqual([[150, 11, 161]]);
    expect(sorted(cells(totals[1].rows, ['item', 'opening', 'closing']))).toEqual([['bolt', 110, 118], ['nut', 40, 40], ['pin', 0, 3]]);
    expect(sorted(cells(totals[2].rows, ['posted', 'opening', 'closing']))).toEqual([['2026-03', 150, 165], ['2026-04', 165, 168], ['2026-05', 168, 161]]);
  });

  it('the comparison is the balance in the bucket before', async () => {
    const { rows } = await ask({
      measures: ['moved', 'closing'], ...monthlyByItem, ...between('2026-02-01', '2026-02-28'),
      compareTo: { kind: 'previousYear', dimension: 'posted' },
    });
    expect(sorted(cells(rows, ['item', 'closing', 'closing__compare']))).toEqual([['bolt', 110, 0], ['nut', 40, 0]]);
    const months = await ask({
      measures: ['moved', 'closing'], ...monthly, ...between('2026-04-01', '2026-05-31'), compareTo: { kind: 'previousPeriod', dimension: 'posted' },
    });
    // 61 days before: 30 January to 31 March, aligned month by month.
    expect(cells(months.rows, ['posted', 'closing'])).toEqual([['2026-04', 168], ['2026-05', 161]]);
    expect(months.rows.map((r: any) => Number(r.closing__compare))).toEqual([150, 165]);
  });

  it('a period written as a UTC month is compared with the one before it', async () => {
    const april = {
      measures: ['closing'], ...monthly, ...between('2026-04-01T00:00:00.000Z', '2026-04-30T23:59:59.999Z'),
      compareTo: { kind: 'previousPeriod', dimension: 'posted' }, totals: { groupings: [[]] },
    };
    const days = await ask(april, 'day');
    expect(cells(days.rows, ['posted', 'closing', 'closing__compare'])).toEqual([['2026-04', 168, 165]]);
    // In Shanghai it ends at 8:00 on 1 May, and the one before it at 8:00 on 1 April.
    const moments = await ask(april, 'moment');
    expect(cells(moments.rows, ['posted', 'closing', 'closing__compare'])).toEqual([['2026-04', 168, 165], ['2026-05', 161, 165]]);
    for (const [{ totals }, closing] of [[days, 168], [moments, 161]]) {
      expect(cells(totals[0].rows, ['closing', 'closing__compare'])).toEqual([[closing, 165]]);
    }
  });

  it.each(['Asia/Shanghai', 'America/New_York'])('a period written as instants has the lines of its days, in %s', async (timezone) => {
    const [from, to] = ['2026-04-01T00:00:00.000Z', '2026-04-30T23:59:59.999Z'];
    for (const period of [between(from, to), { runtimeFilter: { posted: { $gte: from, $lte: to } } }]) {
      const { rows } = await ask({ measures: ['opening', 'moved', 'closing'], ...monthly, ...period, timezone }, 'day');
      expect(cells(rows, ['posted', 'opening', 'moved', 'closing'])).toEqual([['2026-04', 165, 3, 168]]);
    }
  });

  it('compared under the name it is grouped by, a second name of the date answers', async () => {
    const { rows } = await ask({
      measures: ['closing'], dimensions: ['posted_again'], dateGranularity: 'month',
      timeDimensions: [{ dimension: 'posted_again', dateRange: ['2026-04-01', '2026-04-30'] }],
      compareTo: { kind: 'previousPeriod', dimension: 'posted_again' },
    });
    expect(cells(rows, ['posted_again', 'closing', 'closing__compare'])).toEqual([['2026-04', 168, 165]]);
  });

  it('compared on another date, both columns are filled over the same buckets', async () => {
    const { rows } = await ask({
      measures: ['closing'], ...monthly,
      timeDimensions: [...spring.timeDimensions, { dimension: 'other', dateRange: ['2026-04-01', '2026-05-31'] }],
      compareTo: { kind: 'previousPeriod', dimension: 'other' },
    });
    // April and May by the other date: +3, -7. The two months before it: 10 (February) + 20 - 5.
    expect(cells(rows, ['posted', 'closing', 'closing__compare'])).toEqual([['2026-03', 0, 25], ['2026-04', 3, 25], ['2026-05', -4, 25]]);
  });

  it('a balance on another date than the grouped one is unchanged: the movement of the group', async () => {
    const { rows } = await ask({ measures: ['closing_other'], ...monthly, runtimeFilter: { other: { $lte: '2026-03-31' } } });
    expect(sorted(cells(rows, ['posted', 'closing_other']))).toEqual([['2026-01', 140], ['2026-02', 10], ['2026-03', 15]]);
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ['the date with no bucket size', { dimensions: ['posted'], ...spring }, /dateGranularity/],
    ['the date in two columns', { dimensions: ['posted', 'posted_again'], dateGranularity: 'month', ...spring }, /"posted" and "posted_again"/],
    ['balances on two grouped dates', { measures: ['closing', 'closing_other'], dimensions: ['posted', 'other'], dateGranularity: 'month' }, /two dates/],
    ['a period that is not one', { ...monthly, runtimeFilter: { posted: { $ne: '2026-03-01' } } }, /closing/],
    ['a comparison over another name of the grouped date', {
      dimensions: ['posted_again'], dateGranularity: 'month', ...between('2026-04-01', '2026-04-30'), compareTo: { kind: 'previousPeriod', dimension: 'posted' },
    }, /cannot be compared over "posted" while the selection is split by "posted_again"/],
    ['a grid too large', { ...monthlyByItem, dateGranularity: 'day', ...between('1500-01-01', '2026-12-31') }, /larger bucket size/],
  ])('refuses %s', async (_name, selection, message) => {
    await expect(ask({ measures: ['closing'], ...selection })).rejects.toMatchObject({
      code: 'DATASET_INVALID', status: 400, message: expect.stringMatching(message),
    });
  });
}

for (const { label, config } of CELLS) {
  describe.skipIf(!config)(`a balance per bucket (${label})`, () => {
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

    beforeAll(async () => {
      driver = new SqlDriver(config as never);
      engine = new ObjectQL({ logger: quiet } as any);
      engine.registerDriver(driver as never, true);
      await engine.init();
      await driver.execute(`drop table if exists ${ENTRY}`);
      const field = (name: string, type: string) => ({ [name]: { name, type } });
      engine.registry.registerObject({
        name: ENTRY,
        label: 'Entry',
        fields: { ...field('item', 'text'), ...field('day', 'date'), ...field('moment', 'datetime'), ...field('qty', 'number'), ...field('kind', 'text'), cost: { name: 'cost', type: 'currency', precision: 18, scale: 2 } as any },
      } as never);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      await engine.insert(ENTRY, ENTRIES.map(([item, day, moment, qty, kind], i) => ({ id: `e${i}`, item, day, moment, qty, kind, cost: COSTS[i] })));
      services.native = await service({});
      services.scoped = await service({ getReadScope: () => ({ kind: 'buy' }) });
      services.engine = await service({ queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) });
    });

    afterAll(async () => {
      if (!driver) return;
      await driver.execute(`drop table if exists ${ENTRY}`);
      await engine.destroy();
    });

    describe.each(['native', 'engine'])('%s path', (path) => {
      const ask: Ask = (selection, date = 'day') =>
        services[path].queryDataset(dataset(date) as any, { timezone: ZONE, ...selection } as any);

      sameNumbersEverywhere(ask);

      it.each(['day', 'week', 'month', 'quarter', 'year'])('each %s has the balance of a period that ends with it', async (granularity) => {
        const { rows, balanceDrillRanges } = await ask({
          measures: ['opening', 'closing'], dimensions: ['posted'], dateGranularity: granularity, ...between('2026-02-20', '2026-03-10'),
        }, 'moment');
        expect(rows.length).toBe({ day: 19, week: 4, month: 2, quarter: 1, year: 1 }[granularity]);
        for (const [i, row] of rows.entries()) {
          for (const column of ['opening', 'closing']) {
            const { lt } = balanceDrillRanges[i][column].posted;
            const listed = ENTRIES.filter(([, , moment]) => moment !== null && moment < lt).reduce((sum, [, , , qty]) => sum + qty, 0);
            expect([row.posted, column, Number(row[column])]).toEqual([row.posted, column, listed]);
          }
        }
      });

      it('answers the range behind each balance, its comparison and its totals', async () => {
        const until = (lt: string) => ({ posted: { field: 'day', lt } });
        const { rows, balanceDrillRanges, balanceDrillTotals, drillScopes } = await ask({
          measures: ['opening', 'closing'], ...monthly, ...between('2026-04-01', '2026-05-15'),
          compareTo: { kind: 'previousYear', dimension: 'posted' }, totals: { groupings: [[], ['posted']] },
        });
        expect(rows.map((r: any) => r.posted)).toEqual(['2026-04', '2026-05']);
        const april = {
          opening: until('2026-04-01'), closing: until('2026-05-01'),
          opening__compare: until('2025-04-01'), closing__compare: until('2025-05-01'),
        };
        const may = {
          opening: until('2026-05-01'), closing: until('2026-05-16'),
          opening__compare: until('2025-05-01'), closing__compare: until('2025-05-16'),
        };
        const whole = { ...april, closing: may.closing, closing__compare: may.closing__compare };
        expect(balanceDrillRanges).toEqual([april, may]);
        expect(balanceDrillTotals).toEqual([[whole], [april, may]]);
        expect(Object.keys(drillScopes)).toEqual(expect.arrayContaining(['opening', 'closing']));
      });

      it('one record in a mistyped year does not take the other buckets away (#47076)', async () => {
        await engine.insert(ENTRY, [{ id: 'typo', item: 'bolt', day: '3026-03-04', moment: '3026-03-04T10:00:00.000Z', qty: 1, kind: 'buy' }]);
        try {
          const { rows } = await ask({ measures: ['closing'], dimensions: ['posted'], dateGranularity: 'year' });
          const closing = new Map(rows.map((r: any) => [String(r.posted), Number(r.closing)]));
          expect([closing.get('2026'), closing.get('3026')]).toEqual([161, 162]);
        } finally {
          await engine.delete(ENTRY, { where: { id: 'typo' } });
        }
      });

      it('the undated line has no range', async () => {
        const { rows, balanceDrillRanges } = await ask({ measures: ['closing'], ...monthly });
        const undated = rows.findIndex((r: any) => r.posted == null);
        expect(balanceDrillRanges[undated]).toEqual({});
        expect(balanceDrillRanges).toHaveLength(rows.length);
      });

      it("the caller's own read rule holds for the opening and the movement", async () => {
        const { rows } = await services.scoped.queryDataset(dataset('day') as any, { measures: ['closing'], ...monthly, ...spring } as any);
        expect(cells(rows, ['posted', 'closing'])).toEqual([['2026-03', 170], ['2026-04', 173], ['2026-05', 173]]);
      });
    });
  });
}

describe('a balance per bucket in a draft preview', () => {
  const rows = ENTRIES.map(([item, day, moment, qty, kind], i) => ({ id: `e${i}`, item, day, moment, qty, kind, cost: COSTS[i] }));
  const preview = new AnalyticsService({
    draftRowsResolver: async () => rows,
    sourceFieldMeta: (_object, field) => ({ day: { type: 'date' }, moment: { type: 'datetime' }, qty: { type: 'number' }, cost: { type: 'currency' } })[field] ?? { type: 'text' },
  });
  sameNumbersEverywhere((selection, date = 'day') => preview.queryDataset(
    dataset(date) as any, { timezone: ZONE, ...selection } as any, {} as any, { previewDrafts: true },
  ));
});

describe('fillBalances', () => {
  const calendar = {
    ordinalOfDay: (day: string) => Number(day.slice(0, 4)),
    keyAtOrdinal: (ordinal: number) => String(ordinal),
    rowKeyOf: (row: Record<string, unknown>, dims: string[]) => JSON.stringify(dims.map((d) => row[d] ?? null)),
  };
  const buckets = (openings: Record<string, unknown>[], last: string) => ({
    axis: { dimension: 'y', granularity: 'year' as const },
    period: { first: '2001-01-01', last },
    columns: [{ name: 'b', at: 'end' as const, measure: 'b', openings }],
  });

  it('adds small numbers to a large one without losing them', () => {
    const rows: Record<string, unknown>[] = [{ y: '2001', b: 1 }, { y: '2002', b: 1 }, { y: '2003', b: -1e16 }];
    fillBalances(rows, buckets([{ b: 1e16 }], '2003-12-31'), ['y'], calendar, 'd');
    expect(rows[2].b).toBe(2);
  });

  it('holds as many lines as the ceiling says and refuses one group more, before it adds a line', () => {
    const groups = (n: number) => Array.from({ length: n }, (_, i) => ({ g: i, b: 1 }));
    const full: Record<string, unknown>[] = [];
    fillBalances(full, buckets(groups(MAX_BALANCE_GRID_ROWS / 10), '2010-12-31'), ['y', 'g'], calendar, 'd');
    expect(full).toHaveLength(MAX_BALANCE_GRID_ROWS);
    const over: Record<string, unknown>[] = [];
    expect(() => fillBalances(over, buckets(groups(MAX_BALANCE_GRID_ROWS / 10 + 1), '2010-12-31'), ['y', 'g'], calendar, 'd'))
      .toThrow(expect.objectContaining({ code: 'DATASET_INVALID', status: 400 }));
    expect(over).toHaveLength(0);
  });
});
