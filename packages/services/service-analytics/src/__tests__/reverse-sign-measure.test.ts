// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46445] A reverse-sign measure answers a sum with the opposite sign, and every
 * number made from it goes by the number shown: totals, order (pushed down with
 * a limit too), a comparison, a derived measure, rows left out as zero. The
 * records it opens stay those of the sum.
 *
 * The SQLite cell always runs. The live cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set; each owns its table, dropped before and after.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { DatasetSchema } from '@objectstack/spec/ui';
import { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { storedOrder, withSignsReversed } from '../reverse-sign-measure.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null },
];

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;
const ENTRY = 'os46445_entry';

const ENTRIES: Array<[string, string, number | null, string]> = [
  ['bolt', '2026-02-10', 100, 'buy'],
  ['bolt', '2026-02-20', -4, 'sale'],
  ['bolt', '2026-03-05', -9, 'sale'],
  ['nut', '2026-02-11', 40, 'buy'],
  ['nut', '2026-03-06', -20, 'sale'],
  // Taken back in March: more came back than was sold.
  ['gear', '2026-03-07', 3, 'sale'],
  // Bought, never sold.
  ['pin', '2026-03-08', 5, 'buy'],
  ['pin', '2026-03-09', null, 'buy'],
];

const SOLD = { aggregate: 'sum', field: 'qty', filter: { kind: 'sale' } };
const dataset = DatasetSchema.parse({
  name: 'stock_set',
  label: 'Stock',
  object: ENTRY,
  dimensions: [
    { name: 'item', field: 'item', type: 'string' },
    { name: 'posted', field: 'day', type: 'date' },
  ],
  measures: [
    { name: 'moved', aggregate: 'sum', field: 'qty' },
    { name: 'out', aggregate: 'sum', field: 'qty', reverseSign: true },
    { name: 'stored_sold', ...SOLD },
    { name: 'sold', ...SOLD, reverseSign: true },
    { name: 'sold_by_end', ...SOLD, reverseSign: true, balance: { at: 'end' } },
    { name: 'net', derived: { op: 'sum', of: ['moved', 'sold'] } },
  ],
});

const march = { timeDimensions: [{ dimension: 'posted', dateRange: ['2026-03-01', '2026-03-31'] }] };
const byItem = (rows: Record<string, unknown>[], ...names: string[]) =>
  Object.fromEntries(rows.map((r) => [r.item, names.map((n) => (r[n] == null ? null : Number(r[n])))]));

