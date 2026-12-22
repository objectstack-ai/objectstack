// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#20889] A measure the analytics response declares `number` answers a JS
 * NUMBER on the native-SQL path, on every dialect — the value SQLite and the
 * ObjectQL path already answered.
 *
 * `NativeSQLStrategy` hands its statement to the host's raw-SQL bridge and used
 * to return the client's rows as they came. node-postgres parses `bigint`
 * (`count`, `sum` over an integer column) and `numeric` (`sum` / `avg` over the
 * exact-decimal column, `avg` over an integer column, `min` / `max` over a
 * decimal column) to STRINGS, so on PostgreSQL the same response that declared
 * `{ name: 'row_count', type: 'number' }` carried `row_count: "2"`.
 *
 * ## Measured on the base, through these doors
 *
 * The cube read (`AnalyticsService.query`, what `POST /api/v1/analytics/query`
 * relays verbatim) and the dataset door (`AnalyticsService.queryDataset`), both
 * answered by `NativeSQLStrategy` (one raw statement, no engine aggregate):
 *
 * | measure | SQLite | PostgreSQL 16.13 |
 * |:--|:--|:--|
 * | `count(*)`, `count(note)`, `count_distinct(note)` | `2` | `"2"` |
 * | `sum` / `avg` over `rating` (an integer column) | `7` / `3.5` | `"7"` / `"3.5000000000000000"` |
 * | `sum` / `avg` over `number` (the exact-decimal column) | `500` / `250` | `"500.000000000000000000000000000000"` / `"250.0…"` |
 * | `min(number)`, `max(currency)` | `100`, `20.5` | `"100.0…"`, `"20.500000000000000000000000000000"` |
 * | a dataset's `row_count` | `2` | `"2"` |
 *
 * On PostgreSQL's dataset door one column mixed both types: a measure-scoped
 * `filtered_count` read `"1"` in the groups the statement answered and the
 * number `0` in the group the executor filled.
 *
 * ## What the fix does, and what these pins hold
 *
 * `NativeSQLStrategy.execute` presents each measure column whose declared
 * aggregate function answers a number (`AGGREGATE_ANSWER_KIND`, `@objectstack/
 * core`), and `min` / `max` over a declared numeric column, through the same
 * `presentAsNumber` `driver-sql`'s own `aggregate()` applies (#20335). It is
 * keyed on the measure's declared function, never on whether a value looks
 * numeric: the text dimension below holds numeric-looking text and stays text.
 * [#21044] The `max` over a text column this file used to serve as the
 * second half of that control no longer reaches the presenter: the cube door
 * refuses the pair by the aggregate × field-type table before any statement
 * runs, and the case below now pins that refusal instead.
 *
 * The fixture's values are dyadic fractions and its groups hold 1, 2 or 4 rows,
 * so a JS double holds every sum and average EXACTLY and the expected values
 * are computed from the rows with JS arithmetic and asserted with `toBe`: a
 * string, a boolean or a rounding difference each fail. The precision case
 * holds #20335's one-double policy — a total beyond a double answers the
 * nearest double, equal to SQLite and to the ObjectQL face. The SUM / AVG
 * accumulation of non-dyadic fractions (`0.1 + 0.2`, `11 / 9`) is a different
 * question — what the statement adds, not how its answer is presented — and is
 * pinned beside this file in `native-sql-aggregate-policies.test.ts` (#21042).
 *
 * ## The dialect axis of THIS file
 *
 * The SQLite cell always runs. The PostgreSQL and MySQL cells run where
 * `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` is set and are named skips
 * otherwise. CI provisions both variables for this package in the Temporal
 * Conformance job's step "Run the non-SQL temporal backends under the skewed
 * process zone" (`.github/workflows/ci.yml`), so the live cells are red-capable
 * and run in CI. `@objectstack/core`'s `aggregate-answer.test.ts` pins the
 * presenter itself in CI. A live cell owns its tables, dropped before and after.
 *
 * ## Dimensions
 *
 * The second half of this file holds the same rule for a GROUP KEY: a dimension
 * over a declared numeric column answers a number on every dialect, as
 * `driver-sql`'s `aggregate()` presents its own group keys. mysql2 and
 * node-postgres hand the exact-decimal column back as
 * `"90000.000000000000000000000000000000"`, which a chart printed as its label.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { Cube } from '@objectstack/spec/data';
import type { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { NativeSQLStrategy } from '../strategies/native-sql-strategy.js';
import type { DatasetScopedStrategyContext } from '../strategies/types.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'os20889_measure_ledger';

const LEDGER = {
  name: OBJECT,
  label: 'Measure number presentation ledger',
  fields: {
    category: { name: 'category', type: 'text' as const },
    note: { name: 'note', type: 'text' as const },
    code: { name: 'code', type: 'text' as const },
    stars: { name: 'stars', type: 'rating' as const },
    amount: { name: 'amount', type: 'number' as const },
    price: { name: 'price', type: 'currency' as const },
    frac: { name: 'frac', type: 'number' as const },
  },
};

interface Row {
  id: string;
  category: string;
  note: string;
  code: string;
  stars: number;
  amount: number;
  price: number;
  frac: number;
}

/** Groups of 2, 1 and 4 rows; every value a dyadic fraction. `code` is numeric-looking TEXT. */
const ROWS: readonly Row[] = [
  { id: 'a1', category: 'a', note: 'x', code: '10', stars: 3, amount: 100, price: 10.25, frac: 0.25 },
  { id: 'a2', category: 'a', note: 'y', code: '9', stars: 4, amount: 400, price: 20.5, frac: 0.5 },
  { id: 'b1', category: 'b', note: 'x', code: '42', stars: 5, amount: 900, price: 30.75, frac: 0.125 },
  { id: 'c1', category: 'c', note: 'n0', code: '1', stars: 1, amount: 1, price: 1.5, frac: 0.75 },
  { id: 'c2', category: 'c', note: 'n1', code: '2', stars: 1, amount: 2, price: 2.25, frac: 0.75 },
  { id: 'c3', category: 'c', note: 'n2', code: '3', stars: 2, amount: 4.5, price: 0.75, frac: 0.75 },
  { id: 'c4', category: 'c', note: 'n0', code: '4', stars: 2, amount: 0.5, price: 1, frac: 0.75 },
];

const GROUPS = ['a', 'b', 'c'] as const;

const CUBE: Cube = {
  name: 'os20889_measure_cube',
  title: 'Measure number presentation cube',
  sql: OBJECT,
  public: true,
  measures: {
    row_count: { type: 'count', sql: '*', label: 'Rows' },
    cnt_note: { type: 'count', sql: 'note', label: 'Notes' },
    nd_note: { type: 'count_distinct', sql: 'note', label: 'Distinct notes' },
    sum_stars: { type: 'sum', sql: 'stars', label: 'Stars (integer column)' },
    avg_stars: { type: 'avg', sql: 'stars', label: 'Average stars' },
    sum_amount: { type: 'sum', sql: 'amount', label: 'Amount (exact-decimal column)' },
    avg_amount: { type: 'avg', sql: 'amount', label: 'Average amount' },
    min_amount: { type: 'min', sql: 'amount', label: 'Smallest amount' },
    max_price: { type: 'max', sql: 'price', label: 'Largest price' },
    sum_frac: { type: 'sum', sql: 'frac', label: 'Fractions' },
    avg_frac: { type: 'avg', sql: 'frac', label: 'Average fraction' },
    max_code: { type: 'max', sql: 'code', label: 'Largest code (text)' },
  },
  dimensions: {
    category: { type: 'string', sql: 'category', label: 'Category' },
    code: { type: 'string', sql: 'code', label: 'Code' },
  },
} as Cube;

/** Every measure that answers a number, and the value the rows give it. */
const NUMBER_MEASURES = [
  'row_count', 'cnt_note', 'nd_note',
  'sum_stars', 'avg_stars', 'sum_amount', 'avg_amount',
  'min_amount', 'max_price', 'sum_frac', 'avg_frac',
] as const;
type NumberMeasure = (typeof NUMBER_MEASURES)[number];

const byGroup = (g: string) => ROWS.filter((r) => r.category === g);
const sumOf = (rows: readonly Row[], f: 'stars' | 'amount' | 'frac') => rows.reduce((a, r) => a + r[f], 0);

function expected(g: string): Record<NumberMeasure, number> {
  const rows = byGroup(g);
  return {
    row_count: rows.length,
    cnt_note: rows.length,
    nd_note: new Set(rows.map((r) => r.note)).size,
    sum_stars: sumOf(rows, 'stars'),
    avg_stars: sumOf(rows, 'stars') / rows.length,
    sum_amount: sumOf(rows, 'amount'),
    avg_amount: sumOf(rows, 'amount') / rows.length,
    min_amount: Math.min(...rows.map((r) => r.amount)),
    max_price: Math.max(...rows.map((r) => r.price)),
    sum_frac: sumOf(rows, 'frac'),
    avg_frac: sumOf(rows, 'frac') / rows.length,
  };
}

const DATASET = {
  name: 'os20889_measure_ds',
  label: 'Measure number presentation dataset',
  object: OBJECT,
  dimensions: [{ name: 'category', field: 'category', type: 'string' }],
  measures: [
    { name: 'row_count', aggregate: 'count' },
    { name: 'nd_note', aggregate: 'count_distinct', field: 'note' },
    { name: 'sum_stars', aggregate: 'sum', field: 'stars' },
    { name: 'avg_stars', aggregate: 'avg', field: 'stars' },
    { name: 'sum_amount', aggregate: 'sum', field: 'amount' },
    { name: 'avg_amount', aggregate: 'avg', field: 'amount' },
    { name: 'min_amount', aggregate: 'min', field: 'amount' },
    { name: 'max_price', aggregate: 'max', field: 'price' },
    // Group `c` holds no `x` note: the executor fills that group.
    { name: 'filtered_count', aggregate: 'count', filter: { note: 'x' } },
  ],
};
const DATASET_MEASURES = DATASET.measures.map((m) => m.name);

interface Cell {
  id: 'sqlite' | 'pg' | 'mysql';
  label: string;
  env: string | null;
  config: () => Record<string, unknown> | null;
}

const CELLS: readonly Cell[] = [
  { id: 'sqlite', label: 'sqlite', env: null, config: () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) },
  {
    id: 'pg',
    label: 'live postgres',
    env: 'OS_TEST_POSTGRES_URL',
    config: () => (process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } : null),
  },
  {
    id: 'mysql',
    label: 'live mysql',
    env: 'OS_TEST_MYSQL_URL',
    config: () => (process.env.OS_TEST_MYSQL_URL ? { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } : null),
  },
];

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };

