// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46033] A dataset and an object compare with the same records.
 *
 * On a real engine, both strategies. Each case holds one record on either side of
 * every edge of its window and of the one before it, in the workspace's zone. The
 * dataset's figures are read beside the ones an `object-metric` tile gets for the
 * same window: `tile` and `tileBefore` are the filters the Console sends, the
 * second as `shiftFilterByCompareTo` writes it (`compare-to.test.ts` of
 * `@object-ui/core` pins the same pairs).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { DatasetSchema } from '@objectstack/spec/ui';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'visit_46033';
const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };

const visits = DatasetSchema.parse({
  name: 'visits_46033', label: 'Visits', object: OBJECT, include: [],
  dimensions: [{ name: 'at', field: 'at', type: 'date' }],
  measures: [{ name: 'which', aggregate: 'sum', field: 'bit' }],
});

/** `bit` is a power of two, so a sum says which records it holds. */
const RECORDS = [
  '2026-01-31T04:59:59.999Z', // New York: 30 January, its last moment
  '2026-01-31T15:59:59.999Z', // Shanghai: 31 January, its last moment
  '2026-01-31T16:00:00.000Z', // Shanghai: 1 February, its first
  '2026-02-01T00:00:00.000Z', // UTC: 1 February
  '2026-02-01T05:00:00.000Z', // New York: 1 February
  '2026-02-28T15:59:59.999Z', // Shanghai: 28 February, its last moment
  '2026-02-28T16:00:00.000Z', // Shanghai: 1 March
  '2026-02-28T23:59:59.999Z', // UTC: 28 February, its last moment
  '2026-03-01T00:00:00.000Z', // UTC: 1 March
  '2026-03-01T04:59:59.999Z', // New York: 28 February, its last moment
  '2026-03-01T05:00:00.000Z', // New York: 1 March
  '2026-03-31T15:59:59.999Z', // Shanghai: 31 March, its last moment
  '2026-03-31T16:00:00.000Z', // Shanghai: 1 April
  '2026-03-31T23:59:59.999Z', // UTC: 31 March, its last moment
  '2026-04-01T03:59:59.999Z', // New York, summer time: 31 March, its last moment
  '2026-04-01T04:00:00.000Z', // New York: 1 April
];

const namesOf = (sum: unknown): string[] => RECORDS.filter((_, i) => (Number(sum ?? 0) & (1 << i)) !== 0);

interface Case {
  timezone: string;
  range: [string, string];
  tile: Record<string, unknown>;
  tileBefore: Record<string, unknown>;
  first: [current: string, before: string];
  last: [current: string, before: string];
}

const CASES: Array<[string, Case]> = [
  ['March of Shanghai', {
    timezone: 'Asia/Shanghai',
    range: ['2026-02-28T16:00:00.000Z', '2026-03-31T15:59:59.999Z'],
    tile: { $gte: '2026-02-28T16:00:00.000Z', $lt: '2026-03-31T16:00:00.000Z' },
    tileBefore: { $gte: '2026-02-01', $lt: '2026-03-01' },
    first: ['2026-02-28T16:00:00.000Z', '2026-01-31T16:00:00.000Z'],
    last: ['2026-03-31T15:59:59.999Z', '2026-02-28T15:59:59.999Z'],
  }],
  ['March of New York, whose clock changes on the 8th', {
    timezone: 'America/New_York',
    range: ['2026-03-01T05:00:00.000Z', '2026-04-01T03:59:59.999Z'],
    tile: { $gte: '2026-03-01T05:00:00.000Z', $lt: '2026-04-01T04:00:00.000Z' },
    tileBefore: { $gte: '2026-02-01', $lt: '2026-03-01' },
    first: ['2026-03-01T05:00:00.000Z', '2026-02-01T05:00:00.000Z'],
    last: ['2026-04-01T03:59:59.999Z', '2026-03-01T04:59:59.999Z'],
  }],
  ...['Asia/Shanghai', 'America/New_York'].map((timezone): [string, Case] => [`March of UTC, in ${timezone}`, {
    timezone,
    range: ['2026-03-01T00:00:00.000Z', '2026-03-31T23:59:59.999Z'],
    tile: { $gte: '2026-03-01T00:00:00.000Z', $lt: '2026-04-01T00:00:00.000Z' },
    tileBefore: { $gte: '2026-02-01T00:00:00.000Z', $lt: '2026-03-01T00:00:00.000Z' },
    first: ['2026-03-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z'],
    last: ['2026-03-31T23:59:59.999Z', '2026-02-28T23:59:59.999Z'],
  }]),
  ['March, bare days, in Shanghai', {
    timezone: 'Asia/Shanghai',
    range: ['2026-03-01', '2026-03-31'],
    tile: { $gte: '2026-03-01', $lte: '2026-03-31' },
    tileBefore: { $gte: '2026-02-01', $lte: '2026-02-28' },
    first: ['2026-02-28T16:00:00.000Z', '2026-01-31T16:00:00.000Z'],
    last: ['2026-03-31T15:59:59.999Z', '2026-02-28T15:59:59.999Z'],
  }],
];

describe('a dataset and an object compare with the same records, outside UTC and over a change of the clock', () => {
  let engine: ObjectQL;
  const faces: Record<string, AnalyticsService> = {};

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
    engine = new ObjectQL({ logger: quiet } as never);
    engine.registerDriver(driver as never, true);
    await engine.init();
    engine.registry.registerObject({
      name: OBJECT, label: 'Visit',
      fields: { at: { name: 'at', type: 'datetime' }, bit: { name: 'bit', type: 'number' } },
    } as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const [i, at] of RECORDS.entries()) await engine.insert(OBJECT, { id: `v${i}`, at, bit: 1 << i } as never);
    for (const [face, caps] of [
      ['native', undefined],
      ['objectql', () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false })],
    ] as const) {
      const registered: Record<string, unknown> = {};
      await new AnalyticsServicePlugin({ ...(caps ? { queryCapabilities: caps } : {}) } as never).init({
        getService: (name: string) => (name === 'data' ? engine : registered[name]),
        registerService: (name: string, svc: unknown) => { registered[name] = svc; },
        replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
        hook: () => {},
        logger: quiet,
      } as never);
      faces[face] = registered.analytics as AnalyticsService;
    }
  });
  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  describe.each(['native', 'objectql'])('%s', (face) => {
    it.each(CASES)('%s', async (_name, { timezone, range, tile, tileBefore, first, last }) => {
      const context = { timezone } as ExecutionContext;
      const { rows } = await faces[face].queryDataset(visits, {
        dimensions: [], measures: ['which'],
        timeDimensions: [{ dimension: 'at', dateRange: range }],
        compareTo: { kind: 'previousPeriod' }, timezone,
      }, context);
      const counted = async (at: Record<string, unknown>) => {
        const found = (await engine.find(OBJECT, { where: { at }, fields: ['at', 'bit'], context } as never)) as Array<{ bit: number }>;
        return namesOf(found.reduce((sum, row) => sum + Number(row.bit), 0));
      };
      const dataset = [namesOf(rows[0].which), namesOf(rows[0].which__compare)];
      expect(dataset).toEqual([await counted(tile), await counted(tileBefore)]);
      expect(dataset.map((records) => records[0])).toEqual(first);
      expect(dataset.map((records) => records.at(-1))).toEqual(last);
    });
  });
});