for (const { label, config } of CELLS) {
  describe.skipIf(!config)(`reverse-sign measures (${label})`, () => {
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
        fields: { ...field('item', 'text'), ...field('day', 'date'), ...field('qty', 'number'), ...field('kind', 'text') },
      } as never);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      await engine.insert(ENTRY, ENTRIES.map(([item, day, qty, kind], i) => ({ id: `e${i}`, item, day, qty, kind })));
      services.native = await service({});
      services.engine = await service({ queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) });
    });

    afterAll(async () => {
      if (!driver) return;
      await driver.execute(`drop table if exists ${ENTRY}`);
      await engine.destroy();
    });

    describe.each(['native', 'engine'])('%s path', (path) => {
      const ask = (selection: Record<string, unknown>) => services[path].queryDataset(dataset as any, selection as any);

      it('answers the sum with the opposite sign, in both directions', async () => {
        const { rows } = await ask({ measures: ['moved', 'out', 'sold'], dimensions: ['item'], ...march });
        const got = byItem(rows, 'moved', 'out', 'sold');
        expect(got).toMatchObject({ bolt: [-9, 9, 9], nut: [-20, 20, 20], gear: [3, -3, -3] });
        // An item with no sale: nothing sold, and no minus zero.
        expect(got.pin.slice(0, 2)).toEqual([5, -5]);
        expect(got.pin[2] === null || Object.is(got.pin[2], 0)).toBe(true);
      });

      it('totals, a balance and a derived measure go by the number shown', async () => {
        const { rows, totals } = await ask({
          measures: ['moved', 'sold', 'sold_by_end', 'net'], dimensions: ['item'], totals: { groupings: [[]] }, ...march,
        });
        expect(byItem(rows, 'sold', 'sold_by_end', 'net')).toMatchObject({ bolt: [9, 13, 0], nut: [20, 20, 0], gear: [-3, -3, 0] });
        expect(['moved', 'sold', 'sold_by_end', 'net'].map((n) => Number(totals![0].rows[0][n]))).toEqual([-21, 26, 30, 5]);
      });

      it('a comparison is turned too', async () => {
        const { rows } = await ask({ measures: ['sold'], dimensions: ['item'], ...march, compareTo: { kind: 'previousPeriod', dimension: 'posted' } });
        expect(byItem(rows, 'sold', 'sold__compare').bolt).toEqual([9, 4]);
      });

      it.each(['out', 'sold'])('orders by the number shown, with a limit: %s', async (measure) => {
        for (const [direction, expected] of [['desc', ['nut', 'bolt']], ['asc', ['gear', 'bolt']]] as const) {
          const { rows } = await ask({
            measures: [measure], dimensions: ['item'], ...march, order: { [measure]: direction }, limit: 2,
            runtimeFilter: { item: { $ne: 'pin' } },
          });
          expect(rows.map((r) => r.item)).toEqual(expected);
        }
      });

      it('leaves out a row whose numbers are zero', async () => {
        const { rows } = await ask({ measures: ['sold'], dimensions: ['item'], ...march, hideZeroRowsBy: ['item'] });
        expect(rows.map((r) => r.item).sort()).toEqual(['bolt', 'gear', 'nut']);
      });

      it('opens the records of the sum', async () => {
        const { drillScopes } = await ask({ measures: ['stored_sold', 'sold', 'net'], ...march });
        expect(drillScopes!.sold).toEqual(drillScopes!.stored_sold);
        expect(drillScopes).not.toHaveProperty('net');
        const listed = await engine.find(ENTRY, { where: { $and: [drillScopes!.sold, { day: { $gte: '2026-03-01' } }] } });
        expect(listed.reduce((sum, r) => sum - Number(r.qty), 0)).toBe(26);
      });

      it('a measure named like a member of every object answers its sum', async () => {
        const named = DatasetSchema.parse({ ...dataset, name: 'stock_named', measures: [{ name: 'constructor', aggregate: 'sum', field: 'qty' }] });
        const { rows } = await services[path].queryDataset(named as any, { measures: ['constructor'], ...march } as any);
        expect(rows.map((r) => Number(r.constructor))).toEqual([-21]);
      });

      it('no record in the selection: 0, not minus zero', async () => {
        const { rows } = await ask({ measures: ['sold'], runtimeFilter: { item: 'nothing' } });
        expect(rows.every((r) => r.sold == null || Object.is(Number(r.sold), 0))).toBe(true);
      });

      it('a query of the cube is refused, not answered with the stored sum', async () => {
        services[path].registerDataset(dataset as any);
        const query = { cube: 'stock_set', measures: ['sold'], ...march } as any;
        for (const measures of [['sold'], ['stock_set.sold']]) {
          await expect(services[path].query({ ...query, measures })).rejects.toMatchObject({ status: 400, message: expect.stringContaining('reverseSign') });
        }
        await expect(services[path].generateSql!(query)).rejects.toMatchObject({ status: 400 });
        await expect(services[path].query({ ...query, measures: ['moved'] })).resolves.toHaveProperty('rows');
      });
    });
  });
}

describe('reverse-sign measures in a draft preview', () => {
  const rows = ENTRIES.map(([item, day, qty, kind], i) => ({ id: `e${i}`, item, day, qty, kind }));

  it('answers the same numbers', async () => {
    const preview = new AnalyticsService({ draftRowsResolver: async () => rows });
    const answer = await preview.queryDataset(
      dataset as any, { measures: ['moved', 'sold'], dimensions: ['item'], ...march, order: { sold: 'desc' } } as any, {} as any, { previewDrafts: true },
    );
    expect(byItem(answer.rows, 'moved', 'sold')).toMatchObject({ bolt: [-9, 9], nut: [-20, 20], gear: [3, -3] });
    expect(answer.rows[0].item).toBe('nut');
  });
});

describe('withSignsReversed', () => {
  it('keeps the digits of a decimal string, and what is not a number', () => {
    const rows = ['-12345678901234567.89', '12.50', '+3', '0.00', '-0', '', null, 'n/a', 7n, 0].map((sold) => ({ sold, moved: sold }));
    const shown = withSignsReversed(rows, ['sold', 'moved'], { sold: true });
    expect(shown.map((r) => r.sold)).toEqual(['12345678901234567.89', '-12.50', '-3', '0.00', '0', '', null, 'n/a', -7n, 0]);
    expect(shown[0].moved).toBe('-12345678901234567.89');
  });

  it('leaves the rows it was handed as they are, so a kept answer can be read twice', () => {
    const kept = [{ sold: -9 }];
    expect(withSignsReversed(kept, ['sold'], { sold: true })).toEqual([{ sold: 9 }]);
    expect(withSignsReversed(kept, ['sold'], { sold: true })).toEqual([{ sold: 9 }]);
    expect(kept).toEqual([{ sold: -9 }]);
  });

  it('turns the order of a reverse-sign measure only', () => {
    expect(storedOrder({ sold: 'desc', item: 'asc' }, { sold: true })).toEqual({ sold: 'asc', item: 'asc' });
    expect(storedOrder({ item: 'asc' }, { sold: true })).toEqual({ item: 'asc' });
  });
});