type Answer = Record<string, unknown>;
const byCategory = (rows: readonly Answer[]) => new Map(rows.map((r) => [String(r.category), r]));

for (const cell of CELLS) {
  const config = cell.config();
  describe.skipIf(!config)(
    `[#20889] analytics native SQL — measures declared number answer numbers (${cell.label})${config ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let driver: any;
      let engine: ObjectQL;
      /** Raw-SQL statements and engine aggregates that read THIS object. */
      const reads = { rawSql: 0, aggregate: 0 };
      /** `native`: the plugin's own capabilities. `objectql`: narrowed to the engine-aggregate path. */
      const services: Partial<Record<'native' | 'objectql', AnalyticsService>> = {};

      const dropTable = async () => {
        if (cell.id !== 'sqlite') await driver?.execute(`drop table if exists ${OBJECT}`).catch(() => {});
      };

      /** The cube read on one face, with the strategy that answered it counted. */
      const cubeRead = async (face: 'native' | 'objectql', measures: readonly string[], dimensions: readonly string[]) => {
        const before = { ...reads };
        const res = await services[face]!.query({ cube: CUBE.name, measures: [...measures], dimensions: [...dimensions] } as any);
        return {
          rows: res.rows as Answer[],
          fields: res.fields as Array<{ name: string; type: string }>,
          rawSql: reads.rawSql - before.rawSql,
          aggregate: reads.aggregate - before.aggregate,
        };
      };

      beforeAll(async () => {
        driver = new SqlDriver(config as any);
        await dropTable();
        engine = new ObjectQL({ logger: quiet } as any);
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject(LEDGER as any);
        await engine.syncSchemas();
        // A real `single` install's Default Organization: the system writes below
        // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
        await installDefaultOrganization(engine);
        for (const row of ROWS) await engine.insert(OBJECT, { ...row } as any);

        const realExecute = (engine as any).execute.bind(engine);
        (engine as any).execute = (sql: unknown, opts?: { object?: string }) => {
          if (opts?.object === OBJECT) reads.rawSql += 1;
          return realExecute(sql, opts);
        };
        const realAggregate = engine.aggregate.bind(engine);
        (engine as any).aggregate = (object: string, ...rest: unknown[]) => {
          if (object === OBJECT) reads.aggregate += 1;
          return (realAggregate as any)(object, ...rest);
        };

        // The plugin's own composition over the real engine: both auto-bridges.
        for (const [face, caps] of [
          ['native', undefined],
          ['objectql', () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false })],
        ] as const) {
          const registered: Record<string, unknown> = {};
          await new AnalyticsServicePlugin({ cubes: [CUBE], ...(caps ? { queryCapabilities: caps } : {}) } as any).init({
            getService: (name: string) => (name === 'data' ? engine : registered[name]),
            registerService: (name: string, svc: unknown) => { registered[name] = svc; },
            replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
            hook: () => {},
            logger: quiet,
          } as never);
          services[face] = registered.analytics as AnalyticsService;
        }
      });

      afterAll(async () => {
        await dropTable();
        try { await engine?.destroy(); } catch { /* noop */ }
      });

      it('the cube read: every measure declared number is a number, equal to the rows, and the native strategy answered it', async () => {
        const res = await cubeRead('native', NUMBER_MEASURES, ['category']);
        expect(res.rawSql, 'one raw statement: NativeSQLStrategy answered').toBe(1);
        expect(res.aggregate, 'no engine aggregate').toBe(0);
        for (const m of NUMBER_MEASURES) {
          expect(res.fields.find((f) => f.name === m)?.type, `fields[] declares ${m} number`).toBe('number');
        }
        const answers = byCategory(res.rows);
        expect([...answers.keys()].sort()).toEqual([...GROUPS]);
        for (const g of GROUPS) {
          const a = answers.get(g)!;
          const want = expected(g);
          for (const m of NUMBER_MEASURES) {
            expect(typeof a[m], `${g} ${m} is a number, never ${JSON.stringify(a[m])}`).toBe('number');
            expect(a[m], `${g} ${m}`).toBe(want[m]);
          }
        }
      });

      it('keyed on the declared function, never on the value: a text dimension stays text, and max over a text column is refused before it is read', async () => {
        // [#21044] Flipped, not deleted: this half used to read the column's
        // text back. The aggregate × field-type table refuses `max` over `text`,
        // and the cube door now asks it ahead of the strategy.
        const before = { ...reads };
        const refused = await services.native!.query({ cube: CUBE.name, measures: ['max_code'], dimensions: ['category'] } as any).then(
          () => undefined,
          (e: Error & { code?: string; status?: number }) => e,
        );
        expect(refused?.code, refused?.message).toBe('INVALID_FIELD');
        expect(refused?.status).toBe(400);
        expect(reads.rawSql - before.rawSql, 'no statement ran').toBe(0);

        const byCode = await cubeRead('native', ['row_count'], ['code']);
        expect(byCode.rawSql).toBe(1);
        const groups = byCode.rows.map((r) => [r.code, r.row_count]).sort(([x], [y]) => String(x).localeCompare(String(y)));
        expect(groups).toEqual(
          [...ROWS.map((r) => r.code)].sort((x, y) => x.localeCompare(y)).map((code) => [code, 1]),
        );
      });

      it('the dataset door: row_count and every measure are numbers in every group, the executor-filled group included', async () => {
        const before = { ...reads };
        const res = await services.native!.queryDataset(DATASET as any, { measures: DATASET_MEASURES, dimensions: ['category'] } as any);
        expect(reads.rawSql - before.rawSql, 'NativeSQLStrategy answered').toBeGreaterThanOrEqual(1);
        expect(reads.aggregate - before.aggregate, 'no engine aggregate').toBe(0);
        const answers = byCategory(res.rows as Answer[]);
        expect([...answers.keys()].sort()).toEqual([...GROUPS]);
        for (const g of GROUPS) {
          const a = answers.get(g)!;
          const want = expected(g);
          for (const m of DATASET_MEASURES) {
            expect(typeof a[m], `${g} ${m} is a number, never ${JSON.stringify(a[m])}`).toBe('number');
          }
          for (const m of ['row_count', 'nd_note', 'sum_stars', 'avg_stars', 'sum_amount', 'avg_amount', 'min_amount', 'max_price'] as const) {
            expect(a[m], `${g} ${m}`).toBe(want[m]);
          }
          expect(a.filtered_count, `${g} filtered_count`).toBe(byGroup(g).filter((r) => r.note === 'x').length);
        }
      });

      it('dyadic fractions: the native face and the ObjectQL face answer the same numbers', async () => {
        const native = await cubeRead('native', NUMBER_MEASURES, ['category']);
        const objectql = await cubeRead('objectql', NUMBER_MEASURES, ['category']);
        expect(native.rawSql).toBe(1);
        expect(objectql.rawSql, 'the ObjectQL face ran no raw statement').toBe(0);
        expect(objectql.aggregate, 'the ObjectQL face asked the engine').toBeGreaterThanOrEqual(1);
        const n = byCategory(native.rows);
        const o = byCategory(objectql.rows);
        for (const g of GROUPS) {
          for (const m of NUMBER_MEASURES) expect(n.get(g)![m], `${g} ${m}`).toBe(o.get(g)![m]);
        }
      });

      it('precision policy: a total a double cannot hold answers the nearest double, equal to the ObjectQL face', async () => {
        // Written by SQL, not by the engine: a JS number could not carry these
        // values in the first place. The literals are numeric, so PostgreSQL's
        // exact-decimal column stores them exactly (SQLite's column rounds on write).
        const EXACT = ['9007199254740993', '12345678901234567.123456789'];
        for (const [i, literal] of EXACT.entries()) {
          // The raw row names the install's organization, as the engine's own
          // writes do: a fresh tenant column is NOT NULL (ADR-0131 D1).
          await driver.execute(
            `insert into ${OBJECT} (id, category, amount, organization_id) values ('p${i}', 'p${i}', ${literal}, '${DEFAULT_ORGANIZATION_ID}')`,
          );
        }
        const native = byCategory((await cubeRead('native', ['sum_amount', 'avg_amount', 'min_amount'], ['category'])).rows);
        const objectql = byCategory((await cubeRead('objectql', ['sum_amount', 'avg_amount', 'min_amount'], ['category'])).rows);
        for (const [i, literal] of EXACT.entries()) {
          const a = native.get(`p${i}`)!;
          for (const m of ['sum_amount', 'avg_amount', 'min_amount'] as const) {
            expect(typeof a[m], `${m} over ${literal} is a number, never ${JSON.stringify(a[m])}`).toBe('number');
            expect(a[m], `${m} over ${literal}`).toBe(Number(literal));
            expect(a[m], `${m} over ${literal} equals the ObjectQL face`).toBe(objectql.get(`p${i}`)![m]);
          }
        }
      });
    },
  );
}

// ── Dimensions ───────────────────────────────────────────────────────────────

const DEAL = 'os42840_deal';
const PLAN = 'os42840_plan';

const PLAN_OBJECT = {
  name: PLAN,
  label: 'Number dimension plan',
  tenancy: { enabled: false },
  fields: {
    name: { name: 'name', type: 'text' as const },
    fee: { name: 'fee', type: 'currency' as const },
  },
};

const DEAL_OBJECT = {
  name: DEAL,
  label: 'Number dimension deal',
  tenancy: { enabled: false },
  fields: {
    price: { name: 'price', type: 'currency' as const },
    amount: { name: 'amount', type: 'number' as const },
    share: { name: 'share', type: 'percent' as const },
    stars: { name: 'stars', type: 'rating' as const },
    code: { name: 'code', type: 'text' as const },
    day: { name: 'day', type: 'date' as const },
    seen_at: { name: 'seen_at', type: 'datetime' as const },
    plan: { name: 'plan', type: 'lookup' as const, reference: PLAN },
  },
};

/** Two rows share a price of 90000; `d5` holds nothing but a plan with no fee. */
const DEALS = [
  { id: 'd1', price: 90000, amount: 9, share: 12.5, stars: 3, code: '007', day: '2026-01-02', seen_at: '2026-01-02T03:04:05.000Z', plan: 'p1' },
  { id: 'd2', price: 90000, amount: 10, share: 0.5, stars: 4, code: '7', day: '2026-01-03', seen_at: '2026-01-02T03:04:06.000Z', plan: 'p1' },
  { id: 'd3', price: 100.25, amount: -2.5, share: 100, stars: 5, code: '7.0', day: '2026-01-04', seen_at: '2026-01-02T03:04:07.000Z', plan: 'p2' },
  { id: 'd4', price: 0, amount: 0, share: 0, stars: 1, code: 'x', day: '2026-01-05', seen_at: '2026-01-02T03:04:08.000Z', plan: 'p2' },
  { id: 'd5', plan: 'p3' },
] as const;

/** Every dimension over a numeric column, and the group keys the rows give it. */
const NUMBER_DIMENSIONS: Record<string, { field: string; type?: 'number'; keys: Array<number | null> }> = {
  price: { field: 'price', type: 'number', keys: [0, 100.25, 90000, null] },
  // The author left `type` out: the column is numeric all the same.
  price_untyped: { field: 'price', keys: [0, 100.25, 90000, null] },
  amount: { field: 'amount', type: 'number', keys: [-2.5, 0, 9, 10, null] },
  share: { field: 'share', type: 'number', keys: [0, 0.5, 12.5, 100, null] },
  stars: { field: 'stars', type: 'number', keys: [1, 3, 4, 5, null] },
  // A column of a joined object.
  plan_fee: { field: 'plan.fee', type: 'number', keys: [19.5, 250, null] },
};

/** Every dimension that is not one, and the keys that must come back untouched. */
const OTHER_DIMENSIONS: Record<string, { field: string; type?: string; keys: Array<string | null> }> = {
  code: { field: 'code', type: 'string', keys: ['007', '7', '7.0', 'x', null] },
  // Declared `number` over a TEXT column: the column is text, and stays text.
  code_number: { field: 'code', type: 'number', keys: ['007', '7', '7.0', 'x', null] },
  day_text: { field: 'day', type: 'string', keys: ['2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05', null] },
  seen_text: {
    field: 'seen_at',
    type: 'string',
    keys: ['2026-01-02T03:04:05.000Z', '2026-01-02T03:04:06.000Z', '2026-01-02T03:04:07.000Z', '2026-01-02T03:04:08.000Z', null],
  },
};

const DEAL_DATASET = {
  name: 'os42840_deals',
  label: 'Number dimension dataset',
  object: DEAL,
  include: ['plan'],
  dimensions: Object.entries({ ...NUMBER_DIMENSIONS, ...OTHER_DIMENSIONS }).map(([name, d]) => ({
    name,
    field: d.field,
    ...(d.type ? { type: d.type } : {}),
  })),
  measures: [
    { name: 'row_count', aggregate: 'count' },
    { name: 'starred', aggregate: 'count', filter: { stars: { $gte: 4 } } },
  ],
};

/** The keys as a set, in one order for every dialect: numbers, then text, then null. */
const sortedKeys = (keys: readonly unknown[]) =>
  [...keys].sort((a, b) => {
    if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a) < String(b) ? -1 : 1;
  });

for (const cell of CELLS) {
  const config = cell.config();
  describe.skipIf(!config)(
    `[#42840] analytics native SQL — dimensions over a numeric column answer numbers (${cell.label})${config ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let driver: any;
      let engine: ObjectQL;
      let rawSql = 0;
      const services: Partial<Record<'native' | 'objectql', AnalyticsService>> = {};

      const dropTables = async () => {
        if (cell.id === 'sqlite') return;
        for (const table of [DEAL, PLAN]) await driver?.execute(`drop table if exists ${table}`).catch(() => {});
      };

      /** The dataset door on one face, as JSON carries it; the native face must have answered it in raw SQL. */
      const read = async (face: 'native' | 'objectql', selection: Record<string, unknown>) => {
        const before = rawSql;
        const res = await services[face]!.queryDataset(DEAL_DATASET as any, selection as any);
        if (face === 'native') expect(rawSql - before, 'NativeSQLStrategy answered').toBeGreaterThanOrEqual(1);
        else expect(rawSql - before, 'the ObjectQL face ran no raw statement').toBe(0);
        return JSON.parse(JSON.stringify(res)) as { rows: Answer[]; fields: Array<{ name: string; type: string }>; drillRawRows?: Answer[] };
      };

      beforeAll(async () => {
        driver = new SqlDriver(config as any);
        await dropTables();
        engine = new ObjectQL({ logger: quiet } as any);
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject(PLAN_OBJECT as any);
        engine.registry.registerObject(DEAL_OBJECT as any);
        await engine.syncSchemas();
        await engine.insert(PLAN, { id: 'p1', name: 'Large', fee: 250 } as any);
        await engine.insert(PLAN, { id: 'p2', name: 'Small', fee: 19.5 } as any);
        await engine.insert(PLAN, { id: 'p3', name: 'Free' } as any);
        for (const row of DEALS) await engine.insert(DEAL, { ...row } as any);

        const realExecute = (engine as any).execute.bind(engine);
        (engine as any).execute = (sql: unknown, opts?: { object?: string }) => {
          if (opts?.object === DEAL) rawSql += 1;
          return realExecute(sql, opts);
        };
        for (const [face, caps] of [
          ['native', undefined],
          ['objectql', () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false })],
        ] as const) {
          const registered: Record<string, unknown> = {};
          await new AnalyticsServicePlugin((caps ? { queryCapabilities: caps } : {}) as any).init({
            getService: (name: string) => (name === 'data' ? engine : registered[name]),
            registerService: (name: string, svc: unknown) => { registered[name] = svc; },
            replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
            hook: () => {},
            logger: quiet,
          } as never);
          services[face] = registered.analytics as AnalyticsService;
        }
      });

      afterAll(async () => {
        await dropTables();
        try { await engine?.destroy(); } catch { /* noop */ }
      });

      it.each(Object.keys(NUMBER_DIMENSIONS))('%s: every group key is a number (or null), equal to the ObjectQL face', async (name) => {
        const selection = { dimensions: [name], measures: ['row_count'] };
        const native = await read('native', selection);
        expect(sortedKeys(native.rows.map((r) => r[name]))).toEqual(NUMBER_DIMENSIONS[name].keys);
        const objectql = await read('objectql', selection);
        expect(sortedKeys(objectql.rows.map((r) => r[name]))).toEqual(NUMBER_DIMENSIONS[name].keys);
      });

      it.each(Object.keys(OTHER_DIMENSIONS))('%s: a text, date or datetime column comes back as it did', async (name) => {
        const selection = { dimensions: [name], measures: ['row_count'] };
        const native = await read('native', selection);
        expect(sortedKeys(native.rows.map((r) => r[name]))).toEqual(OTHER_DIMENSIONS[name].keys);
      });

      it('sorts and pages by value: 9 before 10, the largest price first', async () => {
        const asc = await read('native', { dimensions: ['amount'], measures: ['row_count'], order: { amount: 'asc' } });
        expect(asc.rows.map((r) => r.amount)).toEqual([-2.5, 0, 9, 10, null]);
        const top = await read('native', { dimensions: ['price'], measures: ['row_count'], order: { price: 'desc' }, limit: 2 });
        expect(top.rows.map((r) => [r.price, r.row_count])).toEqual([[90000, 2], [100.25, 1]]);
      });

      it('a measure read by its own statement lands on the same group', async () => {
        const res = await read('native', { dimensions: ['price'], measures: ['row_count', 'starred'] });
        const byPrice = new Map(res.rows.map((r) => [r.price, [r.row_count, r.starred]]));
        expect(byPrice).toEqual(new Map<unknown, unknown>([[90000, [2, 1]], [100.25, [1, 1]], [0, [1, 0]], [null, [1, 0]]]));
      });

      it('the answered key and its drill value select that group when they are filtered on', async () => {
        const res = await read('native', { dimensions: ['price'], measures: ['row_count'], order: { price: 'desc' } });
        expect(res.drillRawRows?.map((r) => r.price)).toEqual([90000, 100.25, 0, null]);
        for (const [i, row] of res.rows.slice(0, 3).entries()) {
          for (const value of [row.price, res.drillRawRows![i].price]) {
            const one = await read('native', { dimensions: ['price'], measures: ['row_count'], runtimeFilter: { price: value } });
            expect(one.rows).toEqual([{ price: row.price, row_count: row.row_count }]);
            expect(await engine.count(DEAL, { where: { price: value as number } })).toBe(row.row_count);
          }
        }
      });

      it('precision policy: a key a double cannot hold answers the nearest double, as a measure and the ObjectQL face do', async () => {
        // Written by SQL: a JS number could not carry the value in the first place.
        await driver.execute(`insert into ${DEAL} (id, amount) values ('big', 9007199254740993)`);
        try {
          const selection = { dimensions: ['amount'], measures: ['row_count'], order: { amount: 'desc' }, limit: 1 };
          const want = [{ amount: Number('9007199254740993'), row_count: 1 }];
          expect((await read('native', selection)).rows).toEqual(want);
          expect((await read('objectql', selection)).rows).toEqual(want);
        } finally {
          await driver.execute(`delete from ${DEAL} where id = 'big'`);
        }
      });
    },
  );
}

describe('[#42840] a host that cannot name the column: the declared dimension type decides', () => {
  const cube = {
    name: 'os42840_expression',
    title: 'Expression dimension',
    sql: DEAL,
    public: true,
    measures: { row_count: { type: 'count', sql: '*', label: 'Rows' } },
    dimensions: {
      net: { type: 'number', sql: 'price - amount', label: 'Net' },
      code: { type: 'string', sql: 'code', label: 'Code' },
    },
  } as unknown as Cube;

  it('presents a dimension declared number and leaves a string one', async () => {
    const ctx = {
      getCube: () => cube,
      queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }),
      sqlDialect: () => 'mysql',
      executeRawSql: async () => [{ net: '12.500000', code: '12.500000', row_count: 1 }],
    } as unknown as DatasetScopedStrategyContext;
    const res = await new NativeSQLStrategy().execute(
      { cube: cube.name, dimensions: ['net', 'code'], measures: ['row_count'] } as any,
      ctx,
    );
    expect(res.rows).toEqual([{ net: 12.5, code: '12.500000', row_count: 1 }]);
  });
});
