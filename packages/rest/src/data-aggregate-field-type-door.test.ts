// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#20914] At the public door — `POST /api/v1/data/:object/query` over a real
 * `SqlDriver` — an aggregation whose (function, declared field type) pair the
 * aggregate × field-type table refuses answers `400 INVALID_FIELD` in the
 * engine's words, naming the position, the function, the field, its
 * declaration and the types the function accepts, before any read; and the
 * pairs the table accepts are served by the driver unchanged.
 *
 * Measured on the base (`origin/main` `dfe5a0863`) through `engine.aggregate`:
 *
 * | query | InMemoryDriver | SQLite | PostgreSQL 16 |
 * |:--|:--|:--|:--|
 * | `max` / `min` over a `json` field | 200, a document | 200, a string | 500 `DATABASE_ERROR` (`function max(json) does not exist`) |
 * | `max` / `min` over a `tags` field, a `select` or `lookup` with `multiple: true` | 200, an array | 200, a serialized array | 500 `DATABASE_ERROR` |
 * | `avg` over a `datetime` field | 200, `null` | 200, `2026` | 500 `DATABASE_ERROR` |
 * | `max` over a `number`, `min` over a `datetime`, `avg` over a `percent`, `max` over a `boolean` (the controls) | one answer | the same | the same |
 *
 * …and the `sum` row, which one landing held back for triage's census answer
 * and the next released, measured on `origin/main` `2821e9f15`:
 *
 * | query | InMemoryDriver | SQLite | PostgreSQL 16 |
 * |:--|:--|:--|:--|
 * | `sum` over a `json`, `text`, `select` or `tags` field | 200, `0` | 200, `0` | 500 `DATABASE_ERROR` (`function sum(json) does not exist`, `sum(text)`, `sum(character varying)`) |
 * | `sum` over a `formula` field | 200, `0` | 400 `INVALID_FIELD`, the driver's words (no column) | the same |
 * | `sum` over a `number`, `currency` or `boolean` (the controls) | one answer | the same | the same |
 *
 * The refusals sit in the engine, in front of every driver, so one verdict
 * holds on each cell. InMemoryDriver's row is `@objectstack/objectql`'s
 * `engine-aggregate-field-type-door.test.ts` by construction (the door answers
 * before a driver is resolved); this package does not depend on the in-memory
 * driver, and that driver's test consumers are a ruled, closed census
 * (`check:driver-memory-census`).
 *
 * ## The dialect axis of THIS file
 *
 * The SQLite cell always runs. The PostgreSQL and MySQL cells run where
 * `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and are a named skip
 * otherwise. CI sets both. Each live cell owns its tables, dropped before and
 * after.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { VIRTUAL_FIELD_AGGREGATE_REMEDY, type EngineAggregateOptions } from '@objectstack/spec/data';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'rest_aggregate_type_20914';
const TARGET = 'rest_aggregate_type_target_20914';

const OPTIONS = [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }];

const LEDGER = {
  name: OBJECT,
  label: 'Ledger 20914',
  fields: {
    title: { name: 'title', type: 'text' as const },
    amount: { name: 'amount', type: 'number' as const },
    price: { name: 'price', type: 'currency' as const },
    pct: { name: 'pct', type: 'percent' as const },
    due: { name: 'due', type: 'datetime' as const },
    flag: { name: 'flag', type: 'boolean' as const },
    status: { name: 'status', type: 'select' as const, options: OPTIONS },
    meta: { name: 'meta', type: 'json' as const },
    labels: { name: 'labels', type: 'tags' as const },
    picks: { name: 'picks', type: 'select' as const, multiple: true, options: OPTIONS },
    owners: { name: 'owners', type: 'lookup' as const, multiple: true, reference: TARGET },
    expected: { name: 'expected', type: 'formula' as const, expression: 'record.amount * 2' },
  },
};

const TARGET_OBJECT = { name: TARGET, label: 'Target 20914', fields: { name: { name: 'name', type: 'text' as const } } };

const ROWS = [
  { id: 'd1', title: 'x', amount: 1, price: 10, pct: 10, due: '2026-01-01T00:00:00.000Z', flag: true, status: 'a', meta: { a: 1 }, labels: ['p', 'q'], picks: ['a'], owners: ['t1'] },
  { id: 'd2', title: 'x', amount: 2, price: 20, pct: 20, due: '2026-02-01T00:00:00.000Z', flag: false, status: 'b', meta: { b: 1 }, labels: ['p'], picks: ['a', 'b'], owners: ['t1', 't2'] },
  { id: 'd3', title: 'y', amount: 3, price: 30, pct: 30, due: '2026-03-01T00:00:00.000Z', flag: true, status: 'a', meta: { a: 2 }, labels: ['q'], picks: ['b'], owners: ['t2'] },
];

const agg = (fn: string, field: string, alias = 'v'): EngineAggregateOptions['aggregations'] =>
  [{ function: fn, field, alias }] as EngineAggregateOptions['aggregations'];

/** The route the refusal names for min / max — asserted on the REST body, so it must land inside the door's 500-character bound. */
const MIN_MAX_ROUTE = 'accepts a field of type number, currency, percent, rating, slider, progress, summary, '
  + 'date, datetime, time, boolean or toggle: aggregate a field of one of those types, or count the rows with count.';

/** The route the refusal names for sum, read off the table's `sum` row — inside the same 500-character bound. */
const SUM_ROUTE = 'sum accepts a field of type number, currency, rating, slider, progress, summary, boolean or toggle: '
  + 'aggregate a field of one of those types, or count the rows with count.';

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

function createMockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

function makeRes() {
  const res: any = {
    write: () => true, end: () => {},
    header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

for (const cell of CELLS) {
  const config = cell.config();
  describe.skipIf(!config)(
    `[#20914] an aggregation the aggregate × field-type table refuses, at the public door — ${cell.label}${config ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let engine: ObjectQL;
      let driver: any;
      const reads = { n: 0 };
      let query: (body: Record<string, unknown>) => Promise<{ status: number; body: any }>;

      const dropTables = async () => {
        if (cell.id === 'sqlite') return;
        for (const t of [OBJECT, TARGET]) await driver?.execute(`drop table if exists ${t}`).catch(() => {});
      };

      beforeAll(async () => {
        driver = new SqlDriver(config as any);
        await dropTables();
        engine = new ObjectQL();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject(TARGET_OBJECT as any);
        engine.registry.registerObject(LEDGER as any);
        await engine.syncSchemas();
        // A real `single` install's Default Organization: the system writes below
        // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
        await installDefaultOrganization(engine);
        for (const id of ['t1', 't2']) await engine.insert(TARGET, { id, name: id } as any);
        for (const row of ROWS) await engine.insert(OBJECT, { ...row } as any);

        // Reads of THIS object — the protocol's own metadata traffic is not the question.
        for (const verb of ['find', 'findOne', 'count', 'aggregate'] as const) {
          const real = driver[verb].bind(driver);
          driver[verb] = (o: string, ...rest: unknown[]) => { if (o === OBJECT) reads.n += 1; return real(o, ...rest); };
        }

        const protocol = new ObjectStackProtocolImplementation(engine as any);
        const rest = new RestServer(createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
        (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
        rest.registerRoutes();
        const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/query');
        expect(route).toBeDefined();
        query = async (body) => {
          const res = makeRes();
          // What the wire carries: JSON.
          await route!.handler({ params: { object: OBJECT }, body: JSON.parse(JSON.stringify(body)), query: {}, headers: {} } as any, res);
          return { status: res._status ?? 200, body: res._json };
        };
      });

      afterAll(async () => {
        await dropTables();
        try { await engine?.destroy(); } catch { /* noop */ }
      });

      it('max / min over a json field, a tags field and a select or lookup with multiple: true answer 400 INVALID_FIELD in the engine\'s words, naming the function, the field, its declaration and the accepted types — no read', async () => {
        const before = reads.n;
        const cases: ReadonlyArray<readonly ['min' | 'max', string, string]> = [
          ['max', 'meta', 'json field — a structured-JSON value'],
          ['min', 'meta', 'json field — a structured-JSON value'],
          ['max', 'labels', 'tags field — a multi-value field'],
          ['min', 'labels', 'tags field — a multi-value field'],
          ['max', 'picks', 'select field with multiple: true — a multi-value field'],
          ['max', 'owners', 'lookup field with multiple: true — a multi-value field'],
        ];
        for (const [fn, field, declared] of cases) {
          const label = `${fn}(${field})`;
          const res = await query({ aggregations: agg(fn, field) });
          expect(res.status, `${label}: ${JSON.stringify(res.body)}`).toBe(400);
          expect(res.body.code, label).toBe('INVALID_FIELD');
          expect(res.body.error, label).toContain(
            `aggregations[0].field takes the ${fn} of '${field}', a declared ${declared}, which the engine does not take the ${fn} of. The query was NOT run.`,
          );
          expect(res.body.error, label).toContain(`${fn} ${MIN_MAX_ROUTE}`);
          const err = await engine.aggregate(OBJECT, { aggregations: agg(fn, field) }).then(() => null, (e: any) => e);
          expect({ code: err?.code, status: err?.status }, `engine.aggregate, ${label}`).toEqual({ code: 'INVALID_FIELD', status: 400 });
        }
        expect(reads.n - before, 'no read of the object — every refusal precedes the driver').toBe(0);
      });

      it('max over a multi-valued lookup under groupBy title, and avg over a datetime, answer 400 INVALID_FIELD at aggregations[0].field — no read', async () => {
        const before = reads.n;
        const grouped = await query({ groupBy: ['title'], aggregations: agg('max', 'owners', 'm') });
        expect(grouped.status, JSON.stringify(grouped.body)).toBe(400);
        expect(grouped.body.code).toBe('INVALID_FIELD');
        expect(grouped.body.error).toContain("aggregations[0].field takes the max of 'owners', a declared lookup field with multiple: true — a multi-value field");
        const averaged = await query({ aggregations: agg('avg', 'due') });
        expect(averaged.status, JSON.stringify(averaged.body)).toBe(400);
        expect(averaged.body.code).toBe('INVALID_FIELD');
        expect(averaged.body.error).toContain("aggregations[0].field averages 'due', a declared datetime field, which the engine does not average. The query was NOT run.");
        expect(averaged.body.error).toContain('avg accepts a field of type number, currency, percent, rating, slider, progress, summary, boolean or toggle');
        expect(reads.n - before, 'no read of the object').toBe(0);
      });

      it('sum over a json, text, select, tags and formula field answers 400 INVALID_FIELD in the engine\'s words, naming the types sum accepts — the formula the virtual-field remedy instead — no read', async () => {
        // The row one landing held for the census, released: these pairs
        // reached the driver then (0 on SQLite, a 500 on PostgreSQL; a formula
        // the driver's own "no column" 400). A formula stores no value, so its
        // route is the spec's remedy sentence, never the count fallback.
        const before = reads.n;
        const cases: ReadonlyArray<readonly [string, string, string]> = [
          ['meta', 'json field — a structured-JSON value', SUM_ROUTE],
          ['title', 'text field', SUM_ROUTE],
          ['status', 'select field', SUM_ROUTE],
          ['labels', 'tags field — a multi-value field', SUM_ROUTE],
          ['expected', 'formula field', VIRTUAL_FIELD_AGGREGATE_REMEDY],
        ];
        for (const [field, declared, route] of cases) {
          const label = `sum(${field})`;
          const res = await query({ aggregations: agg('sum', field) });
          expect(res.status, `${label}: ${JSON.stringify(res.body)}`).toBe(400);
          expect(res.body.code, label).toBe('INVALID_FIELD');
          expect(res.body.error, label).toContain(
            `aggregations[0].field sums '${field}', a declared ${declared}, which the engine does not sum. The query was NOT run.`,
          );
          expect(res.body.error, label).toContain(route);
          const err = await engine.aggregate(OBJECT, { aggregations: agg('sum', field) }).then(() => null, (e: any) => e);
          expect({ code: err?.code, status: err?.status }, `engine.aggregate, ${label}`).toEqual({ code: 'INVALID_FIELD', status: 400 });
        }
        expect(reads.n - before, 'no read of the object — every refusal precedes the driver').toBe(0);
      });

      it('CONTROL a pair the table accepts is served unchanged, from the driver', async () => {
        const before = reads.n;
        const answers: Record<string, unknown> = {};
        const shapes: ReadonlyArray<readonly [string, string, string]> = [
          ['max', 'amount', 'max amount'],
          ['avg', 'pct', 'avg pct'],
          ['sum', 'amount', 'sum amount'],
          ['sum', 'price', 'sum price'],
          ['sum', 'flag', 'sum flag'],
          ['max', 'flag', 'max flag'],
          ['min', 'due', 'min due'],
        ];
        for (const [fn, field, label] of shapes) {
          const res = await query({ aggregations: agg(fn, field) });
          expect(res.status, `${label}: ${JSON.stringify(res.body)}`).toBe(200);
          answers[label] = res.body.records[0].v;
        }
        expect({
          'max amount': Number(answers['max amount']),
          'avg pct': Number(answers['avg pct']),
          'sum amount': Number(answers['sum amount']),
          'sum price': Number(answers['sum price']),
          'sum flag': Number(answers['sum flag']),
          'max flag': Number(answers['max flag']),
        }).toEqual({ 'max amount': 3, 'avg pct': 20, 'sum amount': 6, 'sum price': 60, 'sum flag': 2, 'max flag': 1 });
        expect(new Date(answers['min due'] as string).toISOString()).toBe('2026-01-01T00:00:00.000Z');
        expect(reads.n - before, 'the driver was asked, once per query').toBe(shapes.length);
      });
    },
  );
}

