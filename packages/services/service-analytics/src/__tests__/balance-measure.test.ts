// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46444] A balance measure reads everything up to one end of the reader's
 * period. For every kind of period, over a `date` and a `datetime` column, on
 * both strategies:
 *
 *   balance at the start + what falls within the period = balance at the end
 *
 * with records that have no date in the data, which are in no period.
 *
 * The SQLite cell always runs. The live cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set; each owns its table, dropped before and after.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { DatasetSchema } from '@objectstack/spec/ui';
import { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null },
];

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;
const ENTRY = 'os46444_entry';
const ZONE = 'Asia/Shanghai';

/**
 * item, day, moment, quantity, kind. The moments sit at the edges of a Shanghai
 * day: 15:30Z is still that day there, 16:30Z is the next one.
 */
const ENTRIES: Array<[string, string | null, string | null, number, string]> = [
  ['bolt', '2026-01-10', '2026-01-10T02:00:00.000Z', 100, 'buy'],
  ['bolt', '2026-02-28', '2026-02-28T15:30:00.000Z', 10, 'buy'],
  ['bolt', '2026-03-01', '2026-02-28T16:30:00.000Z', 20, 'buy'],
  ['bolt', '2026-03-31', '2026-03-31T15:30:00.000Z', -5, 'use'],
  ['bolt', '2026-04-01', '2026-03-31T16:30:00.000Z', -7, 'use'],
  // Only before March: still a line of a March report.
  ['nut', '2026-01-05', '2026-01-05T02:00:00.000Z', 40, 'buy'],
  // Never dated.
  ['bolt', null, null, 1000, 'buy'],
];

const dataset = (date: 'day' | 'moment', extra: Record<string, unknown> = {}) => DatasetSchema.parse({
  name: 'stock_set',
  label: 'Stock',
  object: ENTRY,
  dimensions: [
    { name: 'item', field: 'item', type: 'string' },
    { name: 'posted', field: date, type: 'date' },
  ],
  measures: [
    { name: 'moved', aggregate: 'sum', field: 'qty' },
    { name: 'opening', aggregate: 'sum', field: 'qty', balance: { at: 'start' } },
    { name: 'closing', aggregate: 'sum', field: 'qty', balance: { at: 'end', dimension: 'posted' } },
    { name: 'used_before', aggregate: 'count', filter: { kind: 'use' }, balance: { at: 'start' } },
    { name: 'used_by_end', aggregate: 'count', filter: { kind: 'use' }, balance: { at: 'end' } },
    { name: 'growth', derived: { op: 'difference', of: ['closing', 'opening'] } },
  ],
  ...extra,
});

const march = { timeDimensions: [{ dimension: 'posted', dateRange: ['2026-03-01', '2026-03-31'] }] };
const where = (runtimeFilter: unknown) => ({ runtimeFilter });

/** A period, and the opening, movement and closing of the whole table in it. */
const PERIODS: Array<[string, Record<string, unknown>, [number, number, number]]> = [
  ['two dates', march, [150, 15, 165]],
  ['two dates, from the dashboard filter', where({ posted: { $gte: '2026-03-01', $lte: '2026-03-31' } }), [150, 15, 165]],
  ['$between', where({ posted: { $between: ['2026-03-01', '2026-03-31'] } }), [150, 15, 165]],
  ['a half-open period', where({ posted: { $gte: '2026-03-01', $lt: '2026-04-01' } }), [150, 15, 165]],
  ['an end only', where({ posted: { $lte: '2026-03-31' } }), [0, 165, 165]],
  // Every record WITH a date.
  ['a start only', where({ posted: { $gte: '2026-03-01' } }), [150, 8, 158]],
  // Undated records included.
  ['no period', {}, [0, 1158, 1158]],
  // The report's period and the dashboard's: the narrower one.
  ['a period stated twice', { ...march, ...where({ posted: { $gte: '2026-01-01', $lte: '2026-03-15' } }) }, [150, 20, 170]],
  ['two conditions on one end', where({ $and: [{ posted: { $gte: '2026-02-01' } }, { posted: { $gte: '2026-03-01', $lte: '2026-03-31' } }] }), [150, 15, 165]],
  ['two periods that do not meet', { ...march, ...where({ posted: { $lte: '2026-01-31' } }) }, [140, 0, 140]],
  ['a period beside another filter', { ...march, ...where({ item: 'bolt', kind: { $ne: 'use' } }) }, [110, 20, 130]],
];

