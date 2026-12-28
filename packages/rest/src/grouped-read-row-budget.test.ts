// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45810] `OS_DATA_QUERY_ROW_BUDGET` on a grouped read the database cannot
 * group: the engine reads the rows and groups them in memory, so it holds that
 * read to the budget. Over a real `SqlDriver` (SQLite), through the real
 * routes, for a person whose business timezone is not UTC. SQLite cannot cut
 * days in such a zone, so every read by day here takes that path.
 *
 * Both sides of the line: a person's read is refused, the platform's own
 * aggregate (a system context, a roll-up recompute) is not. The door's own
 * judgement of the budget, on the groups a read answers, is
 * `data-query-read-limits.test.ts`.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import type { EngineAggregateOptions } from '@objectstack/spec/data';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { AnalyticsServicePlugin, type AnalyticsService } from '@objectstack/service-analytics';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const VISIT = 'rest_grouped_budget_visit';
const ORDER = 'rest_grouped_budget_order';
const LINE = 'rest_grouped_budget_line';

const BUDGET = 'OS_DATA_QUERY_ROW_BUDGET';
const ENV_VARS = ['OS_DATA_DEFAULT_PAGE_SIZE', 'OS_DATA_MAX_PAGE_SIZE', BUDGET] as const;

const ZONE = 'Asia/Shanghai';
const PERSON = { userId: 'test-user', timezone: ZONE };

/** Two Shanghai days, three visits each; read in UTC the 17:00Z visit is on the first day. */
const VISITS = [
  { id: 'v1', kind: 'x', at: '2026-03-01T02:00:00.000Z' },
  { id: 'v2', kind: 'x', at: '2026-03-01T04:00:00.000Z' },
  { id: 'v3', kind: 'y', at: '2026-03-01T15:00:00.000Z' },
  { id: 'v4', kind: 'y', at: '2026-03-01T17:00:00.000Z' },
  { id: 'v5', kind: 'x', at: '2026-03-02T03:00:00.000Z' },
  { id: 'v6', kind: 'x', at: '2026-03-02T05:00:00.000Z' },
];
const BY_DAY = [['2026-03-01', 3], ['2026-03-02', 3]];

const OBJECTS = [
  {
    name: VISIT,
    label: 'Visit',
    fields: { kind: { name: 'kind', type: 'text' }, at: { name: 'at', type: 'datetime' } },
  },
  {
    name: ORDER,
    label: 'Order',
    fields: {
      title: { name: 'title', type: 'text' },
      total: {
        name: 'total', type: 'summary',
        summaryOperations: { object: LINE, field: 'amount', function: 'sum', relationshipField: 'order' },
      },
    },
  },
  {
    name: LINE,
    label: 'Order line',
    fields: {
      amount: { name: 'amount', type: 'number' },
      order: { name: 'order', type: 'master_detail', reference: ORDER },
    },
  },
];

const DAY_QUERY: EngineAggregateOptions = {
  groupBy: [{ field: 'at', dateGranularity: 'day', alias: 'day' }],
  aggregations: [{ function: 'count', alias: 'cnt' }],
};

const DATASET = {
  name: 'grouped_budget_inline',
  label: 'Visits by day',
  object: VISIT,
  dimensions: [{ name: 'day', field: 'at', type: 'date', dateGranularity: 'day' }],
  measures: [{ name: 'cnt', aggregate: 'count' }],
};

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };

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

type Answer = { status: number; body: any };

