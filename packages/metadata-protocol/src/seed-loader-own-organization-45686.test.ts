// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45686] On a load that names no organization (a publish, where the
 * deployment holds several), a record that names its own organization is
 * written as that organization: the context of its write carries it, so its
 * field defaults, its seed values and its hooks agree on it.
 *
 * The double stands in for the engine on the two facts it builds from the
 * write's context: the time zone (the slot `context-timezone.ts` declares,
 * answering from `tenantId`) and the field default evaluated with it. What
 * the loader owns, and what is pinned here, is which context each row is
 * written with and which one its seed values are evaluated with. The real
 * kernel reading is in the PR that added this file.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SeedLoaderService } from './seed-loader.js';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';

type Row = Record<string, unknown> & { id?: string };
type Context = Record<string, unknown>;

const NOW = '2026-06-15T10:30:00Z';
const ZONES: Record<string, string> = {
  // UTC+14 and UTC-11: at NOW, one day after and one day before UTC.
  '11111111-1111-4111-8111-111111111111': 'Pacific/Kiritimati',
  org_west: 'Pacific/Pago_Pago',
};
const EAST = '11111111-1111-4111-8111-111111111111';
const WEST = 'org_west'; // not an id shape the loader keeps: looked up as a name, then as an id
const DAY = { east: '2026-06-16', utc: '2026-06-15', west: '2026-06-14' };
const CONTEXT_TIMEZONE_SLOT = Symbol.for('objectstack.objectql.contextTimezone');

const dayIn = (zone: string | undefined) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone ?? 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date());

const VISIT = {
  name: 'my_app_visit',
  fields: {
    name: { type: 'text' },
    day: { type: 'text' },
    organization_id: { type: 'lookup', reference: 'sys_organization' },
  },
};
const ORGANIZATION = { name: 'sys_organization', fields: { name: { type: 'text' }, slug: { type: 'text' } } };

function matchesWhere(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`fake engine: unsupported operator ${k}`);
    return row[k] === v;
  });
}

/**
 * Each written row keeps what the engine would make of its context: the day
 * of its field default (`default_day`, evaluated in the context's zone) and
 * the organization a hook reads (`hook_organization`, the context's tenant).
 */
function createEngine(store: Record<string, Row[]>) {
  let idCounter = 0;
  const zoneOf = (context: Context | undefined) =>
    typeof context?.tenantId === 'string' ? ZONES[context.tenantId] : undefined;
  const engine = {
    find: vi.fn(async (object: string, query?: { where?: Record<string, unknown>; limit?: number }) => {
      let rows = store[object] ?? [];
      if (query?.where) rows = rows.filter((r) => matchesWhere(r, query.where!));
      return typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows;
    }),
    insert: vi.fn(async (object: string, data: Row | Row[], options?: { context?: Context }) => {
      const write = (d: Row) => {
        const row = {
          ...d,
          id: d.id ?? `gen-${++idCounter}`,
          default_day: dayIn(zoneOf(options?.context)),
          hook_organization: options?.context?.tenantId ?? null,
        };
        (store[object] ??= []).push(row);
        return row;
      };
      return Array.isArray(data) ? data.map(write) : write(data);
    }),
    count: vi.fn(async (object: string) => (store[object] ?? []).length),
    aggregate: vi.fn(async () => []),
    [CONTEXT_TIMEZONE_SLOT]: async (context: Context) => ({ ...context, timezone: zoneOf(context) }),
  } as unknown as IDataEngine;
  return { engine, store };
}

function createMetadata(): IMetadataService {
  const defs: Record<string, unknown> = { my_app_visit: VISIT, sys_organization: ORGANIZATION };
  return {
    getObject: vi.fn(async (name: string) => defs[name]),
    listObjects: vi.fn(async () => Object.values(defs)),
    register: vi.fn(async () => {}),
    get: vi.fn(async (_type: string, name: string) => defs[name]),
    list: vi.fn(async () => []),
    unregister: vi.fn(async () => {}),
    exists: vi.fn(async () => false),
    listNames: vi.fn(async () => []),
  } as unknown as IMetadataService;
}

