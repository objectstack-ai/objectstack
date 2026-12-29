// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `hideZeroRowsBy`, the selection member a report's `hideZeroRows` travels as:
 * the drawn rows whose every number is 0 are left out of the answer, before the
 * order and the page, and the totals are what they are without it.
 *
 * Served through the plugin's own composition over a real engine and a real
 * driver, on both strategies and on the draft preview. The SQLite cell runs
 * everywhere; the PostgreSQL cell runs where `OS_TEST_POSTGRES_URL` is set (CI
 * provisions it for this package in the Temporal Conformance job) and is a
 * named skip otherwise. The two databases answer different noise for the same
 * decimal sum, which is why the zero is judged at the field's decimal places.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { DatasetSelection } from '@objectstack/spec/contracts';
import { DatasetSchema } from '@objectstack/spec/ui';
import type { AnalyticsService } from '../analytics-service.js';
import type { GroupCountRequest } from '../dataset-group-count.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { isZeroValue, UNDECLARED_ZERO_DECIMALS, zeroDecimalsFor } from '../zero-rows.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const MOVE = 'os44467_stock_move';
const MOVE_OBJECT = {
  name: MOVE,
  label: 'Stock move',
  fields: {
    item: { name: 'item', type: 'text' as const },
    site: { name: 'site', type: 'text' as const },
    moved_on: { name: 'moved_on', type: 'date' as const },
    qty: { name: 'qty', type: 'number' as const, scale: 0 },
    cost: { name: 'cost', type: 'number' as const, scale: 2 },
    weight: { name: 'weight', type: 'number' as const },
    scrap: { name: 'scrap', type: 'number' as const, scale: 2 },
    code: { name: 'code', type: 'text' as const, valueDomain: 'iso_4217_currency' },
    paid: { name: 'paid', type: 'currency' as const, currencyConfig: { currencyMode: 'record' as const, currencyField: 'code' } },
  },
};

/**
 * - `bolt`: +5 -5, so every total over it is 0; its January alone is +5.
 * - `gear`: +5 -3.
 * - `glue`: quantity 0, and +0.1 +0.2 -0.3 in cost, which is not 0 in binary.
 * - `nail`: +5 at one site and -5 at the other.
 * - `pipe`: quantity 0 and cost 0.01.
 * - `tape`: a record with no numbers at all.
 */
const ROWS = [
  { id: 'm01', item: 'bolt', site: 'east', moved_on: '2026-01-10', qty: 5, cost: 10, weight: 1.5, scrap: 0.00499, code: 'KWD', paid: 0.004 },
  { id: 'm02', item: 'bolt', site: 'east', moved_on: '2026-02-10', qty: -5, cost: -10, weight: -1.5, scrap: 0, code: 'KWD', paid: 0 },
  { id: 'm03', item: 'gear', site: 'east', moved_on: '2026-01-11', qty: 5, cost: 50, weight: 2, scrap: 0.00501, code: 'USD', paid: 0.004 },
  { id: 'm04', item: 'gear', site: 'west', moved_on: '2026-01-12', qty: -3, cost: -30, weight: -1, scrap: 0, code: 'USD', paid: 0 },
  { id: 'm05', item: 'glue', site: 'east', moved_on: '2026-01-13', qty: 0, cost: 0.1, weight: 0.1, scrap: 0, code: 'USD', paid: 0 },
  { id: 'm06', item: 'glue', site: 'east', moved_on: '2026-01-14', qty: 0, cost: 0.2, weight: 0.2, scrap: 0, code: 'USD', paid: 0 },
  { id: 'm07', item: 'glue', site: 'east', moved_on: '2026-01-15', qty: 0, cost: -0.3, weight: -0.3, scrap: 0, code: 'USD', paid: 0 },
  { id: 'm08', item: 'nail', site: 'east', moved_on: '2026-02-01', qty: 5, cost: 1, weight: 1, scrap: 0, code: 'USD', paid: 0 },
  { id: 'm09', item: 'nail', site: 'west', moved_on: '2026-02-02', qty: -5, cost: -1, weight: -1, scrap: 0, code: 'USD', paid: 0 },
  { id: 'm10', item: 'pipe', site: 'west', moved_on: '2026-02-03', qty: 0, cost: 0.01, weight: 0, scrap: 0, code: 'USD', paid: 0 },
  { id: 'm11', item: 'tape', site: 'west', moved_on: '2026-02-04', qty: null, cost: null, weight: null, scrap: 0, code: 'USD', paid: null },
] as const;