/**
 * [#47142] `orderBy` on a grouped query orders the groups, before `limit` cuts
 * them, through the same door. Before, the door dropped a key naming a field of
 * the object (200, one order whatever was asked, and with `limit` the wrong
 * groups kept) and refused an aggregation's alias.
 */
const DEALS = 'rest_grouped_order_47142';

const DEAL_OBJECT = {
  name: DEALS,
  label: 'Deal 47142',
  fields: {
    region: { name: 'region', type: 'text' as const },
    // Declared in an order that is not its codes' own.
    stage: { name: 'stage', type: 'select' as const, options: ['planned', 'active', 'done'].map((value) => ({ value, label: value })) },
    amount: { name: 'amount', type: 'number' as const },
    budget: { name: 'budget', type: 'number' as const },
    closed_on: { name: 'closed_on', type: 'date' as const },
    quiet: { name: 'quiet', type: 'text' as const, sortable: false },
    secret_note: { name: 'secret_note', type: 'text' as const, internal: true },
  },
};

/** `sum(amount)`: north 60, south 50, east 7, west nothing (served as 0), no region 20. */
const DEAL_ROWS = [
  { id: 'g1', region: 'north', stage: 'planned', amount: 10, budget: 1, closed_on: '2026-01-05', quiet: 'q1' },
  { id: 'g2', region: 'north', stage: 'done', amount: 50, budget: 1, closed_on: '2026-02-05', quiet: 'q1' },
  { id: 'g3', region: 'south', stage: 'active', amount: 50, budget: 2, closed_on: '2026-02-06', quiet: 'q2' },
  { id: 'g4', region: 'east', stage: 'done', amount: 7, budget: 3, closed_on: '2026-03-05', quiet: 'q2' },
  { id: 'g5', region: 'west', stage: 'planned', amount: null, budget: 4, closed_on: '2026-03-06', quiet: 'q2' },
  { id: 'g6', region: null, stage: null, amount: 20, budget: 5, closed_on: null, quiet: null },
];

