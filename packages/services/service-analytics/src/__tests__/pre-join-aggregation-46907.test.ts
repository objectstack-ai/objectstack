// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46907] Grouped by a lookup and by a column of the record it names, the
 * PostgreSQL statement adds up by the object's own columns first and joins the
 * related records afterwards. No answer changes by it.
 *
 * Shown by comparison: every selection below runs in both forms, over generated
 * records and for readers of several read rules, and the answers must be equal.
 * The other form is the one every other query keeps; it is asked for by
 * answering "keep it" where the strategy asks which queries take the new one.
 *
 * The first cell always runs: SQLite, asked for the PostgreSQL statement. The
 * live cell runs where `OS_TEST_POSTGRES_URL` is set, in a database of its own
 * whose settings make the server read even these small tables in parallel.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharedRecordIds } from '@objectstack/spec/data';
import { DatasetSchema } from '@objectstack/spec/ui';
import type { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { groupedBeforeJoin } from '../strategies/pre-join-aggregation.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const form = vi.hoisted(() => ({ oneSelect: false }));
vi.mock('../strategies/pre-join-aggregation.js', async (original) => {
  const actual = await original<typeof import('../strategies/pre-join-aggregation.js')>();
  return {
    ...actual,
    groupedBeforeJoin: (...args: Parameters<typeof actual.groupedBeforeJoin>) =>
      (form.oneSelect ? undefined : actual.groupedBeforeJoin(...args)),
  };
});

const PG = process.env.OS_TEST_POSTGRES_URL;
const DATABASE = 'os46907_pre_join';
const CELLS = [
  { label: 'sqlite, asked for the postgres statement', live: false },
  { label: 'live postgres', live: true },
];

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;
const LEDGER = 'os46907_ledger';
const ITEM = 'os46907_item';
const KIND = 'os46907_kind';
const PLACE = 'os46907_place';
const SHARE = 'sys_record_share';
const EXPRESSIONS = 'os46907_expressions';
const OBJECTS = [LEDGER, ITEM, KIND, PLACE, SHARE];
const READER = { userId: 'reader' };

/** Data sets, and selections asked of each. */
const ROUNDS = 3;
const SELECTIONS = 30;

type Row = Record<string, any>;
type Selection = Record<string, any>;

/** The first is the row rule of nobody; `item` hides records, `kind` hides a record two steps on. */
const READ_RULES: Array<Record<string, any>> = [
  {},
  { [ITEM]: { active: true } },
  { [LEDGER]: { unit: { $ne: 'box' } }, [ITEM]: { size: { $gte: 2 } }, [KIND]: { name: { $in: ['raw', 'made'] } } },
  { [ITEM]: { $or: [{ code: 'B' }, { id: { $in: SharedRecordIds.read(ITEM, READER.userId) } }] }, [PLACE]: { name: 'North' } },
  { [KIND]: { name: 'no such kind' } },
];

const DATASET = DatasetSchema.parse({
  name: 'os46907_stock',
  label: 'Stock',
  object: LEDGER,
  include: ['item', 'item.kind', 'place'],
  dimensions: [
    { name: 'item', field: 'item', type: 'lookup' },
    { name: 'code', field: 'item.code', type: 'string' },
    { name: 'size', field: 'item.size', type: 'number' },
    { name: 'active', field: 'item.active', type: 'boolean' },
    { name: 'kind', field: 'item.kind.name', type: 'string' },
    { name: 'place', field: 'place', type: 'lookup' },
    { name: 'place_name', field: 'place.name', type: 'string' },
    { name: 'unit', field: 'unit', type: 'string' },
    { name: 'price', field: 'price', type: 'number' },
    { name: 'day', field: 'day', type: 'date' },
  ],
  measures: [
    { name: 'rows', aggregate: 'count' },
    { name: 'priced', aggregate: 'count', field: 'price' },
    { name: 'value', aggregate: 'sum', field: 'amount' },
    { name: 'pieces', aggregate: 'sum', field: 'stars' },
    { name: 'checked', aggregate: 'sum', field: 'ok' },
    { name: 'mean', aggregate: 'avg', field: 'amount' },
    { name: 'mean_stars', aggregate: 'avg', field: 'stars' },
    { name: 'least', aggregate: 'min', field: 'amount' },
    { name: 'latest', aggregate: 'max', field: 'day' },
    { name: 'units', aggregate: 'count_distinct', field: 'unit' },
    { name: 'kg_value', aggregate: 'sum', field: 'amount', filter: { unit: 'kg' } },
    { name: 'days_ok', aggregate: 'count_distinct', field: 'day', filter: { ok: true } },
    { name: 'sizes', aggregate: 'sum', field: 'item.size' },
    { name: 'big', aggregate: 'count', filter: { 'item.size': { $gt: 2 } } },
  ],
});
const OWN_MEASURES = ['rows', 'priced', 'value', 'pieces', 'checked', 'mean', 'mean_stars', 'least', 'latest', 'units', 'kg_value', 'days_ok'];
const FILTERS: Array<Row | undefined> = [
  undefined, undefined, { unit: 'kg' }, { $or: [{ unit: { $ne: 'pcs' } }, { price: null }] }, { item: { $null: true } },
  { amount: { $gt: 5 } }, { $not: { ok: true } }, { unit: 'nothing has this' }, { 'item.size': { $gte: 2 } }, { 'item.kind.name': 'raw' },
];

/** Numbers in [0, 1), the same for the same seed. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}
const one = <T>(next: () => number, from: readonly T[]): T => from[Math.floor(next() * from.length)];
const some = <T>(next: () => number, from: readonly T[], share: number): T[] => from.filter(() => next() < share);

/** Records with every case: no lookup, a lookup to no record, records of one code, records with no code. */
function records(next: () => number): Record<string, Row[]> {
  const kinds = ['raw', 'made', null].map((name, i) => ({ id: `k${i}`, name }));
  const items = Array.from({ length: 8 }, (_, i) => ({
    id: `i${i}`, code: one(next, ['A', 'A', 'B', 'C', null]), size: one(next, [1, 2, 3, null]),
    active: next() < 0.6, kind: one(next, ['k0', 'k1', 'k2', 'gone', null]),
  }));
  const places = ['North', 'South', 'North'].map((name, i) => ({ id: `p${i}`, name }));
  const ledger = Array.from({ length: 120 }, (_, i) => ({
    id: `l${i}`, item: one(next, [...items.map(({ id }) => id), 'gone', 'lost', null]), place: one(next, ['p0', 'p1', 'p2', 'gone', null]),
    unit: one(next, ['kg', 'pcs', 'box', null]), price: one(next, [0, 1.5, -2.25, null]),
    // Quarters add up exactly in any order, so an equal sum is an equal number.
    amount: one(next, [null, 0, ...Array.from({ length: 9 }, () => Math.floor(next() * 400 - 150) / 4)]),
    stars: one(next, [1, 2, 3, 4, 5, null]), ok: one(next, [true, false, null]),
    day: one(next, ['2024-01-31', '2024-02-29', '2024-12-31', null]),
  }));
  const share = [{ id: 's0', object_name: ITEM, record_id: 'i1', recipient_type: 'user', recipient_id: READER.userId }];
  return { [KIND]: kinds, [ITEM]: items, [PLACE]: places, [LEDGER]: ledger, [SHARE]: share };
}

async function onServer(...statements: string[]) {
  const admin = new SqlDriver({ client: 'pg', connection: PG } as never);
  try {
    for (const statement of statements) await admin.execute(statement);
  } finally {
    await admin.disconnect();
  }
}

describe('[#46907] which queries add up before they join', () => {
  it.each<[string, string, boolean, string[], string[] | undefined]>([
    ['a lookup and a column of its record', 'postgres', false, ['item', 'item.code'], ['item']],
    ['the same beside the object\'s own columns', 'postgres', false, ['item.code', 'unit', 'item', 'unit'], ['unit', 'item']],
    ['a column two steps on', 'postgres', false, ['item', 'item.kind.name'], ['item']],
    ['two lookups, each with its column', 'postgres', false, ['item', 'item.code', 'place', 'place.name'], ['item', 'place']],
    ['no related column', 'postgres', false, ['item', 'unit'], undefined],
    ['the lookup is no dimension', 'postgres', false, ['item.code', 'unit'], undefined],
    ['one lookup of two is no dimension', 'postgres', false, ['item', 'item.code', 'place.name'], undefined],
    ['the key of the record is not the lookup', 'postgres', false, ['item.id', 'item.code'], undefined],
    ['a page', 'postgres', true, ['item', 'item.code'], undefined],
    ['an expression', 'postgres', false, ['item', 'item.code', 'upper(unit)'], undefined],
    ...['sqlite', 'mysql', 'mssql', 'unknown'].map((dialect): [string, string, boolean, string[], undefined] =>
      [dialect, dialect, false, ['item', 'item.code'], undefined]),
  ])('%s', (_name, dialect, windowed, paths, columns) => {
    expect(groupedBeforeJoin(dialect as never, windowed, paths)).toEqual(columns);
  });
});

for (const { label, live } of CELLS) {
  describe.skipIf(live && !PG)(`[#46907] both forms answer alike (${label})`, () => {
    let engine: ObjectQL;
    let service: AnalyticsService;
    let rules: Record<string, any> = {};
    const statements: Array<{ sql: string; args: unknown[] }> = [];

    beforeAll(async () => {
      let config: unknown = { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true };
      if (live) {
        await onServer(`drop database if exists ${DATABASE}`, `create database ${DATABASE}`,
          ...['parallel_setup_cost = 0', 'parallel_tuple_cost = 0', 'min_parallel_table_scan_size = 0']
            .map((setting) => `alter database ${DATABASE} set ${setting}`));
        const url = new URL(PG!);
        url.pathname = `/${DATABASE}`;
        config = { client: 'pg', connection: url.toString() };
      }
      engine = new ObjectQL({ logger: quiet } as any);
      const driver = new SqlDriver(config as never);
      engine.registerDriver(driver as never, true);
      await engine.init();
      const [text, number, boolean] = ['text', 'number', 'boolean'].map((type) => ({ type }));
      const lookup = (reference: string) => ({ type: 'lookup', reference });
      const fields: Record<string, Row> = {
        [KIND]: { name: text },
        [ITEM]: { code: text, size: number, active: boolean, kind: lookup(KIND) },
        [PLACE]: { name: text },
        [LEDGER]: {
          item: lookup(ITEM), place: lookup(PLACE), unit: text, price: number, amount: number,
          stars: { type: 'rating' }, ok: boolean, day: { type: 'date' },
        },
        [SHARE]: { object_name: text, record_id: text, recipient_type: text, recipient_id: text },
      };
      for (const [name, own] of Object.entries(fields)) engine.registry.registerObject({ name, label: name, fields: own } as never);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      const asPostgres = Object.create(driver, { dialectName: { value: 'postgres' } });
      const data = {
        execute: (sql: string, options: any) => {
          statements.push({ sql, args: options.args });
          return engine.execute(sql, options);
        },
        getDriverForObject: () => (live ? driver : asPostgres),
      };
      const bridged = new Proxy(engine, { get: (target, key) => (data as any)[key] ?? Reflect.get(target, key, target) });
      const registered: Record<string, any> = {};
      const register = (name: string, svc: unknown) => { registered[name] = svc; };
      await new AnalyticsServicePlugin({ getReadScope: (object: string) => rules[object] } as any).init({
        getService: (name: string) => (name === 'data' ? bridged : registered[name]),
        registerService: register, replaceService: register, hook: () => {}, logger: quiet,
      } as never);
      service = registered.analytics;
      service.registerDataset(DATASET as any);
      // A cube a host registers without the parse can still read an expression.
      service.cubeRegistry.register({
        name: EXPRESSIONS, title: 'Expressions', sql: LEDGER, joins: { item: { name: ITEM } },
        dimensions: { item: { sql: 'item', type: 'string' }, code: { sql: 'item.code', type: 'string' } },
        measures: { doubled: { sql: '"item"."size" * 2', type: 'sum' } },
      } as any);
    }, 60_000);

    afterAll(async () => {
      await engine?.destroy();
      if (live) await onServer(`drop database if exists ${DATABASE}`);
    });

    const fill = async (data: Record<string, Row[]>) => {
      // Past the write path, which refuses a lookup to a record that does not exist.
      const driver = engine.getDriverForObject(LEDGER)! as any;
      for (const object of OBJECTS) await engine.execute(`delete from "${object}"`);
      for (const [object, rows] of Object.entries(data)) {
        if (rows.length > 0) await driver.bulkCreate(object, rows.map((row) => ({ organization_id: 'org_default', ...row })));
      }
      if (live) for (const object of OBJECTS) await engine.execute(`analyze "${object}"`);
    };

    /** What `ask` answers in the form named, and the statements it ran. */
    const inForm = async (oneSelect: boolean, ask: () => Promise<any>) => {
      statements.length = 0;
      form.oneSelect = oneSelect;
      try {
        const result = await ask();
        return { result, sql: statements.map(({ sql }) => sql), args: statements.map(({ args }) => args) };
      } finally {
        form.oneSelect = false;
      }
    };
    const dataset = (selection: Selection) => () => service.queryDataset(DATASET as any, selection as any, READER as any);
    /** The cube door: a measure's own filter stays inside the one statement here. */
    const cube = (query: Selection) => () => service.query({ cube: DATASET.name, ...query } as any, READER as any);

    const text = (row: Row) => JSON.stringify(Object.entries(row).map(([k, v]) => [k, typeof v, v]));
    const set = (rows: Row[] | undefined) => (rows ?? []).map(text).sort();
    /** Equal rows, value types included; in equal order as far as `order` states one. */
    const expectAlike = (ours: any, theirs: any, order: Record<string, string> | undefined, about: string) => {
      expect(set(ours.rows), about).toEqual(set(theirs.rows));
      expect(set(ours.drillRawRows), about).toEqual(set(theirs.drillRawRows));
      expect(ours.fields, about).toEqual(theirs.fields);
      expect((ours.totals ?? []).map((t: any) => set(t.rows)), about).toEqual((theirs.totals ?? []).map((t: any) => set(t.rows)));
      const keys = (rows: Row[]) => rows.map((row) => Object.keys(order ?? {}).map((key) => row[key]));
      expect(keys(ours.rows), about).toEqual(keys(theirs.rows));
    };
    const twoSteps = (sql: string) => sql.includes(' FROM (SELECT ');

    it('over generated records, selections and read rules', async () => {
      const taken = { twoSteps: 0, oneSelect: 0, restricted: 0, rows: 0 };
      const names = DATASET.dimensions.map(({ name }) => name);
      for (let round = 0; round < ROUNDS; round++) {
        const next = random(46907 + round);
        await fill(records(next));
        for (let n = 0; n < SELECTIONS; n++) {
          rules = READ_RULES[n % READ_RULES.length];
          const lookups = next() < 0.8 ? ['item', ...some(next, ['code', 'size', 'active', 'kind'], 0.5)] : ['code'];
          const dimensions = [...new Set([...lookups, ...some(next, names, 0.15)])].sort(() => next() - 0.5);
          const measures = [...some(next, OWN_MEASURES, 0.4), ...some(next, ['sizes', 'big'], 0.06), 'rows'].filter((m, i, all) => all.indexOf(m) === i);
          const keys = some(next, [...dimensions, ...measures], 0.3);
          const order = next() < 0.6 && keys.length > 0 ? Object.fromEntries(keys.map((key) => [key, one(next, ['asc', 'desc'])])) : undefined;
          const where = one(next, FILTERS);
          const window = one(next, [{}, {}, {}, { limit: 4 }, { limit: 3, offset: 2 }]);
          const timeDimensions = next() < 0.2 ? [{ dimension: 'day', dateRange: ['2024-01-01', '2024-06-30'] }] : undefined;
          const throughCube = n % 2 === 1;
          const selection = {
            dimensions, measures, ...(order ? { order } : {}), ...window, ...(timeDimensions ? { timeDimensions } : {}),
            ...(throughCube ? (where ? { where } : {}) : {
              ...(where ? { runtimeFilter: where } : {}),
              ...(next() < 0.3 ? { totals: { groupings: [[], [dimensions[0]]] } } : {}),
              ...(next() < 0.3 ? { hideZeroRowsBy: dimensions } : {}),
            }),
          };
          const ask = throughCube ? cube(selection) : dataset(selection);
          const ours = await inForm(false, ask);
          const theirs = await inForm(true, ask);
          const about = `round ${round}, selection ${n}: ${JSON.stringify(selection)}`;
          expect(theirs.sql.some(twoSteps), about).toBe(false);
          if (ours.sql.some(twoSteps)) {
            taken.twoSteps += 1;
            taken.rows += ours.result.rows.length;
            if (JSON.stringify(ours.result.rows).includes('(restricted)')) taken.restricted += 1;
            expect(ours.sql.length, about).toBe(theirs.sql.length);
            if (!('limit' in window)) expectAlike(ours.result, theirs.result, order, about);
            else {
              // A page cut in memory: among rows of equal rank it takes the first that arrive, in either form.
              expect(ours.result.rows.length, about).toBe(theirs.result.rows.length);
              const { limit: _limit, offset: _offset, ...whole } = selection as Selection;
              expectAlike((await inForm(false, dataset(whole))).result, (await inForm(true, dataset(whole))).result, order, about);
            }
          } else {
            taken.oneSelect += 1;
            expect(ours.sql, about).toEqual(theirs.sql);
            expect(ours.args, about).toEqual(theirs.args);
          }
        }
      }
      // The comparison compared something, of every kind.
      expect(taken.twoSteps).toBeGreaterThan(ROUNDS * SELECTIONS * 0.3);
      expect(taken.oneSelect).toBeGreaterThan(ROUNDS * SELECTIONS * 0.2);
      expect(taken.restricted).toBeGreaterThan(ROUNDS * 3);
      expect(taken.rows).toBeGreaterThan(ROUNDS * SELECTIONS);
    }, 120_000);

    describe('the named cases', () => {
      const ROWS: Array<[string | null, string, number | null]> = [
        ['i1', 'kg', 1], ['i1', 'box', 2], ['i2', 'kg', 4], ['i3', 'kg', 8], ['i3', 'kg', -8], ['i4', 'kg', null], ['gone', 'kg', 32], [null, 'kg', 64], [null, 'box', 128],
      ];
      beforeAll(async () => {
        await fill({
          [KIND]: [{ id: 'k0', name: 'raw' }, { id: 'k1', name: 'secret kind' }],
          [PLACE]: [],
          [ITEM]: [
            { id: 'i1', code: 'A', size: 1, active: true, kind: 'k0' }, { id: 'i2', code: 'A', size: 2, active: true, kind: 'k1' },
            { id: 'i3', code: null, size: 3, active: true, kind: 'k0' }, { id: 'i4', code: 'secret code', size: 4, active: false, kind: 'k0' },
          ],
          [LEDGER]: ROWS.map(([item, unit, amount], i) => ({ id: `l${i}`, item, unit, amount, place: null, price: 1, stars: 1, ok: true, day: '2024-01-31' })),
          [SHARE]: [],
        });
      });
      const answer = async (selection: Selection, readRules: Record<string, any> = {}) => {
        rules = readRules;
        const ours = await inForm(false, dataset(selection));
        const theirs = await inForm(true, dataset(selection));
        expect(ours.sql.some(twoSteps), 'adds up before it joins').toBe(true);
        expectAlike(ours.result, theirs.result, selection.order, JSON.stringify(selection));
        return ours;
      };
      const cells = (rows: Row[], ...keys: string[]) => rows.map((row) => keys.map((key) => row[key])).sort((a, b) => String(a).localeCompare(String(b)));

      it('two records of one code, an empty lookup, a lookup to no record, an empty code, nothing to add', async () => {
        const { result } = await answer({ dimensions: ['item', 'code'], measures: ['value', 'rows', 'mean'], totals: { groupings: [[], ['code']] } });
        expect(cells(result.drillRawRows.map((raw: Row, i: number) => ({ ...result.rows[i], ...raw })), 'item', 'code', 'value', 'rows', 'mean')).toEqual([
          [null, null, 192, 2, 96], ['gone', null, 32, 1, 32], ['i1', 'A', 3, 2, 1.5], ['i2', 'A', 4, 1, 4],
          ['i3', null, 0, 2, 0], ['i4', 'secret code', 0, 1, null],
        ].sort((a, b) => String(a).localeCompare(String(b))));
        expect(result.totals[0].rows.map((row: Row) => [row.value, row.rows])).toEqual([[231, 9]]);
        // By the code alone the two records of one code are one group.
        const byCode = Object.fromEntries(result.totals[1].rows.map((row: Row) => [String(row.code), row.value]));
        expect(byCode).toMatchObject({ A: 7, 'secret code': 0 });
      });

      it('rows whose every number is zero are left out', async () => {
        const { result } = await answer({ dimensions: ['item', 'code'], measures: ['value'], hideZeroRowsBy: ['item', 'code'] });
        expect(result.rows.map((row: Row) => row.value).sort((a: number, b: number) => a - b)).toEqual([3, 4, 32, 192]);
      });

      it('a reader who may not read a related record gets its restricted group, and nothing of the record', async () => {
        const { result, sql, args } = await answer(
          { dimensions: ['item', 'code', 'kind'], measures: ['value', 'rows'], runtimeFilter: { stars: 1 }, order: { code: 'asc' } },
          { [ITEM]: { active: true }, [KIND]: { name: 'raw' }, [LEDGER]: { unit: 'kg' } },
        );
        const raw = result.drillRawRows.map((row: Row, i: number) => ({ ...result.rows[i], ...row }));
        expect(cells(raw, 'item', 'code', 'kind', 'value', 'rows')).toEqual([
          [null, '(restricted)', '(restricted)', 64, 1], ['gone', '(restricted)', '(restricted)', 32, 1],
          ['i1', 'A', 'raw', 1, 1], ['i2', 'A', '(restricted)', 4, 1], ['i3', null, 'raw', 0, 2], ['i4', '(restricted)', '(restricted)', 0, 1],
        ].sort((a, b) => String(a).localeCompare(String(b))));
        expect(JSON.stringify(result)).not.toContain('secret');
        // The reader's rule for the records counted stands inside, the rules for the joined ones on their joins.
        expect(sql[0]).toMatch(/FROM \(SELECT .* WHERE .*"unit".* GROUP BY "item"\) "os46907_ledger" LEFT JOIN .* AND \(.*"active".*\) LEFT JOIN .* AND \(.*"name".*\) ORDER BY /);
        // Bound in the order the text places them: the bridge renumbers nothing.
        expect(args[0]).toEqual([1, 'kg', expect.anything(), 'raw']);
      });

      it('`/analytics/sql` shows the statement that runs', async () => {
        rules = {};
        const query = { dimensions: ['item', 'code'], measures: ['value', 'kg_value'], order: { value: 'desc' } };
        const { sql } = await inForm(false, cube(query));
        const echo = await service.generateSql({ cube: DATASET.name, ...query } as any, READER as any);
        expect(echo.sql.replace(/\$\d+/g, '?')).toBe(sql[0]);
        expect(twoSteps(echo.sql)).toBe(true);
      });

      it.each<[string, Selection]>([
        ['a related column whose lookup is no dimension', { dimensions: ['code'], measures: ['value'] }],
        ['a second lookup that is no dimension', { dimensions: ['item', 'code', 'place_name'], measures: ['value'] }],
        ['a measure over a related column', { dimensions: ['item', 'code'], measures: ['sizes'] }],
        ['a measure filtered by a related column', { dimensions: ['item', 'code'], measures: ['big'] }],
        ['a measure over an expression, which may read any table', { cube: EXPRESSIONS, dimensions: ['item', 'code'], measures: ['doubled'] }],
        ['a filter on a related column', { dimensions: ['item', 'code'], measures: ['value'], where: { 'item.size': 2 } }],
        ['a page', { dimensions: ['item', 'code'], measures: ['value'], order: { value: 'desc' }, limit: 2 }],
        ['a later page', { dimensions: ['item', 'code'], measures: ['value'], order: { value: 'desc' }, limit: 9, offset: 2 }],
        ['no related column', { dimensions: ['item', 'unit'], measures: ['value'] }],
      ])('%s keeps its one SELECT', async (_name, selection) => {
        rules = {};
        const [ours, theirs] = [await inForm(false, cube(selection)), await inForm(true, cube(selection))];
        expect(ours.sql).toEqual(theirs.sql);
        expect(ours.sql.some(twoSteps)).toBe(false);
        expect(ours.result.rows).toEqual(theirs.result.rows);
      });
    });
  });
}