const silentLogger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) as never;
const today = { dialect: 'cel', source: 'isoDate(today())' };

function load(engine: IDataEngine, records: Row[], organizationId?: string) {
  return new SeedLoaderService(engine, createMetadata(), silentLogger()).load({
    seeds: [{ object: 'my_app_visit', externalId: 'name', mode: 'upsert', records }],
    config: {
      dryRun: false, haltOnError: false, multiPass: true, defaultMode: 'upsert', batchSize: 1000,
      transaction: false, ...(organizationId ? { organizationId } : {}),
    },
  } as never);
}

/** What one row holds: its seed value, its field default and its hook's organization. */
const written = (store: Record<string, Row[]>): Record<string, unknown[]> =>
  Object.fromEntries((store.my_app_visit ?? []).map((r) => [String(r.name), [r.organization_id, r.day, r.default_day, r.hook_organization]]));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('[#45686] a load that names no organization, where there are two', () => {
  const organizations = () => [
    { id: EAST, name: 'East', slug: 'east' },
    { id: WEST, name: 'West', slug: 'west' },
  ];

  it('writes a record that names its organization, by id or by name, as that organization', async () => {
    const { engine, store } = createEngine({ sys_organization: organizations() });
    const result = await load(engine, [
      { name: 'east by id', day: today, organization_id: EAST },
      { name: 'west by name', day: today, organization_id: 'West' },
      { name: 'west by its id', day: today, organization_id: WEST },
    ]);
    expect(result.errors).toEqual([]);
    expect(written(store)).toEqual({
      'east by id': [EAST, DAY.east, DAY.east, EAST],
      'west by name': [WEST, DAY.west, DAY.west, WEST],
      'west by its id': [WEST, DAY.west, DAY.west, WEST],
    });
  });

  it('CONTROL — a record that names no organization is still refused, and nothing else changes', async () => {
    const { engine, store } = createEngine({ sys_organization: organizations() });
    const result = await load(engine, [{ name: 'nobody', day: today }, { name: 'east', day: today, organization_id: EAST }]);
    expect(result.errors.map((e) => e.field)).toEqual(['organization_id']);
    expect(written(store)).toEqual({ east: [EAST, DAY.east, DAY.east, EAST] });
  });

  it('CONTROL — a record that names an organization no row answers is written with no organization in its context', async () => {
    const { engine, store } = createEngine({ sys_organization: organizations() });
    await load(engine, [{ name: 'ghost', day: today, organization_id: 'Nowhere' }]);
    for (const [organization, day, fieldDefault, hook] of Object.values(written(store))) {
      expect(organization).not.toBe(EAST);
      expect([day, fieldDefault, hook]).toEqual([DAY.utc, DAY.utc, null]);
    }
  });
});

describe('[#45686] CONTROL — a deployment with one organization is unchanged', () => {
  it('a record that names none, or that one, by id or by name, is written as it', async () => {
    const { engine, store } = createEngine({ sys_organization: [{ id: EAST, name: 'East', slug: 'east' }] });
    const result = await load(engine, [
      { name: 'none', day: today },
      { name: 'by id', day: today, organization_id: EAST },
      { name: 'by name', day: today, organization_id: 'East' },
    ]);
    expect(result.errors).toEqual([]);
    expect(written(store)).toEqual({
      none: [EAST, DAY.east, DAY.east, EAST],
      'by id': [EAST, DAY.east, DAY.east, EAST],
      'by name': [EAST, DAY.east, DAY.east, EAST],
    });
  });

  it('a replay for one organization writes a record that names the other as that other', async () => {
    const { engine, store } = createEngine({
      sys_organization: [{ id: EAST, name: 'East', slug: 'east' }, { id: WEST, name: 'West', slug: 'west' }],
    });
    const result = await load(engine, [
      { name: 'mine', day: today },
      { name: 'theirs', day: today, organization_id: EAST },
    ], WEST);
    expect(result.errors).toEqual([]);
    expect(written(store)).toEqual({
      mine: [WEST, DAY.west, DAY.west, WEST],
      theirs: [EAST, DAY.east, DAY.east, EAST],
    });
  });
});