describe('[#45810] a grouped read answered from rows is held to the row budget — sqlite, a person outside UTC', () => {
  let engine: ObjectQL;
  let driver: any;
  /** Every `find` the driver was asked for VISIT: the limit it got and the rows it answered. */
  let finds: Array<{ limit: unknown; rows: number }>;
  let nativeAggregates: number;
  const warnings: string[] = [];
  const saved: Record<string, string | undefined> = {};
  let who: Record<string, unknown> | undefined;
  let query: (body: Record<string, unknown>) => Promise<Answer>;
  let dataset: (selection: Record<string, unknown>) => Promise<Answer>;

  beforeAll(async () => {
    for (const name of ENV_VARS) { saved[name] = process.env[name]; delete process.env[name]; }
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
    engine = new ObjectQL({ logger: { ...quiet, warn: (line: string) => { warnings.push(line); } } } as any);
    engine.registerDriver(driver, true);
    await engine.init();
    for (const object of OBJECTS) engine.registry.registerObject(object as any);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const row of VISITS) await engine.insert(VISIT, { ...row });

    const realFind = driver.find.bind(driver);
    driver.find = async (object: string, ast: any, ...rest: unknown[]) => {
      const rows = await realFind(object, ast, ...rest);
      if (object === VISIT) finds.push({ limit: ast.limit, rows: rows.length });
      return rows;
    };
    const realAggregate = driver.aggregate.bind(driver);
    driver.aggregate = (object: string, ...rest: unknown[]) => {
      if (object === VISIT) nativeAggregates += 1;
      return realAggregate(object, ...rest);
    };

    const registered: Record<string, unknown> = {};
    await new AnalyticsServicePlugin({} as any).init({
      getService: (name: string) => (name === 'data' ? engine : registered[name]),
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: quiet,
    } as never);

    const rest = new RestServer(
      createMockServer() as any, new ObjectStackProtocolImplementation(engine as any) as any, { api: { requireAuth: false } } as any,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined,
      async () => registered.analytics as AnalyticsService,
    );
    (rest as any).resolveExecCtx = async () => who;
    rest.registerRoutes();
    const post = (path: string, params: Record<string, string>) => {
      const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === path);
      expect(route, path).toBeDefined();
      return async (body: unknown): Promise<Answer> => {
        const res = makeRes();
        await route!.handler({ method: 'POST', params, body: JSON.parse(JSON.stringify(body)), query: {}, headers: {} } as any, res);
        return { status: res._status ?? 200, body: JSON.parse(JSON.stringify(res._json ?? null)) };
      };
    };
    query = post('/api/v1/data/:object/query', { object: VISIT });
    const askDataset = post('/api/v1/analytics/dataset/query', {});
    dataset = (selection) => askDataset({ dataset: DATASET, selection });
  });

  beforeEach(() => { finds = []; nativeAggregates = 0; warnings.length = 0; who = PERSON; });
  afterEach(() => { delete process.env[BUDGET]; });

  afterAll(async () => {
    for (const name of ENV_VARS) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const daysOf = (rows: any[]) => (rows ?? []).map((r) => [String(r.day).slice(0, 10), Number(r.cnt)]).sort();

  const DOORS = [
    ['POST /data/:object/query', () => query(DAY_QUERY), (body: any) => body?.records],
    ['POST /analytics/dataset/query', () => dataset({ dimensions: ['day'], measures: ['cnt'] }), (body: any) => (body?.data ?? body)?.rows],
  ] as const;

  for (const [door, ask, rowsOf] of DOORS) {
    it(`${door}: with no budget the read runs as it did, with no limit on it`, async () => {
      const res = await ask();
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(daysOf(rowsOf(res.body))).toEqual(BY_DAY);
      expect(nativeAggregates, 'SQLite does not cut days in this zone').toBe(0);
      expect(finds).toEqual([{ limit: undefined, rows: 6 }]);
    });

    it(`${door}: more matching rows than the budget is a 400 QUERY_ROW_BUDGET_EXCEEDED, one row past the budget read and none answered`, async () => {
      process.env[BUDGET] = '4';
      const res = await ask();
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(res.body.code).toBe('QUERY_ROW_BUDGET_EXCEEDED');
      expect(rowsOf(res.body)).toBeUndefined();
      // The analytics door spells its sentence `message`, the data door `error`.
      const sentence = res.body.message ?? res.body.error;
      expect(sentence).toContain('query row budget of 4');
      expect(sentence, 'names what the operator can raise').toContain(BUDGET);
      expect(sentence, 'a chart has no page to ask for').not.toContain('offset');
      expect(finds).toEqual([{ limit: 5, rows: 5 }]);
      expect(warnings.filter((line) => line.startsWith('[data] read refused'))).toEqual([
        `[data] read refused: code=QUERY_ROW_BUDGET_EXCEEDED surface=grouped-rows object=${VISIT} rows=5 limit=4`,
      ]);
    });

    it(`${door}: exactly as many matching rows as the budget is answered whole`, async () => {
      process.env[BUDGET] = '6';
      const res = await ask();
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(daysOf(rowsOf(res.body))).toEqual(BY_DAY);
      expect(finds).toEqual([{ limit: 7, rows: 6 }]);
    });
  }

  it('the way out the message names works: a filter that fits the budget is answered', async () => {
    process.env[BUDGET] = '4';
    const res = await query({ ...DAY_QUERY, where: { kind: 'x' } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(daysOf(res.body.records)).toEqual([['2026-03-01', 2], ['2026-03-02', 2]]);
  });

  it('a read the driver groups by itself walks no row here, and is not held: by day in UTC, and by a plain field in any zone', async () => {
    process.env[BUDGET] = '4';
    const plain = await query({ groupBy: ['kind'], aggregations: [{ function: 'count', alias: 'cnt' }] });
    expect(plain.status, JSON.stringify(plain.body)).toBe(200);
    who = { ...PERSON, timezone: 'UTC' };
    const utc = await query(DAY_QUERY);
    expect(utc.status, JSON.stringify(utc.body)).toBe(200);
    expect(daysOf(utc.body.records)).toEqual([['2026-03-01', 4], ['2026-03-02', 2]]);
    expect(nativeAggregates).toBe(2);
    expect(finds).toEqual([]);
  });

  it('an absent context is not the system: a caller with none is held', async () => {
    process.env[BUDGET] = '4';
    await expect(engine.aggregate(VISIT, { ...DAY_QUERY, timezone: ZONE }))
      .rejects.toMatchObject({ code: 'QUERY_ROW_BUDGET_EXCEEDED', status: 400, limit: 4 });
  });

  it("the platform's own aggregate, a system context, reads every row as before", async () => {
    process.env[BUDGET] = '4';
    for (const at of ['query', 'options'] as const) {
      finds = [];
      const context = { ...PERSON, isSystem: true };
      const rows = await engine.aggregate(
        VISIT, { ...DAY_QUERY, timezone: ZONE, ...(at === 'query' ? { context } : {}) }, at === 'options' ? { context } : undefined,
      );
      expect(daysOf(rows), at).toEqual(BY_DAY);
      expect(finds, at).toEqual([{ limit: undefined, rows: 6 }]);
    }
  });

  it("a person's save still recomputes its roll-up over more rows than the budget, on a driver that groups nothing", async () => {
    const context = { userId: 'test-user' };
    await engine.insert(ORDER, { id: 'o1', title: 'one' });
    const native = driver.aggregate;
    driver.aggregate = undefined;
    try {
      process.env[BUDGET] = '2';
      for (const [k, amount] of [10, 20, 30, 40].entries()) {
        await engine.insert(LINE, { id: `l${k}`, order: 'o1', amount }, { context });
      }
      const order = await engine.findOne(ORDER, { where: { id: 'o1' } });
      expect(Number(order?.total)).toBe(100);
      // The control: the same rows, totalled for the person, are held.
      await expect(engine.aggregate(LINE, { where: { order: 'o1' }, aggregations: [{ function: 'sum', field: 'amount', alias: 't' }], context }))
        .rejects.toMatchObject({ code: 'QUERY_ROW_BUDGET_EXCEEDED', status: 400 });
    } finally {
      driver.aggregate = native;
    }
  });
});
