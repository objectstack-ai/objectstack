// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0053 D-D1 items 11-16] A bare day on every analytics face is the day of
 * the organization, or of the zone the query names for itself.
 *
 * One table, one engine on SQLite, and the shared zone axis
 * (`TEMPORAL_ZONE_AXIS`, `@objectstack/spec/data`) asked of every face:
 *
 * - the native strategy and the ObjectQL strategy of the plugin's composition,
 *   with the zone on the context, and with it named by the query under a
 *   context of another zone, each against `engine.find`;
 * - an explicit `dateRange` window, and a measure's own filter;
 * - the `/analytics/sql` echo, whose bound is the one the strategy runs;
 * - the draft preview;
 * - a dataset row's drill bounds, listed through `engine.find`;
 * - a read scope: a row-access rule's day is the CONTEXT's, whatever zone the
 *   query names.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import {
  TEMPORAL_CASES, TEMPORAL_NOW, TEMPORAL_ROWS, TEMPORAL_ZONE_AXIS, type Cube, type FilterCondition,
} from '@objectstack/spec/data';
import type { AnalyticsQuery } from '@objectstack/spec/contracts';
import { DatasetSchema } from '@objectstack/spec/ui';
import { resolveFilterTokens } from '@objectstack/core';
import { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'os42999_event';
const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };
const CUBE = {
  name: OBJECT, title: 'Event', sql: OBJECT, public: true,
  measures: { n: { type: 'count', sql: '*', label: 'n' } },
  dimensions: {
    id: { type: 'string', sql: 'id', label: 'Id' },
    at: { type: 'time', sql: 'at', label: 'At' },
    on: { type: 'time', sql: 'on', label: 'On' },
  },
} as unknown as Cube;
const TYPES: Record<string, string> = { at: 'datetime', on: 'date' };
const FACES = ['native', 'objectql'] as const;
type Face = (typeof FACES)[number];

const EAST = 'Asia/Shanghai';
const WEST = 'America/New_York';
/** A zone that is neither the case's nor UTC. */
const otherThan = (zone: string) => (zone === EAST ? WEST : EAST);
const ids = (rows: unknown): string => (rows as Array<Record<string, unknown>>).map((r) => String(r.id)).sort().join(',');
const context = (timezone?: string) => ({ isSystem: true, ...(timezone ? { timezone } : {}) }) as never;

/** `[start, end]` of a filter that is one closed window on `at`. */
const windowOf = (filter: FilterCondition): [string, string] | undefined => {
  const at = (filter as { at?: Record<string, unknown> }).at;
  if (!at || typeof at !== 'object') return undefined;
  if (Array.isArray(at.$between)) return at.$between as [string, string];
  return typeof at.$gte === 'string' && typeof at.$lte === 'string' ? [at.$gte, at.$lte] : undefined;
};

