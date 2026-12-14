// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A read-scope leaf on a SINGLE-VALUE media column the storing driver still
 * keeps as JSON (the ADR-0104 dual-encoding window, `jsonColumnFieldClass`
 * answering `'single-value-media'`) is never compiled as a scalar comparison:
 * it is refused with `READ_SCOPE_COMPILE_FAILED` / 500, as a scalar comparison
 * on a field declared multi-valued or JSON-stored already is. The `where` door
 * refuses the same leaves on the same class of column.
 *
 * Driven through the production composition, as the `where` door's suite is: a
 * real `AnalyticsServicePlugin` over a real engine and `SqlDriver` (SQLite),
 * whose media columns have not moved, so the driver answers the class itself.
 * The native face executes; the ObjectQL face's `/analytics/sql` echo compiles
 * the same scope through the same compiler.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { AnalyticsQuery } from '@objectstack/spec/contracts';
import type { Cube, FilterCondition } from '@objectstack/spec/data';

import { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { compileScopedFilterToSql } from '../read-scope-sql.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'rsmc_item';

const ROWS = [
  { id: 'r1', label: 'a', pic: 'file_1', doc: 'file_1' },
  { id: 'r2', label: 'b', pic: 'file_2', doc: 'file_2' },
  { id: 'r3', label: 'c', pic: null, doc: null },
  { id: 'r4', label: 'd', pic: null, doc: null },
] as const;

const CUBE: Cube = {
  name: OBJECT,
  title: 'Items',
  sql: OBJECT,
  measures: { total: { label: 'Total', type: 'count', sql: '*' } },
  dimensions: { label: { label: 'Label', type: 'string', sql: 'label' } },
  public: true,
} as unknown as Cube;

const QUERY = { cube: OBJECT, measures: ['total'], dimensions: ['label'] } as AnalyticsQuery;
const CALLER = { userId: 'u1' } as never;

/** The single-value media fields: an `image` and a `file`, declared scalar. */
const MEDIA_FIELDS = ['pic', 'doc'] as const;

const SCALAR_LEAVES: Array<[string, (f: string) => Record<string, unknown>]> = [
  ['implicit equality', (f) => ({ [f]: 'file_1' })],
  ['$eq', (f) => ({ [f]: { $eq: 'file_1' } })],
  ['$ne', (f) => ({ [f]: { $ne: 'file_1' } })],
  ['$in', (f) => ({ [f]: { $in: ['file_2'] } })],
  ['$nin', (f) => ({ [f]: { $nin: ['file_1'] } })],
  ['$gt', (f) => ({ [f]: { $gt: 'a' } })],
  ['$lte', (f) => ({ [f]: { $lte: 'z' } })],
  ['$between', (f) => ({ [f]: { $between: ['a', 'z'] } })],
  ['$startsWith', (f) => ({ [f]: { $startsWith: 'file' } })],
  ['$ne under $not', (f) => ({ $not: { [f]: { $ne: 'file_1' } } })],
  ['$nin under $or', (f) => ({ $or: [{ label: 'zzz' }, { [f]: { $nin: ['file_1'] } }] })],
];

const quiet = { debug() {}, info() {}, warn() {}, error() {}, trace() {}, fatal() {}, child() { return quiet; } };

interface CodedError extends Error {
  code?: unknown;
  status?: unknown;
}

const envelopeOf = (e: CodedError | undefined) => ({ code: e?.code, status: e?.status });
const REFUSED = { code: 'READ_SCOPE_COMPILE_FAILED', status: 500 };

function thrownBy(fn: () => unknown): CodedError | undefined {
  try {
    fn();
    return undefined;
  } catch (e) {
    return e as CodedError;
  }
}

async function settled<T>(p: Promise<T>): Promise<{ value?: T; refusal?: CodedError }> {
  try {
    return { value: await p };
  } catch (e) {
    return { refusal: e as CodedError };
  }
}

describe('a read-scope leaf on a single-value media column stored as JSON is refused, never a scalar comparison', () => {
  let engine: ObjectQL;
  let scope: FilterCondition | undefined;
  const services = {} as Record<'native' | 'objectql', AnalyticsService>;

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
    engine = new ObjectQL({ logger: quiet } as never);
    engine.registerDriver(driver as never, true);
    await engine.init();
    engine.registry.registerObject({
      name: OBJECT,
      label: 'Item',
      fields: {
        label: { name: 'label', type: 'text' },
        pic: { name: 'pic', type: 'image' },
        doc: { name: 'doc', type: 'file' },
      },
    } as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine as never);
    for (const row of ROWS) await engine.insert(OBJECT, { ...row } as never);

    for (const [face, caps] of [
      ['native', undefined],
      ['objectql', () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false })],
    ] as const) {
      const registered: Record<string, unknown> = {};
      const provided: Record<string, unknown> = { data: engine };
      await new AnalyticsServicePlugin({
        cubes: [CUBE],
        getReadScope: (object: string) => (object === OBJECT ? scope : undefined),
        ...(caps ? { queryCapabilities: caps } : {}),
      } as never).init({
        getService: (name: string) => provided[name] ?? registered[name],
        registerService: (name: string, svc: unknown) => { registered[name] = svc; },
        replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
        hook: () => {},
        logger: quiet,
      } as never);
      services[face] = registered.analytics as AnalyticsService;
    }
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  afterEach(() => {
    scope = undefined;
  });

  const nativeLabels = async (s: FilterCondition | undefined) => {
    scope = s;
    const { value, refusal } = await settled(services.native.query(QUERY, CALLER));
    return { labels: value?.rows.map((r) => String(r.label)).sort(), refusal };
  };

  it('CONTROL: the storing driver reads both media columns as the single-value media class', () => {
    const driver = engine.getDriverForObject(OBJECT) as unknown as { jsonColumnFieldClass(t: string, f: string): unknown };
    expect(MEDIA_FIELDS.map((f) => driver.jsonColumnFieldClass(OBJECT, f))).toEqual(['single-value-media', 'single-value-media']);
  });

  it('CONTROL: a scalar comparison on a text column is served natively with exactly its rows', async () => {
    const { labels, refusal } = await nativeLabels({ label: { $ne: 'a' } } as FilterCondition);
    expect(refusal).toBeUndefined();
    expect(labels).toEqual(['b', 'c', 'd']);
  });

  for (const field of MEDIA_FIELDS) {
    for (const [name, leaf] of SCALAR_LEAVES) {
      it(`${field}: a ${name} leaf is refused on the native face`, async () => {
        const { labels, refusal } = await nativeLabels(leaf(field) as FilterCondition);
        expect(labels, 'the scope must not be served').toBeUndefined();
        expect(envelopeOf(refusal)).toEqual(REFUSED);
      });
    }

    it(`${field}: a $ne leaf is refused by the /analytics/sql echo`, async () => {
      scope = { [field]: { $ne: 'file_1' } } as FilterCondition;
      const { value, refusal } = await settled(services.objectql.generateSql(QUERY, CALLER));
      expect(value, 'the echo must not print the scope').toBeUndefined();
      expect(envelopeOf(refusal)).toEqual(REFUSED);
    });
  }

  describe('the compiler, given the storing driver\'s class', () => {
    const classOf = (field: string) => (field === 'pic' ? ('single-value-media' as const) : undefined);
    const compile = (s: unknown, jsonColumnFieldClass: ((f: string) => unknown) | null = classOf) =>
      compileScopedFilterToSql(s as FilterCondition, OBJECT, {
        object: OBJECT,
        dialect: 'sqlite',
        declaredValueShape: (field) => ({ type: field === 'pic' ? 'image' : 'text', multiple: false }),
        ...(jsonColumnFieldClass ? { jsonColumnFieldClass: jsonColumnFieldClass as never } : {}),
      });

    it('refuses every scalar leaf on the media column', () => {
      for (const [name, leaf] of SCALAR_LEAVES) {
        expect(envelopeOf(thrownBy(() => compile(leaf('pic')))), name).toEqual(REFUSED);
      }
    });

    it('still compiles the null tests and the empty $in on the media column', () => {
      for (const s of [{ pic: null }, { pic: { $eq: null } }, { pic: { $ne: null } }, { pic: { $in: [] } }]) {
        expect(thrownBy(() => compile(s)), JSON.stringify(s)).toBeUndefined();
      }
    });

    it('still compiles a scalar leaf on a column the driver does not name', () => {
      expect(thrownBy(() => compile({ label: { $ne: 'a' } }))).toBeUndefined();
    });

    it('does not judge the column when the caller cannot answer', () => {
      expect(thrownBy(() => compile({ pic: { $ne: 'file_1' } }, null))).toBeUndefined();
      expect(thrownBy(() => compile({ pic: { $ne: 'file_1' } }, () => { throw new Error('no answer'); }))).toBeUndefined();
    });
  });
});