const DATASET = DatasetSchema.parse({
  name: 'os44467_stock',
  label: 'Stock',
  object: MOVE,
  dimensions: [
    { name: 'item', field: 'item', type: 'string' },
    { name: 'site', field: 'site', type: 'string' },
    { name: 'moved_on', field: 'moved_on', type: 'date' },
    { name: 'code', field: 'code', type: 'string' },
  ],
  measures: [
    { name: 'on_hand', aggregate: 'sum', field: 'qty' },
    { name: 'value', aggregate: 'sum', field: 'cost' },
    { name: 'weight', aggregate: 'sum', field: 'weight' },
    { name: 'scrap', aggregate: 'sum', field: 'scrap' },
    { name: 'moves', aggregate: 'count' },
    { name: 'average', aggregate: 'avg', field: 'qty' },
    { name: 'last_move', aggregate: 'max', field: 'moved_on' },
    { name: 'paid', aggregate: 'sum', field: 'paid' },
    { name: 'gap', derived: { op: 'difference', of: ['on_hand', 'value'] } },
  ],
});

interface Cell {
  id: 'sqlite' | 'pg';
  label: string;
  config: () => Record<string, unknown> | null;
}
const CELLS: readonly Cell[] = [
  { id: 'sqlite', label: 'sqlite', config: () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) },
  {
    id: 'pg',
    label: 'live postgres',
    config: () => (process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } : null),
  },
];
const FACES = ['native', 'objectql', 'preview'] as const;

const quiet = { debug() {}, info() {}, warn() {}, error() {}, trace() {}, fatal() {}, child() { return quiet; } };
const CTX = { tenantId: 'org_default' } as ExecutionContext;
const pendingSeedProtocol = {
  getMetaItems: async () => [{ name: 'os44467_seed', object: MOVE }],
  getMetaItem: async () => ({ item: { records: ROWS } }),
};

type Row = Record<string, unknown>;
const names = (rows: unknown, column = 'item') => (rows as Row[]).map((r) => r[column]);

