// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46609] A raw analytics query that names no `timezone` is read in the
 * caller's zone (`context.timezone`) everywhere: its day filter, its bucket
 * labels, their order, its preset windows and the statement it prints. The
 * same default as the dataset door's.
 *
 * It used to filter on the organization's days and label in UTC, so a row of
 * 11 March in Asia/Shanghai stood under 10 March.
 *
 * Cells: sqlite on every run (the engine buckets in memory), and live
 * PostgreSQL where `OS_TEST_POSTGRES_URL` is set (the database buckets).
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { Cube } from '@objectstack/spec/data';
import { DatasetSchema } from '@objectstack/spec/ui';
import type { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const EVENT = 'os46609_event';
const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };

const CUBE = {
  name: EVENT, title: 'Event', sql: EVENT, public: true,
  measures: { total: { type: 'count', sql: '*', label: 'Total' } },
  dimensions: { at: { type: 'time', sql: 'at', label: 'At' } },
} as unknown as Cube;

const DATASET = DatasetSchema.parse({
  name: 'os46609_events', label: 'Events', object: EVENT,
  dimensions: [{ name: 'at', label: 'At', field: 'at', type: 'date' }],
  measures: [{ name: 'total', label: 'Total', aggregate: 'count' }],
});

const EAST = 'Asia/Shanghai';
const WEST = 'America/New_York';

// `late` is 01:00 on 11 March in Shanghai and still 10 March in UTC.
const ROWS = [
  { id: 'early', at: '2026-03-10T03:00:00.000Z' },
  { id: 'late', at: '2026-03-10T17:00:00.000Z' },
  { id: 'later', at: '2026-03-11T03:00:00.000Z' },
];

const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  {
    label: 'live postgres',
    config: process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } : null,
  },
] as const;

for (const cell of CELLS) {
  describe.skipIf(!cell.config)(`[#46609] a raw query without a timezone (${cell.label})`, () => {
    let driver: SqlDriver;
    let engine: ObjectQL;
    let analytics: AnalyticsService;

    const dropTable = () => (cell.label === 'sqlite' ? undefined : driver?.execute(`drop table if exists ${EVENT}`));
    const context = (timezone?: string) => ({ isSystem: true, ...(timezone ? { timezone } : {}) }) as never;
    const byDay = (extra: Record<string, unknown> = {}) => ({
      cube: EVENT, measures: ['total'],
      timeDimensions: [{ dimension: 'at', granularity: 'day' }],
      order: { at: 'asc' },
      ...extra,
    }) as never;
    const pairs = (rows: unknown) => (rows as Array<Record<string, unknown>>).map((r) => [r.at, Number(r.total)]);
    const ask = async (query: never, zone?: string) => pairs((await analytics.query(query, context(zone))).rows);

    beforeAll(async () => {
      driver = new SqlDriver(cell.config as never);
      await dropTable();
      engine = new ObjectQL({ logger: quiet } as never);
      engine.registerDriver(driver as never, true);
      await engine.init();
      engine.registry.registerObject({ name: EVENT, label: 'Event', fields: { at: { name: 'at', type: 'datetime' } } } as never);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      for (const row of ROWS) await engine.insert(EVENT, { ...row } as never);

      const registered: Record<string, unknown> = {};
      await new AnalyticsServicePlugin({ cubes: [CUBE], debugSql: true } as never).init({
        getService: (name: string) => (name === 'data' ? engine : registered[name]),
        registerService: (name: string, svc: unknown) => { registered[name] = svc; },
        replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
        hook: () => {},
        logger: quiet,
      } as never);
      analytics = registered.analytics as AnalyticsService;
      analytics.registerDataset(DATASET);
    });
    afterEach(() => { vi.useRealTimers(); });
    afterAll(async () => {
      await dropTable();
      await engine?.destroy();
    });

    it('labels each day in the organization\'s zone, as the dataset door does', async () => {
      const expected = [['2026-03-10', 1], ['2026-03-11', 2]];
      expect(await ask(byDay(), EAST)).toEqual(expected);
      const dataset = await analytics.queryDataset(DATASET, {
        dimensions: ['at'], measures: ['total'],
        timeDimensions: [{ dimension: 'at', granularity: 'day' }],
        order: { at: 'asc' },
      } as never, context(EAST));
      expect(pairs(dataset.rows)).toEqual(expected);
    });

    it('filters and labels the same day', async () => {
      const day = { at: { $gte: '2026-03-11', $lte: '2026-03-11' } };
      expect(await ask(byDay({ where: day }), EAST)).toEqual([['2026-03-11', 2]]);
      const window = [{ dimension: 'at', granularity: 'day', dateRange: ['2026-03-11', '2026-03-11'] }];
      expect(await ask(byDay({ timeDimensions: window }), EAST)).toEqual([['2026-03-11', 2]]);
    });

    it('reads a preset window on the organization\'s calendar, bucketed or not', async () => {
      // 11 March, 02:00 in Shanghai; 10 March in UTC.
      vi.useFakeTimers({ now: new Date('2026-03-10T18:00:00.000Z'), toFake: ['Date'] });
      const today = (granularity?: string) => [{ dimension: 'at', dateRange: 'today', ...(granularity ? { granularity } : {}) }];
      expect(await ask(byDay({ timeDimensions: today('day') }), EAST)).toEqual([['2026-03-11', 2]]);
      const total = await analytics.query({ cube: EVENT, measures: ['total'], timeDimensions: today() } as never, context(EAST));
      expect(Number((total.rows[0] as Record<string, unknown>).total)).toBe(2);
    });

    it('a timezone the query names still wins', async () => {
      const utc = [['2026-03-10', 2], ['2026-03-11', 1]];
      expect(await ask(byDay({ timezone: 'UTC' }), EAST)).toEqual(utc);
      expect(await ask(byDay({ timezone: EAST }), WEST)).toEqual([['2026-03-10', 1], ['2026-03-11', 2]]);
    });

    it('stays on UTC where neither names a zone', async () => {
      expect(await ask(byDay())).toEqual([['2026-03-10', 2], ['2026-03-11', 1]]);
    });

    it('an organization on UTC keeps its days and its statement', async () => {
      expect(await ask(byDay(), 'UTC')).toEqual([['2026-03-10', 2], ['2026-03-11', 1]]);
      expect(await analytics.generateSql(byDay(), context('UTC'))).toEqual(await analytics.generateSql(byDay(), context()));
    });

    it('the dry run answers what it answers for the same zone named', async () => {
      const printed = (query: never, zone: string) =>
        analytics.generateSql(query, context(zone)).catch((e: Error & { code?: string }) => ({ code: e.code, message: e.message }));
      const silent = await printed(byDay(), EAST);
      expect(silent).toEqual(await printed(byDay({ timezone: EAST }), EAST));
      expect(silent).toMatchObject(cell.label === 'sqlite'
        // The way out it names is UTC, never "no timezone": that is what was refused.
        ? { code: 'NOT_IMPLEMENTED', message: expect.stringContaining('with timezone "UTC", this dry run renders') }
        : { sql: expect.stringContaining(`AT TIME ZONE '${EAST}'`) });
    });
  });
}