for (const cell of CELLS) {
  const config = cell.config();
  describe.skipIf(!config)(
    `[#47142] a grouped query's orderBy orders its groups, at the public door — ${cell.label}${config ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let engine: ObjectQL;
      let driver: any;
      const reads = { n: 0 };
      let post: (body: Record<string, unknown>, context?: Record<string, unknown>) => Promise<{ status: number; body: any }>;

      const dropTable = () => (cell.id === 'sqlite' ? undefined : driver?.execute(`drop table if exists ${DEALS}`).catch(() => {}));
      const byRegion = { groupBy: ['region'], aggregations: [{ function: 'sum', field: 'amount', alias: 'total' }, { function: 'count', alias: 'n' }] };
      const byStage = { groupBy: ['stage'], aggregations: [{ function: 'count', alias: 'n' }] };
      const column = (res: { status: number; body: any }, name: string) => {
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        return res.body.records.map((r: any) => r[name]);
      };
      const refused = async (body: Record<string, unknown>, code: string, context?: Record<string, unknown>) => {
        const before = reads.n;
        const res = await post(body, context);
        expect({ status: res.status, code: res.body?.code }, JSON.stringify([body, res.body])).toEqual({ status: 400, code });
        expect(reads.n - before, 'no read of the object').toBe(0);
        return res.body;
      };

      beforeAll(async () => {
        driver = new SqlDriver(config as any);
        await dropTable();
        engine = new ObjectQL();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject(DEAL_OBJECT as any);
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        for (const row of DEAL_ROWS) await engine.insert(DEALS, { ...row } as any);
        // A code the options no longer list, as an old row holds one: under the engine, which would refuse it.
        await engine.insert(DEALS, { id: 'g7', region: 'south', stage: 'active', amount: 0, budget: 2, closed_on: '2026-02-07', quiet: 'q2' } as any);
        await driver.execute(`update ${DEALS} set stage = 'archived' where id = 'g7'`);
        for (const verb of ['find', 'findOne', 'count', 'aggregate'] as const) {
          const real = driver[verb].bind(driver);
          driver[verb] = (o: string, ...rest: unknown[]) => { if (o === DEALS) reads.n += 1; return real(o, ...rest); };
        }
        const protocol = new ObjectStackProtocolImplementation(engine as any);
        const rest = new RestServer(createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
        let caller: Record<string, unknown> = {};
        (rest as any).resolveExecCtx = async () => ({ userId: 'test-user', ...caller });
        rest.registerRoutes();
        const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/query');
        post = async (body, context = {}) => {
          const res = makeRes();
          caller = context;
          await route!.handler({ params: { object: DEALS }, body: JSON.parse(JSON.stringify(body)), query: {}, headers: {} } as any, res);
          return { status: res._status ?? 200, body: res._json };
        };
      });

      afterAll(async () => {
        await dropTable();
        try { await engine?.destroy(); } catch { /* noop */ }
      });

      it('by a grouped field, ascending and descending, the group with no value last in both', async () => {
        expect(column(await post({ ...byRegion, orderBy: [{ field: 'region', order: 'asc' }] }), 'region')).toEqual(['east', 'north', 'south', 'west', null]);
        expect(column(await post({ ...byRegion, orderBy: [{ field: 'region', order: 'desc' }] }), 'region')).toEqual(['west', 'south', 'north', 'east', null]);
      });

      it('by an aggregation alias, a sum over nothing as the 0 it is served as; equal groups follow the next key', async () => {
        expect(column(await post({ ...byRegion, orderBy: [{ field: 'total', order: 'desc' }] }), 'total')).toEqual([60, 50, 20, 7, 0]);
        expect(column(await post({ ...byRegion, orderBy: [{ field: 'total', order: 'asc' }] }), 'region')).toEqual(['west', 'east', null, 'south', 'north']);
        expect(column(await post({ ...byRegion, orderBy: [{ field: 'n', order: 'desc' }, { field: 'region', order: 'desc' }] }), 'region'))
          .toEqual(['south', 'north', 'west', 'east', null]);
        // A column named again changes nothing, as in a list of records.
        expect(column(await post({ ...byRegion, orderBy: [{ field: 'region', order: 'desc' }, { field: 'region', order: 'asc' }] }), 'region'))
          .toEqual(['west', 'south', 'north', 'east', null]);
      });

      it('`limit` keeps the first groups of that order, and `total` counts every group', async () => {
        for (const [field, order, region] of [['region', 'asc', 'east'], ['region', 'desc', 'west'], ['total', 'desc', 'north'], ['total', 'asc', 'west']] as const) {
          const res = await post({ ...byRegion, orderBy: [{ field, order }], limit: 1 });
          expect(column(res, 'region'), `${field} ${order}`).toEqual([region]);
          expect({ total: res.body.total, hasMore: res.body.hasMore }).toEqual({ total: 5, hasMore: true });
        }
        const whole = await post({ ...byRegion, orderBy: [{ field: 'region', order: 'asc' }], limit: 5 });
        expect({ total: whole.body.total, hasMore: whole.body.hasMore }).toEqual({ total: 5, hasMore: false });
        expect(Object.keys(whole.body.records[0]).sort()).toEqual(['n', 'region', 'total']);
      });

      it('a select groups in the order its options are declared, as a list of records sorts, a code no option lists and then no value last', async () => {
        for (const [order, stages] of [['asc', ['planned', 'active', 'done', 'archived', null]], ['desc', ['done', 'active', 'planned', 'archived', null]]] as const) {
          expect(column(await post({ ...byStage, orderBy: [{ field: 'stage', order }] }), 'stage')).toEqual(stages);
          const list = column(await post({ orderBy: [{ field: 'stage', order }] }), 'stage');
          expect([...new Set(list)], 'the list of records').toEqual(stages);
          expect(column(await post({ groupBy: [{ field: 'stage', alias: 's' }], aggregations: byStage.aggregations, orderBy: [{ field: 's', order }], limit: 1 }), 's')).toEqual([stages[0]]);
        }
      });

      it('by a date bucket the database computes, and by the one row of an aggregate with no groupBy', async () => {
        const months = { groupBy: [{ field: 'closed_on', dateGranularity: 'month', alias: 'month' }], aggregations: byStage.aggregations };
        expect(column(await post({ ...months, orderBy: [{ field: 'month', order: 'desc' }] }), 'month')).toEqual(['2026-03', '2026-02', '2026-01', null]);
        expect(column(await post({ aggregations: byStage.aggregations, orderBy: [{ field: 'n', order: 'desc' }] }), 'n')).toEqual([7]);
      });

      it('a name that is no column of the row answers 400 INVALID_SORT naming the columns, before any read', async () => {
        const body = await refused({ ...byRegion, orderBy: [{ field: 'budget', order: 'desc' }] }, 'INVALID_SORT');
        expect(body.error).toContain("'budget'");
        expect(body.error).toContain('region, total, n');
        await refused({ ...byRegion, orderBy: [{ field: 'nope', order: 'asc' }] }, 'INVALID_SORT');
        await refused({ groupBy: [{ field: 'region', alias: 'r' }], orderBy: [{ field: 'region', order: 'asc' }] }, 'INVALID_SORT');
      });

      it('a field the object does not offer for sorting, or withholds, is refused grouped as it is in a list', async () => {
        await refused({ groupBy: ['quiet'], orderBy: [{ field: 'quiet', order: 'asc' }] }, 'INVALID_SORT');
        await refused({ groupBy: [{ field: 'quiet', alias: 'q' }], orderBy: [{ field: 'q', order: 'asc' }] }, 'INVALID_SORT');
        for (const orderBy of [undefined, [{ field: 'secret_note', order: 'asc' }]]) {
          const res = await post({ groupBy: ['secret_note'], orderBy });
          expect(res.status, JSON.stringify(res.body)).toBe(400);
        }
        // An alias spelled like a withheld field reads the field it computes over, not that one.
        expect(column(await post({ groupBy: ['region'], aggregations: [{ function: 'count', alias: 'secret_note' }], orderBy: [{ field: 'secret_note', order: 'desc' }], limit: 1 }), 'secret_note')).toEqual([2]);
      });

      it('what no statement orders is refused with its reason, before any read; without orderBy it is answered as before', async () => {
        for (const [having, regions] of [[{ region: 'north' }, ['north']], [{ region: { $icontains: 'TH' } }, ['north', 'south']]] as const) {
          const error = (await refused({ ...byRegion, having, orderBy: [{ field: 'total', order: 'desc' }] }, 'INVALID_QUERY')).error;
          expect(error).toMatch(/`having`.*'region'.*`where`/);
          expect(column(await post({ ...byRegion, having }), 'region').sort()).toEqual(regions);
        }
        // A bucket in the caller's own zone: the database's on PostgreSQL, the application's elsewhere.
        const months = { groupBy: [{ field: 'closed_on', dateGranularity: 'month' }], aggregations: byStage.aggregations };
        const sorted = { ...months, orderBy: [{ field: 'closed_on', order: 'desc' }] };
        const zone = { timezone: 'Asia/Shanghai' };
        if (cell.id === 'pg') expect(column(await post(sorted, zone), 'closed_on')).toEqual(['2026-03', '2026-02', '2026-01', null]);
        else expect((await refused(sorted, 'INVALID_QUERY', zone)).error).toContain('timezone');
        expect(column(await post(months, zone), 'n').sort()).toEqual([1, 1, 2, 3]);
      });

      it('the read limits hold for the ordered groups: a default page cuts them, a row budget refuses more than it allows', async () => {
        const sorted = { ...byRegion, orderBy: [{ field: 'region', order: 'desc' }] };
        try {
          process.env.OS_DATA_MAX_PAGE_SIZE = '2';
          const page = await post(sorted);
          expect(column(page, 'region')).toEqual(['west', 'south']);
          expect({ total: page.body.total, hasMore: page.body.hasMore }).toEqual({ total: 5, hasMore: true });
          await refused({ ...sorted, limit: 3 }, 'MAX_RECORDS_EXCEEDED');
          delete process.env.OS_DATA_MAX_PAGE_SIZE;
          process.env.OS_DATA_QUERY_ROW_BUDGET = '4';
          const over = await post(sorted);
          const unordered = await post(byRegion);
          expect({ status: over.status, code: over.body.code }).toEqual({ status: unordered.status, code: unordered.body.code });
          expect(over.body.code).toBe('QUERY_ROW_BUDGET_EXCEEDED');
          process.env.OS_DATA_QUERY_ROW_BUDGET = '5';
          expect(column(await post(sorted), 'region')).toHaveLength(5);
        } finally {
          delete process.env.OS_DATA_MAX_PAGE_SIZE;
          delete process.env.OS_DATA_QUERY_ROW_BUDGET;
        }
      });

      it('[#47173] `offset` skips groups before `limit` cuts: the pages add up to the whole, equal groups neither repeated nor missed', async () => {
        // Seven groups of one record each: every one ties under the order asked for.
        const tied = { groupBy: ['region', 'stage'], aggregations: byStage.aggregations, orderBy: [{ field: 'n', order: 'desc' }] };
        const whole = await post(tied);
        expect(column(whole, 'n')).toEqual([1, 1, 1, 1, 1, 1, 1]);
        expect(whole.body.records.map((r: any) => `${r.region}/${r.stage}`)).toEqual([
          'east/done', 'north/done', 'north/planned', 'south/active', 'south/archived', 'west/planned', 'null/null',
        ]);
        const pages: any[] = [];
        for (const [offset, hasMore] of [[0, true], [3, true], [6, false]] as const) {
          const page = await post({ ...tied, limit: 3, offset });
          expect({ status: page.status, total: page.body.total, hasMore: page.body.hasMore }, `offset ${offset}`).toEqual({ status: 200, total: 7, hasMore });
          pages.push(...page.body.records);
        }
        expect(pages).toEqual(whole.body.records);
        // By a grouped field, downwards, the group with no value on the last page.
        expect(column(await post({ ...byRegion, orderBy: [{ field: 'region', order: 'desc' }], limit: 2, offset: 2 }), 'region')).toEqual(['north', 'east']);
        expect(column(await post({ ...byRegion, orderBy: [{ field: 'region', order: 'desc' }], limit: 2, offset: 4 }), 'region')).toEqual([null]);
        // By the declared order of a select's options.
        expect(column(await post({ ...byStage, orderBy: [{ field: 'stage', order: 'desc' }], limit: 2, offset: 1 }), 'stage')).toEqual(['active', 'planned']);
      });

      it('[#47173] `offset` without `limit` answers every group after it; past the last group, no records and the true total', async () => {
        const sorted = { ...byRegion, orderBy: [{ field: 'region', order: 'asc' }] };
        const rest = await post({ ...sorted, offset: 3 });
        expect(column(rest, 'region')).toEqual(['west', null]);
        expect({ total: rest.body.total, hasMore: rest.body.hasMore }).toEqual({ total: 5, hasMore: false });
        for (const past of [{ offset: 5 }, { offset: 5, limit: 2 }, { offset: 999, limit: 2 }]) {
          expect((await post({ ...sorted, ...past })).body, JSON.stringify(past)).toEqual({ object: DEALS, records: [], total: 5, hasMore: false });
        }
        expect((await post({ ...sorted, where: { region: 'nowhere' }, offset: 1 })).body).toEqual({ object: DEALS, records: [], total: 0, hasMore: false });
      });

      it('[#47173] without `orderBy` the pages follow the grouped fields, a `limit` alone as the first of them, one statement each', async () => {
        const pair = { groupBy: ['region', 'stage'], aggregations: byStage.aggregations };
        const inOrder = ['east/done', 'north/done', 'north/planned', 'south/active', 'south/archived', 'west/planned', 'null/null'];
        const names = (res: { status: number; body: any }) => column(res, 'region').map((region: any, i: number) => `${region}/${res.body.records[i].stage}`);
        const pages: string[] = [];
        for (const [page, hasMore] of [[{}, true], [{ offset: 3 }, true], [{ skip: 6 }, false]] as const) {
          const before = reads.n;
          const res = await post({ ...pair, limit: 3, ...page });
          expect(reads.n - before, 'statements').toBe(1);
          expect({ total: res.body.total, hasMore: res.body.hasMore }, JSON.stringify(page)).toEqual({ total: 7, hasMore });
          pages.push(...names(res));
        }
        expect(pages).toEqual(inOrder);
        // An empty `orderBy` is none, and `offset: 0` is the first page.
        expect((await post({ ...pair, limit: 3, offset: 0 })).body).toEqual((await post({ ...pair, limit: 3 })).body);
        expect(names(await post({ ...pair, limit: 3, offset: 3, orderBy: [] }))).toEqual(inOrder.slice(3, 6));
        expect(names(await post({ ...pair, offset: 5 }))).toEqual(inOrder.slice(5));
        // An aggregate with no groupBy answers one row, and none after it.
        expect((await post({ aggregations: byStage.aggregations, offset: 1 })).body).toEqual({ object: DEALS, records: [], total: 1, hasMore: false });
        // A field a list does not sort by still groups, and its groups still page.
        expect(column(await post({ groupBy: ['quiet'], limit: 1 }), 'quiet')).toHaveLength(1);
      });

      it('[#47173] where no statement orders the groups, a `limit` alone is answered as before; an `offset` is refused, and not told to add `orderBy`', async () => {
        const zone = { timezone: 'Asia/Shanghai' };
        const cases: Array<[Record<string, unknown>, Record<string, unknown>, string]> = [
          // A condition on a grouped text, which the statement does not apply.
          [{ ...byRegion, having: { region: { $ne: 'north' } } }, {}, '`having`'],
          // The name the group count is answered under, taken by the caller's own alias.
          [{ groupBy: ['region'], aggregations: [{ function: 'count', alias: '__os_total_groups' }] }, {}, '__os_total_groups'],
        ];
        // A bucket in the caller's own zone: the database's on PostgreSQL, the application's elsewhere.
        if (cell.id !== 'pg') cases.push([{ groupBy: [{ field: 'closed_on', dateGranularity: 'month' }], aggregations: byStage.aggregations }, zone, 'timezone']);
        for (const [body, context, reason] of cases) {
          const whole = await post(body, context);
          const before = reads.n;
          const cut = await post({ ...body, limit: 2 }, context);
          expect(cut.status, JSON.stringify(cut.body)).toBe(200);
          expect(reads.n - before, 'nothing is read for the declined order').toBe(1);
          expect(cut.body).toEqual({ object: DEALS, records: whole.body.records.slice(0, 2), total: whole.body.records.length, hasMore: true });
          const refusal = await refused({ ...body, limit: 2, offset: 2 }, 'INVALID_QUERY', context);
          expect(refusal.error).toContain(reason);
          expect(refusal.error).not.toMatch(/order ?by|without an order/i);
        }
      });

      it('[#47176] beside a `having` the order, the page and `total` are of the groups it keeps, in one statement', async () => {
        const above = { ...byRegion, having: { total: { $gt: 10 } } };
        const top = { ...above, orderBy: [{ field: 'total', order: 'desc' }] };
        const pages: any[] = [];
        for (const [offset, hasMore] of [[0, true], [1, true], [2, false]] as const) {
          const before = reads.n;
          const page = await post({ ...top, limit: 1, offset });
          expect(reads.n - before, 'statements').toBe(1);
          expect({ total: page.body.total, hasMore: page.body.hasMore }, `offset ${offset}`).toEqual({ total: 3, hasMore });
          pages.push(...column(page, 'region'));
        }
        expect(pages, 'no gap and no double').toEqual(['north', 'south', null]);
        expect(column(await post(top), 'region')).toEqual(pages);
        // The first groups of the order are ones it drops.
        expect(column(await post({ ...above, orderBy: [{ field: 'total', order: 'asc' }], limit: 2 }), 'total')).toEqual([20, 50]);
        // Without an `orderBy` the pages follow the grouped fields, a `limit` alone as the first of them.
        expect(column(await post({ ...above, limit: 2 }), 'region')).toEqual(['north', 'south']);
        expect(column(await post({ ...above, limit: 2, offset: 2 }), 'region')).toEqual([null]);
        expect((await post({ ...top, limit: 0 })).body).toEqual({ object: DEALS, records: [], total: 3, hasMore: true });
        expect((await post({ ...top, limit: 2, offset: 3 })).body).toEqual({ object: DEALS, records: [], total: 3, hasMore: false });
        expect((await post({ ...top, having: { total: { $gt: 100 } }, limit: 2 })).body).toEqual({ object: DEALS, records: [], total: 0, hasMore: false });
        // By the declared order of a select's options.
        expect(column(await post({ ...byStage, having: { n: { $lte: 2 } }, orderBy: [{ field: 'stage', order: 'desc' }], limit: 2 }), 'stage')).toEqual(['done', 'active']);
      });

      it('[#47176] an order changes none of the groups a `having` keeps', async () => {
        const last = { groupBy: ['region'], aggregations: [...byRegion.aggregations, { function: 'max', field: 'closed_on', alias: 'last' }, { function: 'min', field: 'amount', alias: 'least' }] };
        const regions = (res: { status: number; body: any }) => column(res, 'region').map(String).sort();
        for (const [having, kept] of [
          [{ region: null }, ['null']],
          [{ region: { $null: false } }, ['east', 'north', 'south', 'west']],
          [{ last: { $exists: false } }, ['null']],
          [{ least: { $null: true } }, ['west']],
          [{ least: { $ne: 7 } }, ['north', 'null', 'south', 'west']],
          [{ total: 0 }, ['west']],
          [{ total: { $between: ['0', 20] } }, ['east', 'null', 'west']],
          [{ n: { $in: [2, 9] } }, ['north', 'south']],
          [{ least: { $nin: [10, 0] } }, ['east', 'null', 'west']],
          [{ $or: [{ total: 7 }, { $not: { n: 1 } }] }, ['east', 'north', 'south']],
        ] as const) {
          const label = JSON.stringify(having);
          expect(regions(await post({ ...last, having })), label).toEqual(kept);
          const ordered = await post({ ...last, having, orderBy: [{ field: 'total', order: 'desc' }], limit: 100 });
          expect(regions(ordered), label).toEqual(kept);
          expect(ordered.body.total, label).toBe(kept.length);
        }
        // A name of the row is its column, never the object's field of that name: `budget` sums to 2, 4, 3, 4 and 5.
        const shadow = { groupBy: ['region'], aggregations: [{ function: 'sum', field: 'amount', alias: 'budget' }], having: { budget: { $gt: 10 } } };
        expect(column(await post({ ...shadow, orderBy: [{ field: 'budget', order: 'desc' }], limit: 2 }), 'region')).toEqual(['north', 'south']);
        // Beside a date bucket the database computes.
        const months = { groupBy: [{ field: 'closed_on', dateGranularity: 'month', alias: 'month' }], aggregations: byRegion.aggregations };
        expect(column(await post({ ...months, having: { n: { $gt: 1 }, month: { $null: false } }, orderBy: [{ field: 'month', order: 'desc' }], limit: 1 }), 'month')).toEqual(['2026-03']);
        const second = await post({ ...months, having: { total: { $gt: 10 } }, orderBy: [{ field: 'month', order: 'asc' }], limit: 2, offset: 1 });
        expect({ months: column(second, 'month'), total: second.body.total, hasMore: second.body.hasMore }).toEqual({ months: [null], total: 2, hasMore: false });
        expect((await refused({ ...last, having: { total: { $median: 1 } }, orderBy: [{ field: 'total', order: 'desc' }] }, 'INVALID_FILTER')).error).toContain('$median');
      });

      it('[#47173] the row budget counts the groups skipped, as it does for a list', async () => {
        const sorted = { ...byRegion, orderBy: [{ field: 'region', order: 'asc' }] };
        try {
          process.env.OS_DATA_QUERY_ROW_BUDGET = '4';
          expect(column(await post({ ...sorted, limit: 2, offset: 2 }), 'region')).toEqual(['south', 'west']);
          await refused({ ...sorted, limit: 2, offset: 3 }, 'QUERY_ROW_BUDGET_EXCEEDED');
          const unbounded = await post({ ...sorted, offset: 2 });
          expect({ status: unbounded.status, code: unbounded.body.code }).toEqual({ status: 400, code: 'QUERY_ROW_BUDGET_EXCEEDED' });
          process.env.OS_DATA_QUERY_ROW_BUDGET = '5';
          expect(column(await post({ ...sorted, offset: 2 }), 'region')).toEqual(['south', 'west', null]);
          await refused({ ...byRegion, limit: 2, offset: 4 }, 'QUERY_ROW_BUDGET_EXCEEDED');
        } finally {
          delete process.env.OS_DATA_QUERY_ROW_BUDGET;
        }
      });

      it('[#47173] a server without window functions: a `limit` alone is answered as before, an order or an `offset` is refused', async () => {
        // What `connect()` records of a MySQL before 8.0 or a MariaDB before 10.2; no such server runs in CI.
        Object.defineProperty(driver, 'serverWindowFunctions', { value: false, configurable: true });
        try {
          const whole = await post(byRegion);
          expect((await post({ ...byRegion, limit: 2 })).body).toEqual({ object: DEALS, records: whole.body.records.slice(0, 2), total: 5, hasMore: true });
          for (const asked of [{ orderBy: [{ field: 'n', order: 'desc' }] }, { limit: 2, offset: 2 }]) {
            expect((await refused({ ...byRegion, ...asked }, 'INVALID_QUERY')).error).toContain('window functions');
          }
        } finally {
          delete (driver as any).serverWindowFunctions;
        }
      });

      it('[#47173] the names of the row: a `limit` answers the columns the whole does, and what the whole refuses it refuses', async () => {
        const count = (alias: string) => ({ function: 'count', alias });
        const sum = (alias: string) => ({ function: 'sum', field: 'amount', alias });
        const long = 'n'.repeat(70);
        // One name twice is refused before any read, with and without a `limit`.
        for (const body of [{ groupBy: ['region', 'region'], aggregations: [count('n')] }, { groupBy: ['region'], aggregations: [count('region')] }]) {
          await refused(body, 'INVALID_QUERY');
          await refused({ ...body, limit: 2 }, 'INVALID_QUERY');
        }
        const rows = (res: { status: number; body: any }) => {
          expect(res.status, JSON.stringify(res.body)).toBe(200);
          return res.body.records.map((r: any) => JSON.stringify(r)).sort();
        };
        for (const body of [
          { groupBy: ['region', { field: 'region', alias: 'again' }], aggregations: [count('n')] },
          // Names a database may read as one: by case, and past its longest name.
          { groupBy: ['region'], aggregations: [count('Region')] },
          { groupBy: ['region'], aggregations: [count('n'), sum('N')] },
          // MySQL refuses the whole of this one: its GROUP BY reads the alias too.
          ...(cell.id === 'mysql' ? [] : [{ groupBy: ['region', { field: 'stage', alias: 'Region' }], aggregations: [count('n')] }]),
          { groupBy: [{ field: 'region', alias: `${long}a` }, { field: 'stage', alias: `${long}b` }], aggregations: [count('n')] },
          { groupBy: ['region'], aggregations: [count(long)] },
        ]) {
          const whole = await post(body);
          const cut = await post({ ...body, limit: 100 });
          expect(rows(cut), JSON.stringify(body)).toEqual(rows(whole));
          expect({ total: cut.body.total, hasMore: cut.body.hasMore }).toEqual({ total: whole.body.total, hasMore: false });
        }
      });

      // A `limit` alone was here too, until the first page had to agree with the
      // pages an `offset` reads: it is ordered by the grouped fields, above.
      it('CONTROL — no orderBy, limit or offset: the driver is handed no order, and the answer is the groups as the driver gives them', async () => {
        const direct = await engine.aggregate(DEALS, byRegion as EngineAggregateOptions);
        expect((await post(byRegion)).body).toEqual({ object: DEALS, records: direct, total: 5, hasMore: false });
        expect((await post({ ...byRegion, orderBy: [] })).body.records).toEqual(direct);
      });
    },
  );
}