describe('[ADR-0053 D-D1 items 11-16] a bare day on the analytics faces', () => {
  let engine: ObjectQL;
  const faces = {} as Record<Face, AnalyticsService>;
  /** The row-access rule on the object, when a case sets one. */
  let scope: FilterCondition | undefined;

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
    engine = new ObjectQL({ logger: quiet } as never);
    engine.registerDriver(driver as never, true);
    await engine.init();
    engine.registry.registerObject({
      name: OBJECT, label: 'Event',
      fields: { at: { name: 'at', type: 'datetime' }, on: { name: 'on', type: 'date' } },
    } as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const r of TEMPORAL_ROWS) await engine.insert(OBJECT, { id: r.id, at: r.at, on: r.on } as never);
    for (const face of FACES) {
      const registered: Record<string, unknown> = {};
      await new AnalyticsServicePlugin({
        cubes: [CUBE],
        getReadScope: (object: string) => (object === OBJECT ? scope : undefined),
        ...(face === 'objectql' ? { queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) } : {}),
      } as never).init({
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

  const q = (rest: Partial<AnalyticsQuery>) => ({ cube: CUBE.name, measures: ['n'], dimensions: ['id'], ...rest }) as never;
  const asked = async (face: Face, rest: Partial<AnalyticsQuery>, zone?: string) =>
    ids((await faces[face].query(q(rest), context(zone))).rows);
  const found = async (where: FilterCondition, zone?: string) =>
    ids(await engine.find(OBJECT, { where, fields: ['id'], context: context(zone) } as never));

  for (const c of TEMPORAL_ZONE_AXIS) {
    it(`${c.name}`, async () => {
      const expected = [...c.expected].sort().join(',');
      expect(await found(c.filter, c.timezone), 'engine.find').toBe(expected);
      const window = windowOf(c.filter);
      for (const face of FACES) {
        expect(await asked(face, { where: c.filter } as never, c.timezone), `${face}, the context's zone`).toBe(expected);
        // Item 14: the zone a query names for itself wins over the context's.
        expect(await asked(face, { where: c.filter, timezone: c.timezone } as never, otherThan(c.timezone)), `${face}, the query's zone`).toBe(expected);
        if (window) {
          expect(await asked(face, { timeDimensions: [{ dimension: 'at', dateRange: window }] } as never, c.timezone), `${face}, a window`).toBe(expected);
          expect(await asked(face, { timeDimensions: [{ dimension: 'at', dateRange: window }], timezone: c.timezone } as never), `${face}, a window in the query's zone`).toBe(expected);
        }
      }
    });
  }

  it('no zone, UTC and a zone the runtime cannot resolve answer the day they always did (item 16)', async () => {
    for (const c of TEMPORAL_CASES) {
      const expected = [...c.expected].sort().join(',');
      for (const face of FACES) {
        for (const zone of [undefined, 'UTC', 'Not/AZone']) {
          expect(await asked(face, { where: c.filter } as never, zone), `${face} ${zone}: ${c.name}`).toBe(expected);
        }
        expect(await asked(face, { where: c.filter, timezone: 'UTC' } as never, EAST), `${face}, a UTC query in Shanghai: ${c.name}`).toBe(expected);
      }
    }
  });

  const DAY = { at: { $gte: '2026-07-28', $lte: '2026-07-28' } } as FilterCondition;
  const DAYS: Record<string, string> = { [EAST]: 'c_open,d_mid', [WEST]: 'd_mid,e_late,f_next', UTC: 'c_open,d_mid,e_late' };

  it('the echo prints the bound the statement runs', async () => {
    for (const face of FACES) {
      for (const [rest, zone] of [[{}, EAST], [{ timezone: EAST }, WEST]] as const) {
        const { params } = await faces[face].generateSql(q({ where: DAY, ...rest } as never), context(zone));
        expect(params, face).toEqual(['2026-07-27T16:00:00.000Z', '2026-07-28T16:00:00.000Z']);
      }
    }
  });

  it('a row-access rule is read in the context\'s zone, whatever zone the query names', async () => {
    try {
      for (const rule of [DAY, { $or: [{ at: { $between: ['2026-07-28', '2026-07-28'] } }, { id: 'nobody' }] } as FilterCondition]) {
        scope = rule;
        for (const face of FACES) {
          for (const zone of [EAST, WEST, 'UTC']) {
            for (const timezone of [undefined, EAST, WEST, 'UTC', 'Etc/UTC']) {
              expect(await asked(face, { ...(timezone ? { timezone } : {}) } as never, zone), `${face}, a ${timezone} query in ${zone}`).toBe(DAYS[zone]);
            }
          }
          expect(await asked(face, { timezone: EAST } as never), `${face}, a Shanghai query with no zone on the context`).toBe(DAYS.UTC);
        }
      }
    } finally {
      scope = undefined;
    }
  });

  // ── A dataset: its scope, its measures, its drill, its draft ───────────────

  const dataset = (extra: Record<string, unknown> = {}) => DatasetSchema.parse({
    name: 'os42999_events', label: 'Events', object: OBJECT, include: [],
    dimensions: [{ name: 'id', field: 'id', type: 'string' }, { name: 'at', field: 'at', type: 'date' }],
    measures: [{ name: 'cnt', aggregate: 'count' }, { name: 'day_cnt', aggregate: 'count', filter: DAY }],
    ...extra,
  });
  const listOf = async (svc: AnalyticsService, ds: unknown, selection: Record<string, unknown>, zone: string, options?: unknown) =>
    svc.queryDataset(ds as never, { dimensions: ['id'], measures: ['cnt'], ...selection } as never, context(zone), options as never);

  it.each([EAST, WEST, 'UTC'])('%s: a dataset\'s filter, a runtime filter and a measure\'s filter hold the zone\'s day', async (zone) => {
    for (const face of FACES) {
      expect(ids((await listOf(faces[face], dataset({ filter: DAY }), {}, zone)).rows), `${face}, dataset filter`).toBe(DAYS[zone]);
      expect(ids((await listOf(faces[face], dataset(), { runtimeFilter: DAY }, zone)).rows), `${face}, runtime filter`).toBe(DAYS[zone]);
      expect(ids((await listOf(faces[face], dataset(), { runtimeFilter: DAY, timezone: zone }, otherThan(zone))).rows), `${face}, the selection's zone`).toBe(DAYS[zone]);
      const measured = (await listOf(faces[face], dataset(), { measures: ['day_cnt'] }, zone)).rows as Array<Record<string, unknown>>;
      expect(ids(measured.filter((r) => Number(r.day_cnt) > 0)), `${face}, measure filter`).toBe(DAYS[zone]);
    }
  });

  it.each([EAST, WEST, 'UTC'])('%s: a window\'s drill bounds list the records the row counted', async (zone) => {
    for (const face of FACES) {
      const answer = await listOf(faces[face], dataset(), { timeDimensions: [{ dimension: 'at', dateRange: ['2026-07-28', '2026-07-28'] }] }, zone);
      expect(ids(answer.rows), face).toBe(DAYS[zone]);
      const { gte, lt } = answer.drillRanges![0].at;
      expect(await found({ at: { $gte: gte, $lt: lt } } as FilterCondition, zone), `${face}, the drill list`).toBe(DAYS[zone]);
    }
  });

  it('the draft preview answers the published faces\' rows', async () => {
    const preview = (declares: boolean) => new AnalyticsService({
      ...(declares ? { sourceFieldMeta: (object: string, field: string) => (object === OBJECT && TYPES[field] ? { type: TYPES[field] } : undefined) } : {}),
      queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }),
      executeAggregate: async () => { throw new Error('the live path ran: the preview did not answer'); },
      draftRowsResolver: async (object: string) => (object === OBJECT ? TEMPORAL_ROWS.map((r) => ({ ...r })) : null),
    } as never);
    const draft = { previewDrafts: true };
    for (const zone of [EAST, WEST, 'UTC']) {
      expect(ids((await listOf(preview(true), dataset(), { runtimeFilter: DAY }, zone, draft)).rows), `${zone}, filter`).toBe(DAYS[zone]);
      const window = { timeDimensions: [{ dimension: 'at', dateRange: ['2026-07-28', '2026-07-28'] }] };
      expect(ids((await listOf(preview(true), dataset(), window, zone, draft)).rows), `${zone}, window`).toBe(DAYS[zone]);
      // Item 13: a column the host names no type for never takes the zone.
      expect(ids((await listOf(preview(false), dataset(), { runtimeFilter: DAY }, zone, draft)).rows), `${zone}, no declared type`).toBe(DAYS.UTC);
    }
  });

  it('engine.aggregate bounds each of its filters in the zone it names, else in the context\'s', async () => {
    const aggregate = async (query: Record<string, unknown>, zone?: string) =>
      ids(((await engine.aggregate(OBJECT, { groupBy: ['id'], aggregations: [{ function: 'count', alias: 'n' }], ...query, context: context(zone) } as never)) as Array<Record<string, unknown>>)
        .filter((r) => Number(r.n) > 0));
    const filtered = { aggregations: [{ function: 'count', alias: 'n', filter: DAY }] };
    const having = {
      aggregations: [{ function: 'count', alias: 'n' }, { function: 'max', field: 'at', alias: 'last' }],
      having: { last: { $gte: '2026-07-28', $lte: '2026-07-28' } },
    };
    for (const position of [{ where: DAY }, filtered, having]) {
      for (const zone of [EAST, WEST]) {
        expect(await aggregate(position, zone), `${Object.keys(position)}, ${zone}`).toBe(DAYS[zone]);
        expect(await aggregate({ ...position, timezone: zone }, otherThan(zone)), `${Object.keys(position)}, its own ${zone}`).toBe(DAYS[zone]);
        expect(await aggregate({ ...position, timezone: 'UTC' }, zone), `${Object.keys(position)}, its own UTC`).toBe(DAYS.UTC);
      }
    }
  });

  it('a relative day is named in the context\'s zone and bounded in the query\'s', async () => {
    // What the ADR's open point states today, pinned so that a change is seen.
    const today = resolveFilterTokens({ at: { $gte: '{today}', $lte: '{today}' } }, { now: new Date(TEMPORAL_NOW), timezone: EAST });
    expect(await asked('objectql', { where: today, timezone: WEST } as never, EAST)).toBe(DAYS[WEST]);
  });
});
