// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43343] A report filtered by a rating with a decimal counts the same rows on
 * every database.
 *
 * A `rating` is stored as an integer. PostgreSQL read the bound `'3.5'` as that
 * type and refused the statement this package compiles (`22P02`, a 500). See
 * `integer-column-comparison-sql.ts`.
 *
 * The SQLite cell always runs. The live cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set, which the Temporal Conformance job sets for this
 * package. A live cell owns its tables, dropped before and after.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const PARENT = 'os43343_product';
const REVIEW = 'os43343_review';

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const pg = PG ? { client: 'pg', connection: PG } : null;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: pg },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null },
];

/** Each comparison, and how many of the rows rated 3, 4, 5 and none it selects. */
const COMPARISONS: ReadonlyArray<readonly [comparand: unknown, rows: number]> = [
  [{ $gt: 3.5 }, 2],
  [{ $gte: 3.5 }, 2],
  [{ $lt: 4.5 }, 2],
  [{ $lte: 4.5 }, 2],
  [{ $gt: '3.5' }, 2],
  [{ $gt: 1e-7 }, 3],
  [{ $gt: -0.5, $lt: 3.5 }, 1],
  [{ $lt: 1e12 + 0.5 }, 3],
  [3.5, 0],
  [{ $eq: 3.5 }, 0],
  [{ $ne: 3.5 }, 4],
  [{ $in: [3.5, 4] }, 1],
  [{ $nin: [3.5, 4] }, 3],
  [{ $between: [3.5, 4.5] }, 1],
  [{ $between: [3, 4.5] }, 2],
  // The controls: whole numbers.
  [{ $gt: 3 }, 2],
  [{ $gte: '4.0' }, 2],
  [{ $in: [3, 4] }, 2],
];

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;

/** An engine over `config` with both objects created, and what a report over it needs. */
async function open(config: Record<string, unknown>) {
  const driver = new SqlDriver(config as never);
  (driver as unknown as { logger: unknown }).logger = quiet;
  const engine = new ObjectQL({ logger: quiet } as any);
  engine.registerDriver(driver as never, true);
  await engine.init();
  const drop = async () => {
    for (const table of [REVIEW, PARENT]) await driver.execute(`drop table if exists ${table}`);
  };
  await drop();
  await installDefaultOrganization(engine as never);
  const object = (name: string, fields: Record<string, unknown>) =>
    engine.registry.registerObject({ name, label: name, tenancy: { enabled: false }, fields } as never);
  object(PARENT, { name: { name: 'name', type: 'text' }, stars: { name: 'stars', type: 'rating' } });
  object(REVIEW, {
    title: { name: 'title', type: 'text' },
    stars: { name: 'stars', type: 'rating' },
    amount: { name: 'amount', type: 'number' },
    product: { name: 'product', type: 'lookup', reference: PARENT },
  });
  for (const name of [PARENT, REVIEW]) await engine.syncObjectSchema(name);

  const add = async (id: string, stars: number | null) => {
    await driver.create(PARENT, { id: `p${id}`, name: id, stars }, { bypassTenantAudit: true } as never);
    await driver.create(REVIEW, { id: `r${id}`, title: id, stars, amount: stars, product: `p${id}` }, { bypassTenantAudit: true } as never);
  };

  /** The statements the native strategy ran, and the read scope the next query is under. */
  const native: string[] = [];
  const scopes: Record<string, unknown> = {};
  const service = async (options: Record<string, unknown> = {}) => {
    const seen = new Proxy(engine, {
      get(target, key) {
        const member = (target as any)[key];
        if (typeof member !== 'function') return member;
        if (key !== 'execute') return member.bind(target);
        return (sql: string, more: unknown) => { native.push(sql); return member.call(target, sql, more); };
      },
    });
    const registered: Record<string, unknown> = {};
    await new AnalyticsServicePlugin({ getReadScope: (name: string) => scopes[name], ...options } as any).init({
      getService: (name: string) => (name === 'data' ? seen : registered[name]),
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: quiet,
    } as never);
    return registered.analytics as AnalyticsService;
  };
  const close = async () => { await drop(); await engine.destroy(); };
  return { driver, add, native, scopes, service, close };
}

const dataset = (filter?: unknown, measureFilter?: unknown) => ({
  name: 'os43343_reviews',
  label: 'reviews',
  object: REVIEW,
  include: ['product'],
  ...(filter === undefined ? {} : { filter }),
  dimensions: [{ name: 'title', field: 'title' }],
  measures: [{ name: 'n', aggregate: 'count', ...(measureFilter === undefined ? {} : { filter: measureFilter }) }],
});

async function count(analytics: AnalyticsService, set: unknown, runtimeFilter?: unknown): Promise<number> {
  const { rows } = await analytics.queryDataset(set as any, { dimensions: [], measures: ['n'], ...(runtimeFilter === undefined ? {} : { runtimeFilter }) } as any);
  return Number((rows as Array<Record<string, unknown>>)[0]?.n);
}

