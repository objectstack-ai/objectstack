// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46447] A total beside a quantity in the unit of each record, or an amount in
 * the currency of each record: the other measures have their total, that one is
 * `null` and named in the entry's `notAdded`. It is never added up over units.
 *
 * The SQLite cell always runs. The live cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set, each in a database of its own: `sys_organization` is
 * a table every live suite writes.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { DatasetSchema } from '@objectstack/spec/ui';
import { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null, live: true },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null, live: true },
];

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;
const LINE = 'os46447_line';
const DATABASE = 'os46447_totals_not_added';

/** Run `statements` on the database the URL names, where this suite creates and drops its own. */
async function onServer(config: object, statements: string[]) {
  const admin = new SqlDriver(config as never);
  try {
    for (const statement of statements) await admin.execute(statement);
  } finally {
    await admin.disconnect();
  }
}
const inOwnDatabase = (config: { connection: unknown }) => {
  const url = new URL(String(config.connection));
  url.pathname = `/${DATABASE}`;
  return { ...config, connection: url.toString() };
};

/** item, unit, currency, day, kind, quantity, price, worth. */
const LINES: Array<[string, string, string, string, string, number, number, number]> = [
  ['bolt', 'KGM', 'CNY', '2026-03-02', 'buy', 10, 100, 1],
  ['bolt', 'LBR', 'CNY', '2026-03-03', 'buy', 10, 100, 2],
  ['nut', 'KGM', 'USD', '2026-03-04', 'use', 5, 50, 3],
  // In February only.
  ['pin', 'KGM', 'USD', '2026-02-04', 'use', 7, 70, 4],
];

const DATASET = DatasetSchema.parse({
  name: 'line_set',
  label: 'Lines',
  object: LINE,
  dimensions: [
    { name: 'item', field: 'item', type: 'string' },
    { name: 'unit', field: 'unit_code', type: 'string' },
    { name: 'currency', field: 'currency_code', type: 'string' },
    { name: 'posted', field: 'day', type: 'date' },
  ],
  measures: [
    { name: 'pieces', aggregate: 'sum', field: 'qty' },
    { name: 'used', aggregate: 'sum', field: 'qty', filter: { kind: 'use' } },
    { name: 'on_hand', aggregate: 'sum', field: 'qty', balance: { at: 'end' } },
    { name: 'price', aggregate: 'sum', field: 'price' },
    { name: 'worth', aggregate: 'sum', field: 'worth' },
    { name: 'lines', aggregate: 'count' },
    { name: 'mean', aggregate: 'avg', field: 'qty' },
    { name: 'largest', aggregate: 'max', field: 'qty', filter: { kind: 'use' } },
    // Reads the measure declared after it.
    { name: 'piece_against_line', derived: { op: 'difference', of: ['per_piece', 'per_line'] } },
    { name: 'per_piece', derived: { op: 'ratio', of: ['worth', 'pieces'] } },
    { name: 'per_line', derived: { op: 'ratio', of: ['worth', 'lines'] } },
  ],
});

const MARCH = { timeDimensions: [{ dimension: 'posted', dateRange: ['2026-03-01', '2026-03-31'] }] };
/** Two in one unit: the answer must not depend on it. */
const ONE_UNIT = { runtimeFilter: { unit: 'KGM' } };