for (const cell of CELLS) {
  const config = cell.config();
  describe.skipIf(!config)(`hideZeroRowsBy (${cell.label})${config ? '' : ' (skipped: set OS_TEST_POSTGRES_URL to run this cell)'}`, () => {
    let driver: any;
    let engine: ObjectQL;
    const services: Record<string, AnalyticsService> = {};
    const dropTable = async () => {
      if (cell.id === 'pg') await driver?.execute(`drop table if exists ${MOVE}`).catch(() => {});
    };

    beforeAll(async () => {
      driver = new SqlDriver(config as never);
      await dropTable();
      engine = new ObjectQL({ logger: quiet } as never);
      engine.registerDriver(driver, true);
      await engine.init();
      engine.registry.registerObject(MOVE_OBJECT as never);
      await engine.syncSchemas();
      await installDefaultOrganization(engine as never);
      for (const row of ROWS) await engine.insert(MOVE, { ...row, scrap: 0 } as never);
      // The engine refuses more decimals than the field declares; a sum of older or imported records can still hold them.
      for (const row of ROWS) if (row.scrap) await driver.execute(`update ${MOVE} set scrap = ${row.scrap} where id = '${row.id}'`);

      for (const [face, caps] of [
        ['native', undefined],
        ['objectql', () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false })],
      ] as const) {
        const registered: Record<string, unknown> = {};
        const provided: Record<string, unknown> = { data: engine, protocol: pendingSeedProtocol };
        await new AnalyticsServicePlugin({ ...(caps ? { queryCapabilities: caps } : {}) } as never).init({
          getService: (name: string) => provided[name] ?? registered[name],
          registerService: (name: string, svc: unknown) => { registered[name] = svc; },
          replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
          hook: () => {},
          logger: quiet,
        } as never);
        services[face] = registered.analytics as AnalyticsService;
      }
      services.preview = services.native!;
    });

    afterAll(async () => {
      await dropTable();
      try { await engine?.destroy(); } catch { /* noop */ }
    });

    for (const face of FACES) {
      describe(face, () => {
        const ask = (selection: DatasetSelection) =>
          services[face]!.queryDataset(DATASET, selection, CTX, face === 'preview' ? { previewDrafts: true } : undefined);
        const STOCK: DatasetSelection = { dimensions: ['item'], measures: ['on_hand', 'value'], order: { item: 'asc' } };

        it('lists only the rows that hold a number, and without the member lists them all', async () => {
          expect(names((await ask(STOCK)).rows)).toEqual(['bolt', 'gear', 'glue', 'nail', 'pipe', 'tape']);
          const { rows } = await ask({ ...STOCK, hideZeroRowsBy: ['item'] });
          expect(names(rows)).toEqual(['gear', 'pipe']);
          expect(rows.map((r) => [Number(r.on_hand), Number(r.value)])).toEqual([[2, 20], [0, 0.01]]);
        });

        it('judges the totals of the period it is asked for', async () => {
          const january: DatasetSelection = {
            ...STOCK,
            timeDimensions: [{ dimension: 'moved_on', dateRange: ['2026-01-01', '2026-01-31'] }],
            hideZeroRowsBy: ['item'],
          };
          expect(names((await ask(january)).rows)).toEqual(['bolt', 'gear']);
        });

        it('fills the page with listed rows, on both sides of an offset', async () => {
          const paged: DatasetSelection = { ...STOCK, dimensions: ['item', 'site'], hideZeroRowsBy: ['item', 'site'] };
          const all = (await ask(paged)).rows.map((r) => `${r.item}/${r.site}`);
          expect(all).toHaveLength(5);
          expect((await ask({ ...paged, limit: 2 })).rows.map((r) => `${r.item}/${r.site}`)).toEqual(all.slice(0, 2));
          expect((await ask({ ...paged, limit: 2, offset: 2 })).rows.map((r) => `${r.item}/${r.site}`)).toEqual(all.slice(2, 4));
        });

        it('leaves totals and subtotals as they are, a subtotal of 0 over listed rows included', async () => {
          const crossed: DatasetSelection = {
            dimensions: ['item', 'site'], measures: ['on_hand', 'value'], order: { item: 'asc', site: 'asc' },
            totals: { groupings: [['item'], []] },
          };
          const plain = await ask(crossed);
          const hidden = await ask({ ...crossed, hideZeroRowsBy: ['item', 'site'] });
          // [#47027] PostgreSQL adds `glue`'s +0.1 +0.2 -0.3 in the order of its plan, which
          // follows the lines' ORDER BY, and a total added up from the lines takes that over.
          const shown = (totals: typeof plain.totals) => totals!.map((t) => t.rows.map((row) => (
            Object.fromEntries(Object.entries(row).map(([c, v]) => [c, typeof v === 'number' ? Number(v.toFixed(9)) + 0 : v]))
          )));
          expect(shown(hidden.totals)).toEqual(shown(plain.totals));
          expect(hidden.rows.map((r) => `${r.item}/${r.site}`)).toEqual([
            'gear/east', 'gear/west', 'nail/east', 'nail/west', 'pipe/west',
          ]);
          const nail = hidden.totals![0]!.rows.find((r) => r.item === 'nail')!;
          expect(Number(nail.on_hand)).toBe(0);
        });

        it('keeps or leaves out a cross-tab row whole: a zero cell of a listed row is still answered', async () => {
          const crossed: DatasetSelection = {
            dimensions: ['item', 'site'], measures: ['on_hand', 'value'], order: { item: 'asc', site: 'asc' },
            timeDimensions: [{ dimension: 'moved_on', dateRange: ['2026-01-01', '2026-02-28'] }],
            hideZeroRowsBy: ['item'],
          };
          // `bolt` and `glue` are zero in their only cell; `nail` is +5 and -5, so its cells stay.
          expect((await ask(crossed)).rows.map((r) => `${r.item}/${r.site}`)).toEqual([
            'gear/east', 'gear/west', 'nail/east', 'nail/west', 'pipe/west',
          ]);
          const quantity: DatasetSelection = {
            dimensions: ['site', 'item'], measures: ['on_hand'], order: { site: 'asc', item: 'asc' }, hideZeroRowsBy: ['site'],
          };
          expect((await ask(quantity)).rows.map((r) => `${r.site}/${r.item}`)).toEqual([
            'east/bolt', 'east/gear', 'east/glue', 'east/nail', 'west/gear', 'west/nail', 'west/pipe', 'west/tape',
          ]);
        });

        it('counts a comparison column as a number of the row', async () => {
          const february: DatasetSelection = {
            dimensions: ['item'], measures: ['on_hand'], order: { item: 'asc' },
            timeDimensions: [{ dimension: 'moved_on', dateRange: ['2026-02-01', '2026-02-28'] }],
            hideZeroRowsBy: ['item'],
          };
          expect(names((await ask(february)).rows)).toEqual(['bolt']);
          // `gear` moved in the month before only.
          expect(names((await ask({ ...february, compareTo: { kind: 'previousPeriod' } })).rows)).toEqual(['bolt', 'gear']);
        });

        it('judges each kind of measure by its own rule', async () => {
          const by = (measures: string[], dimensions = ['item']): DatasetSelection =>
            ({ dimensions, measures, order: { item: 'asc' }, hideZeroRowsBy: ['item'] });
          // A field with no declared decimals: 0.1 + 0.2 - 0.3 is noise, 1 is not.
          expect(names((await ask(by(['weight']))).rows)).toEqual(['gear']);
          // Two declared decimals: 0.00499 is under half of the last place, 0.00501 over it.
          expect(names((await ask(by(['scrap']))).rows)).toEqual(['gear']);
          // A count of records is 0 for no listed group, and a date is not a zero.
          expect((await ask(by(['on_hand', 'moves']))).rows).toHaveLength(6);
          expect((await ask(by(['last_move']))).rows).toHaveLength(6);
          expect(names((await ask(by(['average']))).rows)).toEqual(['gear']);
          // Only the derived number is drawn, so only it is judged: gear 2 - 20, pipe 0 - 0.01.
          expect(names((await ask(by(['gap']))).rows)).toEqual(['gear', 'pipe']);
          // Money in each record's own currency: 0.004 is 4 fils of a dinar and nothing in dollars.
          expect(names((await ask(by(['paid'], ['item', 'code']))).rows)).toEqual(['bolt']);
        });

        it('counts the groups it lists, not the ones it leaves out', async () => {
          const groupCount: GroupCountRequest = {};
          await services[face]!.queryDataset(DATASET, { ...STOCK, limit: 1, hideZeroRowsBy: ['item'] }, CTX, {
            groupCount, ...(face === 'preview' ? { previewDrafts: true } : {}),
          });
          // The preview answers no count.
          expect(groupCount.outcome).toEqual(face === 'preview' ? undefined : { groupCount: 2 });
        });

        it('refuses a name the selection does not group by', async () => {
          await expect(ask({ ...STOCK, hideZeroRowsBy: ['item', 'site'] })).rejects.toMatchObject({
            code: 'DATASET_INVALID', status: 400, message: expect.stringContaining('unknown: site'),
          });
        });
      });
    }
  });
}