for (const { label, config } of CELLS) {
  describe.skipIf(!config)(`balance measures (${label})`, () => {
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
        fields: { ...field('item', 'text'), ...field('day', 'date'), ...field('moment', 'datetime'), ...field('qty', 'number'), ...field('kind', 'text') },
      } as never);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      await engine.insert(ENTRY, ENTRIES.map(([item, day, moment, qty, kind], i) => ({ id: `e${i}`, item, day, moment, qty, kind })));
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
      const ask = (selection: Record<string, unknown>, date: 'day' | 'moment' = 'day', extra = {}) =>
        services[path].queryDataset(dataset(date, extra) as any, { timezone: ZONE, ...selection } as any);
      const numbers = (row: Record<string, unknown>, names: string[]) => names.map((n) => (row[n] == null ? NaN : Number(row[n])));

      describe.each(['day', 'moment'] as const)('over the %s column', (date) => {
        it.each(PERIODS)('start + period = end: %s', async (_name, period, expected) => {
          const { rows } = await ask({ measures: ['opening', 'moved', 'closing'], ...period }, date);
          expect(rows).toHaveLength(1);
          const [opening, moved, closing] = numbers(rows[0], ['opening', 'moved', 'closing']);
          expect([opening, moved, closing]).toEqual(expected);
          expect(opening + moved).toBe(closing);
        });

        // On a datetime, `$gt` a bare day is after that day's first moment. The
        // opening is what that leaves out, whichever it is.
        it('start + period = end: a start that is not in the period', async () => {
          const { rows } = await ask({ measures: ['opening', 'moved', 'closing'], ...where({ posted: { $gt: '2026-02-28' } }) }, date);
          expect(numbers(rows[0], ['opening', 'moved', 'closing'])).toEqual(date === 'day' ? [150, 8, 158] : [140, 18, 158]);
        });

        it('a named period covers the days its own number covers', async () => {
          for (const dateRange of ['this_year', 'last_year', 'last_30_days', 'today']) {
            const { rows } = await ask({ measures: ['opening', 'moved', 'closing'], timeDimensions: [{ dimension: 'posted', dateRange }] }, date);
            const [opening, moved, closing] = numbers(rows[0], ['opening', 'moved', 'closing']);
            expect([dateRange, opening + moved]).toEqual([dateRange, closing]);
          }
        });
      });

      it('a period whose first day is after its last is refused, not answered with balances (#47076)', async () => {
        for (const measures of [['opening', 'moved', 'closing'], ['closing']]) {
          await expect(ask({ measures, timeDimensions: [{ dimension: 'posted', dateRange: ['2026-03-31', '2026-03-01'] }] })).rejects.toMatchObject({
            code: 'ANALYTICS_DATE_RANGE_UNRECOGNIZED',
            status: 400,
            message: expect.stringContaining('starts on 2026-03-31 and ends on 2026-03-01'),
          });
        }
      });

      // The days are never the wrong way round for the person who wrote these.
      it.each([
        ['a year past the far day a drill bound is spelled beside', ['3000-02-01', '3000-02-28']],
        ['a year before the first', ['1850-02-01', '1850-02-28']],
      ])('a period that holds nothing is answered: %s (#47076)', async (_name, dateRange) => {
        const { rows } = await ask({ measures: ['opening', 'moved', 'closing'], timeDimensions: [{ dimension: 'posted', dateRange }] });
        const [opening, moved, closing] = numbers(rows[0], ['opening', 'moved', 'closing']);
        expect(moved || 0).toBe(0);
        expect(opening || 0).toBe(closing || 0);
      });

      // [#47078] The same period as bounds in the filter: a dashboard's dates.
      it.each<[string, unknown]>([
        ['$gte and $lte', { posted: { $gte: '2026-03-31', $lte: '2026-03-01' } }],
        ['$between', { posted: { $between: ['2026-03-31', '2026-03-01'] } }],
        ['exclusive bounds', { posted: { $gt: '2026-03-31', $lt: '2026-03-01' } }],
        ['the field of the date', { day: { $gte: '2026-03-31', $lte: '2026-03-01' } }],
        ['a part of $and', { $and: [{ item: 'bolt' }, { posted: { $gte: '2026-03-31', $lte: '2026-03-01' } }] }],
        ['a rule array', [['item', '=', 'bolt'], ['posted', 'between', ['2026-03-31', '2026-03-01']]]],
      ])('a filter whose period starts after it ends is refused, with its days as typed: %s', async (_name, runtimeFilter) => {
        for (const measures of [['opening', 'moved', 'closing'], ['closing'], ['growth']]) {
          await expect(ask({ measures, runtimeFilter })).rejects.toMatchObject({
            code: 'ANALYTICS_DATE_RANGE_UNRECOGNIZED',
            status: 400,
            message: expect.stringContaining('starts on 2026-03-31 and ends on 2026-03-01'),
          });
        }
        // With no balance it is a filter that matches nothing.
        const { rows } = await ask({ measures: ['moved'], runtimeFilter });
        expect(rows.map((r) => Number(r.moved ?? 0))).toEqual([0]);
      });

      it('two conditions that do not meet are two periods, and answered (#47078)', async () => {
        const { rows } = await ask({
          measures: ['opening', 'moved', 'closing'],
          runtimeFilter: { $and: [{ posted: { $gte: '2026-03-01', $lte: '2026-03-31' } }, { posted: { $gte: '2026-01-01', $lte: '2026-01-31' } }] },
        });
        const [opening, moved, closing] = numbers(rows[0], ['opening', 'moved', 'closing']);
        expect(moved || 0).toBe(0);
        expect(opening).toBe(closing);
      });

      it('a period of date macros is answered on a day that leaves it empty, and refused when every day does (#47078, #47272)', async () => {
        const inBothPlaces = (start: string, end: string) => [
          where({ posted: { $gte: start, $lte: end } }),
          { timeDimensions: [{ dimension: 'posted', dateRange: [start, end] }] },
        ];
        vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-01T04:00:00Z') });
        try {
          for (const period of inBothPlaces('{current_month_start}', '{yesterday}')) {
            const { rows } = await ask({ measures: ['opening', 'moved', 'closing'], ...period });
            expect(numbers(rows[0], ['opening', 'closing'])).toEqual([150, 150]);
          }
          // Beside the dashboard's range, which a comparison shifts.
          const compared = await ask({
            measures: ['closing'],
            runtimeFilter: { posted: { $between: ['{current_month_start}', '{yesterday}'] } },
            timeDimensions: [{ dimension: 'posted', dateRange: ['2026-03-01', '2026-03-31'] }],
            compareTo: { kind: 'previousPeriod' },
          });
          expect(compared.rows).toHaveLength(1);
          for (const period of inBothPlaces('{today}', '{7_days_ago}')) {
            await expect(ask({ measures: ['closing'], ...period })).rejects.toMatchObject({
              code: 'ANALYTICS_DATE_RANGE_UNRECOGNIZED', status: 400, message: expect.stringContaining('starts on {today} and ends on {7_days_ago}'),
            });
          }
        } finally {
          vi.useRealTimers();
        }
      });

      it('a group with earlier records only is a line, and an own filter holds', async () => {
        const { rows, fields } = await ask({
          measures: ['opening', 'moved', 'closing', 'used_before', 'used_by_end', 'growth'],
          dimensions: ['item'],
          ...march,
          order: { closing: 'desc' },
        });
        const names = ['opening', 'moved', 'closing', 'used_before', 'used_by_end', 'growth'];
        expect(rows.map((r) => [r.item, ...numbers(r, names)])).toEqual([
          ['bolt', 110, 15, 125, 0, 1, 15],
          ['nut', 40, 0, 40, 0, 0, 0],
        ]);
        expect(fields.map((f) => f.name).sort()).toEqual(['item', ...names].sort());
      });

      it('a grid of balances alone has its rows and its dimension column', async () => {
        const { rows, fields } = await ask({ measures: ['closing'], dimensions: ['item'], ...march, limit: 1 });
        expect(rows.map((r) => [r.item, Number(r.closing)])).toEqual([['bolt', 125]]);
        expect(fields.map((f) => f.name)).toEqual(['item', 'closing']);
      });

      it('totals and the comparison are taken at the ends of their own period', async () => {
        const { rows, totals } = await ask({
          measures: ['opening', 'moved', 'closing'],
          dimensions: ['item'],
          timeDimensions: [{ dimension: 'posted', dateRange: ['2026-03-01', '2026-03-31'] }],
          compareTo: { kind: 'previousPeriod', dimension: 'posted' },
          totals: { groupings: [[]] },
        });
        const names = ['opening', 'moved', 'closing', 'opening__compare', 'moved__compare', 'closing__compare'];
        // The month before: February.
        expect(rows.map((r) => [r.item, ...numbers(r, names)]).sort()).toEqual([
          ['bolt', 110, 15, 125, 100, 10, 110],
          ['nut', 40, 0, 40, 40, 0, 40],
        ]);
        expect(numbers(totals![0].rows[0], names)).toEqual([150, 15, 165, 140, 10, 150]);
      });

      it("the dataset's own filter is not the reader's period", async () => {
        const { rows } = await ask({ measures: ['opening', 'moved', 'closing'], ...march }, 'day', { filter: { day: { $gte: '2026-02-01' } } });
        expect(numbers(rows[0], ['opening', 'moved', 'closing'])).toEqual([10, 15, 25]);
      });

      it('answers the range behind each balance, to drill by', async () => {
        const { balanceDrillRanges } = await ask({
          measures: ['opening', 'moved', 'closing'], dimensions: ['item'], ...march,
          compareTo: { kind: 'previousPeriod', dimension: 'posted' },
        }, 'moment');
        const until = (lt: string) => ({ posted: { field: 'moment', lt } });
        const row = {
          opening: until('2026-02-28T16:00:00.000Z'),
          closing: until('2026-03-31T16:00:00.000Z'),
          opening__compare: until('2026-01-31T16:00:00.000Z'),
          closing__compare: until('2026-02-28T16:00:00.000Z'),
        };
        expect(balanceDrillRanges).toEqual([row, row]);
      });

      it.each<[string, Record<string, unknown>, unknown]>([
        ['no period', {}, { closing: {} }],
        ['an end only', where({ posted: { $lte: '2026-03-31' } }), { closing: { posted: { field: 'day', lt: '2026-04-01' } } }],
        ['a start only', where({ posted: { $gte: '2026-03-01' } }), { opening: { posted: { field: 'day', lt: '2026-03-01' } }, closing: { posted: { field: 'day' } } }],
        ['an end before the start', { ...march, ...where({ posted: { $lt: '2026-02-01' } }) },
          { opening: { posted: { field: 'day', lt: '2026-02-01' } }, closing: { posted: { field: 'day', lt: '2026-02-01' } } }],
        // Before the later of the two: a record short of either one is before the period.
        ['two starts', { ...march, ...where({ posted: { $gte: '2026-02-01' } }) },
          { opening: { posted: { field: 'day', lt: '2026-03-01' } }, closing: { posted: { field: 'day', lt: '2026-04-01' } } }],
      ])('drills by what it read: %s', async (_name, period, expected) => {
        const { balanceDrillRanges, drillScopes } = await ask({ measures: ['opening', 'moved', 'closing'], ...period });
        expect(balanceDrillRanges).toEqual([expected]);
        // A balance without a range is left out here too, or a host would list
        // the records of the period under it.
        expect(Object.keys(drillScopes!).sort()).toEqual(['moved', ...Object.keys(expected as object)].sort());
      });

      it('a start that is not in the period gives an opening with no range, and no scope', async () => {
        const { balanceDrillRanges, drillScopes } = await ask({ measures: ['opening', 'closing'], ...where({ posted: { $gt: '2026-02-28' } }) });
        expect(balanceDrillRanges).toEqual([{ closing: { posted: { field: 'day' } } }]);
        expect(Object.keys(drillScopes!)).toEqual(['closing']);
      });

      it("the caller's own read rule holds for a balance", async () => {
        const { rows } = await services.scoped.queryDataset(dataset('day') as any, { measures: ['opening', 'moved', 'closing'], ...march } as any);
        expect(numbers(rows[0], ['opening', 'moved', 'closing'])).toEqual([150, 20, 170]);
      });

      it('a selection with no balance answers no such key', async () => {
        expect(await ask({ measures: ['moved'], ...march })).not.toHaveProperty('balanceDrillRanges');
      });

      it.each<[string, Record<string, unknown>]>([
        ['its own date among the dimensions, with no bucket size', { dimensions: ['posted'], ...march }],
        ['a period under $or', where({ $or: [{ posted: { $gte: '2026-03-01' } }, { item: 'nut' }] })],
        ['one single date', where({ posted: '2026-03-01' })],
        ['$ne', where({ posted: { $ne: '2026-03-01' } })],
        ['a start in another field', where({ posted: { $gte: { $field: 'moment' } } })],
        ['an end in another field', where({ posted: { $gte: '2026-03-01', $lte: { $field: 'moment' } } })],
      ])('refuses %s', async (_name, selection) => {
        await expect(ask({ measures: ['closing'], ...selection })).rejects.toMatchObject({ code: 'DATASET_INVALID', status: 400 });
      });

      it('a query of the cube is refused, not answered with the number of the period', async () => {
        services[path].registerDataset(dataset('day') as any);
        const query = { cube: 'stock_set', measures: ['closing'], ...march } as any;
        await expect(services[path].query(query)).rejects.toMatchObject({ status: 400, message: expect.stringContaining('balance') });
        await expect(services[path].generateSql!(query)).rejects.toMatchObject({ status: 400 });
        await expect(services[path].query({ ...query, measures: ['stock_set.closing'] })).rejects.toMatchObject({ status: 400 });
        await expect(services[path].query({ ...query, measures: ['moved'] })).resolves.toHaveProperty('rows');
      });
    });
  });
}

describe('balance measures in a draft preview', () => {
  const rows = ENTRIES.map(([item, day, moment, qty, kind], i) => ({ id: `e${i}`, item, day, moment, qty, kind }));
  const preview = new AnalyticsService({ draftRowsResolver: async () => rows });

  it.each(PERIODS)('answers the same numbers: %s', async (_name, period, expected) => {
    const answer = await preview.queryDataset(
      dataset('day') as any, { measures: ['opening', 'moved', 'closing'], ...period } as any, {} as any, { previewDrafts: true },
    );
    expect(answer.rows.map((r) => [r.opening, r.moved, r.closing].map(Number))).toEqual([expected]);
    expect(answer).not.toHaveProperty('balanceDrillRanges');
  });
});