for (const { label, config, live } of CELLS) {
  describe.skipIf(!config)(`totals that cannot be added up (${label})`, () => {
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
      if (live) await onServer(config!, [`drop database if exists ${DATABASE}`, `create database ${DATABASE}`]);
      driver = new SqlDriver((live ? inOwnDatabase(config!) : config) as never);
      engine = new ObjectQL({ logger: quiet } as any);
      engine.registerDriver(driver as never, true);
      await engine.init();
      const field = (name: string, type: string) => ({ [name]: { name, type } });
      engine.registry.registerObject({
        name: LINE,
        label: 'Line',
        fields: {
          ...field('item', 'text'), ...field('unit_code', 'text'), ...field('currency_code', 'text'),
          ...field('day', 'date'), ...field('kind', 'text'), ...field('worth', 'number'),
          qty: { name: 'qty', type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit_code' } },
          price: { name: 'price', type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
        },
      } as never);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      await engine.insert(LINE, LINES.map(([item, unit_code, currency_code, day, kind, qty, price, worth], i) => (
        { id: `l${i}`, item, unit_code, currency_code, day, kind, qty, price, worth }
      )));
      services.native = await service({});
      services.engine = await service({ queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) });
    });

    afterAll(async () => {
      await engine?.destroy();
      if (live) await onServer(config!, [`drop database if exists ${DATABASE}`]);
    });

    describe.each(['native', 'engine'])('%s path', (path) => {
      const ask = (selection: Record<string, unknown>) => services[path].queryDataset(DATASET as any, selection as any);
      /** The one row of the grand total, numbers as numbers, and what is named beside it. */
      const grand = async (selection: Record<string, unknown>) => {
        const [total] = (await ask({ ...selection, totals: { groupings: [[]] } })).totals!;
        expect(total.rows).toHaveLength(1);
        const row = Object.fromEntries(Object.entries(total.rows[0]).map(([k, v]) => [k, v == null ? v : Number(v)]));
        return { row, notAdded: total.notAdded };
      };

      it('[#46445] a sum with the opposite sign is empty in the same totals, and the others keep their sign', async () => {
        const opposite = DatasetSchema.parse({
          ...DATASET,
          name: 'line_opposite',
          measures: [
            { name: 'gone', aggregate: 'sum', field: 'qty', reverseSign: true },
            { name: 'used_up', aggregate: 'sum', field: 'qty', filter: { kind: 'use' }, reverseSign: true },
            { name: 'worth_gone', aggregate: 'sum', field: 'worth', reverseSign: true },
          ],
        });
        const ask = (measures: string[]) => services[path].queryDataset(
          opposite as any, { measures, dimensions: ['item', 'unit'], totals: { groupings: [[], ['unit']] }, ...MARCH } as any,
        );
        const all = await ask(['gone', 'used_up', 'worth_gone']);
        expect(all.rows.map((r) => Number(r.gone)).sort((a, b) => a - b)).toEqual([-10, -10, -5]);
        const [grand, byUnit] = all.totals!;
        expect(grand).toMatchObject({ rows: [{ gone: null, used_up: null, worth_gone: -6 }], notAdded: { gone: 'unit', used_up: 'unit' } });
        expect(byUnit.rows.map((r) => [r.unit, Number(r.gone)]).sort()).toEqual([['kilogram', -15], ['pound', -10]]);
        // Nothing left to ask for: one line all the same.
        expect((await ask(['gone'])).totals![0]).toMatchObject({ rows: [{ gone: null }], notAdded: { gone: 'unit' } });
      });

      it('the grand total keeps the measures that can be added up', async () => {
        const { row, notAdded } = await grand({ dimensions: ['item', 'unit'], measures: ['worth', 'pieces', 'lines'] });
        expect(row).toEqual({ worth: 10, pieces: null, lines: 4 });
        expect(notAdded).toEqual({ pieces: 'unit' });
      });

      it('also where every record read has the same unit', async () => {
        const { row, notAdded } = await grand({ dimensions: ['item', 'unit'], measures: ['worth', 'pieces'], ...ONE_UNIT });
        expect(row).toEqual({ worth: 8, pieces: null });
        expect(notAdded).toEqual({ pieces: 'unit' });
      });

      it('an amount in the currency of each record says so', async () => {
        const { row, notAdded } = await grand({ dimensions: ['unit', 'currency'], measures: ['pieces', 'price', 'worth'] });
        expect(row).toEqual({ pieces: null, price: null, worth: 10 });
        expect(notAdded).toEqual({ pieces: 'unit', price: 'currency' });
      });

      it('each total is judged by what it groups by', async () => {
        const { totals } = await ask({
          dimensions: ['item', 'unit'], measures: ['pieces', 'worth'], totals: { groupings: [['unit'], ['item']] },
        });
        expect(totals![0].notAdded).toBeUndefined();
        expect(Object.fromEntries(totals![0].rows.map((r) => [r.unit, Number(r.pieces)]))).toEqual({ kilogram: 22, pound: 10 });
        expect(totals![1].notAdded).toEqual({ pieces: 'unit' });
        expect(totals![1].rows.map((r) => [r.item, r.pieces, Number(r.worth)]).sort()).toEqual([
          ['bolt', null, 3], ['nut', null, 3], ['pin', null, 4],
        ]);
      });

      it('a derived measure over it has no total either; one over the others has', async () => {
        const { row, notAdded } = await grand({ dimensions: ['unit'], measures: ['per_piece', 'per_line'] });
        expect(row).toMatchObject({ per_piece: null, per_line: 2.5 });
        expect(notAdded).toEqual({ per_piece: 'unit' });
      });

      it('at any depth: a derived measure over that derived measure has none', async () => {
        const { row, notAdded } = await grand({ dimensions: ['unit'], measures: ['piece_against_line', 'per_line'] });
        expect(row).toMatchObject({ piece_against_line: null, per_line: 2.5 });
        expect(notAdded).toEqual({ piece_against_line: 'unit' });
      });

      it('an average or a largest value has its empty cell too, and so has its comparison', async () => {
        const measures = ['mean', 'largest', 'worth'];
        const { row, notAdded } = await grand({ dimensions: ['item', 'unit'], measures });
        expect(row).toEqual({ mean: null, largest: null, worth: 10 });
        expect(notAdded).toEqual({ mean: 'unit', largest: 'unit' });
        const compared = await grand({
          dimensions: ['item', 'unit'], measures, ...MARCH, compareTo: { kind: 'previousPeriod', dimension: 'posted' },
        });
        expect(compared.row).toEqual({
          mean: null, mean__compare: null, largest: null, largest__compare: null, worth: 6, worth__compare: 4,
        });
        expect((await grand({ dimensions: ['item', 'unit'], measures: ['mean'] })).row).toEqual({ mean: null });
      });

      it('alone it is empty, not refused, and its lines are those of the rows', async () => {
        const alone = await ask({
          dimensions: ['item', 'unit'], measures: ['used'], totals: { groupings: [['item'], []] },
        });
        const items = (rows: Record<string, unknown>[]) => [...new Set(rows.map((r) => r.item))].sort();
        expect(items(alone.rows)).toEqual(['nut', 'pin']);
        expect(alone.totals).toEqual([
          { dimensions: ['item'], rows: expect.arrayContaining([{ item: 'nut', used: null }, { item: 'pin', used: null }]), notAdded: { used: 'unit' } },
          { dimensions: [], rows: [{ used: null }], notAdded: { used: 'unit' } },
        ]);
        expect(alone.totals![0].rows).toHaveLength(2);
      });

      it('a balance and a comparison follow, and no empty cell reads 0', async () => {
        const answer = await ask({
          dimensions: ['item', 'unit'], measures: ['on_hand', 'used', 'worth'], ...MARCH,
          compareTo: { kind: 'previousPeriod', dimension: 'posted' }, totals: { groupings: [['item'], []] },
        });
        const cells = (r: Record<string, unknown>) => [r.on_hand, r.on_hand__compare, r.used, r.used__compare];
        for (const total of answer.totals!) {
          expect(total.notAdded).toEqual({ on_hand: 'unit', used: 'unit' });
          for (const row of total.rows) expect(cells(row)).toEqual([null, null, null, null]);
        }
        expect(answer.totals![0].rows.map((r) => r.item).sort()).toEqual(['bolt', 'nut', 'pin']);
        expect(answer.totals![1].rows.map((r) => [Number(r.worth), Number(r.worth__compare)])).toEqual([[6, 4]]);
      });

      it('the rows themselves stay refused without the unit', async () => {
        await expect(ask({ dimensions: ['item'], measures: ['worth', 'pieces'], totals: { groupings: [[]] } }))
          .rejects.toMatchObject({ code: 'INVALID_FIELD', status: 400, member: 'pieces' });
      });
    });
  });
}