for (const { label, config } of CELLS) {
  describe.skipIf(!config)(`a rating compared with a decimal (${label})`, () => {
    let bench: Awaited<ReturnType<typeof open>>;
    let analytics: AnalyticsService;

    beforeAll(async () => {
      bench = await open(config!);
      for (const stars of [3, 4, 5]) await bench.add(String(stars), stars);
      await bench.add('none', null);
      analytics = await bench.service();
    });
    beforeEach(() => {
      bench.native.length = 0;
      for (const name of Object.keys(bench.scopes)) delete bench.scopes[name];
    });
    afterAll(async () => { await bench?.close(); });

    it.each(COMPARISONS)('%j in every filter a report takes', async (comparand, rows) => {
      const where = { stars: comparand };
      expect(await count(analytics, dataset(where)), 'dataset filter').toBe(rows);
      expect(await count(analytics, dataset(undefined, where)), 'measure filter').toBe(rows);
      expect(await count(analytics, dataset(), where), 'runtime filter').toBe(rows);
      expect(await count(analytics, dataset({ 'product.stars': comparand })), 'through a lookup').toBe(rows);
      const cube = await analytics.query({ cube: REVIEW, measures: ['count'], where } as any);
      expect(Number(Object.values(cube.rows[0]!)[0]), 'cube query').toBe(rows);
      expect(bench.native, 'every query above ran as one native statement').toHaveLength(5);
    });

    it.each(COMPARISONS)('%j in an access rule, on the object and on a joined one', async (comparand, rows) => {
      bench.scopes[REVIEW] = { stars: comparand };
      expect(await count(analytics, dataset())).toBe(rows);
      delete bench.scopes[REVIEW];
      bench.scopes[PARENT] = { stars: comparand };
      expect(await count(analytics, dataset({ 'product.name': { $ne: 'nobody' } }))).toBe(rows);
      expect(bench.native).toHaveLength(2);
    });

    it('under $not, $or and $and', async () => {
      expect(await count(analytics, dataset({ $not: { stars: { $gt: 3.5 } } }))).toBe(2);
      expect(await count(analytics, dataset({ $or: [{ stars: { $lt: 3.5 } }, { $and: [{ stars: { $gt: 4.5 } }, { title: '5' }] }] }))).toBe(2);
    });

    it('the statement printed for the engine path runs, and counts what the engine counts', async () => {
      const engineOnly = await bench.service({ queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) });
      for (const [comparand, rows] of [[{ $gt: 3.5 }, 2], [{ $in: [3.5, 4] }, 1]] as const) {
        const query = { cube: REVIEW, measures: ['count'], where: { stars: comparand } } as any;
        const { sql, params } = await engineOnly.generateSql(query);
        const ran = await bench.driver.execute(sql.replace(/\$\d+/g, '?'), params) as any;
        const printed = (Array.isArray(ran) ? (Array.isArray(ran[0]) ? ran[0] : ran) : ran.rows)[0];
        expect(Number(Object.values(printed)[0]), sql).toBe(rows);
        expect(Number(Object.values((await engineOnly.query(query)).rows[0]!)[0])).toBe(rows);
      }
    });

    it('only a decimal on a rating is cast, and only on PostgreSQL', async () => {
      const cast = label === 'live postgres';
      const last = () => bench.native[bench.native.length - 1]!;
      await count(analytics, dataset(), { stars: { $gt: 3.5 } });
      expect(last().includes('CAST(')).toBe(cast);
      for (const where of [{ stars: { $gt: 3 } }, { stars: { $in: [3, 4] } }, { amount: { $gt: 3.5 } }]) {
        await count(analytics, dataset(), where);
        expect(last()).not.toContain('CAST(');
      }
    });
  });
}

describe.skipIf(!pg)('a rating column an earlier release created as real (live postgres)', () => {
  let bench: Awaited<ReturnType<typeof open>>;

  beforeAll(async () => {
    bench = await open(pg!);
    for (const table of [PARENT, REVIEW]) await bench.driver.execute(`alter table ${table} alter column stars type real`);
    for (const stars of [3, 3.3, 4]) await bench.add(String(stars), stars);
  });
  afterAll(async () => { await bench?.close(); });

  it('still finds the 3.3 it stores', async () => {
    const analytics = await bench.service();
    expect(await count(analytics, dataset({ stars: 3.3 }))).toBe(1);
    expect(await count(analytics, dataset({ stars: { $in: [3.3, 4] } }))).toBe(2);
    expect(await count(analytics, dataset({ stars: { $gt: 3.3 } }))).toBe(1);
    expect(await count(analytics, dataset({ 'product.stars': 3.3 }))).toBe(1);
    bench.scopes[REVIEW] = { stars: 3.3 };
    expect(await count(analytics, dataset())).toBe(1);
  });
});