describe('zero-rows', () => {
  it('a value is zero when it prints as 0 at the decimal places in question', () => {
    expect(isZeroValue(2.8e-17, 2)).toBe(true);
    expect(isZeroValue('0.00', 2)).toBe(true);
    expect(isZeroValue(-0.004, 2)).toBe(true);
    expect(isZeroValue(0.01, 2)).toBe(false);
    expect(isZeroValue(0.01, 0)).toBe(true);
    // Just under and just over half of the last declared place.
    expect(isZeroValue(0.00499, 2)).toBe(true);
    expect(isZeroValue(0.00501, 2)).toBe(false);
    expect(isZeroValue(-0.00501, 2)).toBe(false);
    // Exactly 0 only, where nothing was calculated.
    expect(isZeroValue(1e-9, undefined)).toBe(false);
    expect(isZeroValue(0n, undefined)).toBe(true);
    // Empty is zero; a value that is not a number is not.
    expect([null, undefined, ''].every((v) => isZeroValue(v, 2))).toBe(true);
    expect(isZeroValue('2026-01-10', 2)).toBe(false);
    expect(isZeroValue(new Date(0), 2)).toBe(false);
  });

  it('a sum takes its field scale, then its currency; every other aggregate has its own rule', () => {
    const decimals = zeroDecimalsFor(
      [
        { name: 'scaled', aggregate: 'sum', field: 'scaled' },
        { name: 'yen', aggregate: 'sum', field: 'yen' },
        { name: 'coin', aggregate: 'sum', field: 'coin' },
        { name: 'plain', aggregate: 'sum', field: 'plain' },
        { name: 'mean', aggregate: 'avg', field: 'scaled' },
        { name: 'lowest', aggregate: 'min', field: 'scaled' },
        { name: 'records', aggregate: 'count' },
      ] as never,
      {
        scaleOf: (field) => (field === 'scaled' ? 3 : undefined),
        currencyOf: (m) => ({ currency: m.name === 'yen' ? 'JPY' : m.name === 'coin' ? 'BTC' : undefined }),
      },
    );
    const of = (name: string) => decimals(name, {});
    expect(of('scaled')).toBe(3);
    expect(of('yen')).toBe(0);
    // A code the currency table does not hold, and no currency at all.
    expect(of('coin')).toBe(UNDECLARED_ZERO_DECIMALS);
    expect(of('plain')).toBe(UNDECLARED_ZERO_DECIMALS);
    expect(of('mean')).toBe(UNDECLARED_ZERO_DECIMALS);
    expect(of('lowest')).toBeUndefined();
    expect(of('records')).toBeUndefined();
  });
});
