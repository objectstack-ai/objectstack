// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Two read-scope rules on the native-SQL face, executed on SQLite.
 *
 * 1. The native face's read-scope merge passes the same engine admission judge
 *    (`IObjectQLEngine.judgeFilter`) as every other engine-bound merge: a scope
 *    the engine refuses is refused here too, `READ_SCOPE_COMPILE_FAILED` / 500,
 *    before any statement runs. A host with no judge keeps the behaviour it had.
 * 2. A read-scope leaf on a field declared multi-valued or JSON-stored compiles
 *    with membership semantics (`$contains` / `$notContains` / `$empty`) or is
 *    refused, `READ_SCOPE_COMPILE_FAILED` / 500. It never compiles as a plain
 *    scalar comparison. The null tests and the empty `$in` keep compiling.
 *
 * One `SqliteWasmDriver` behind a real `ObjectQL`; the native face runs its
 * statement on that database, and the judge is that engine's own.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import type { AnalyticsQuery } from '@objectstack/spec/contracts';
import type { Cube, FilterCondition, ValueShapeFieldDef } from '@objectstack/spec/data';

import { AnalyticsService } from '../analytics-service.js';
import { compileScopedFilterToSql } from '../read-scope-sql.js';

const OBJECT = 'nra_item';

const FIELDS: Record<string, Record<string, unknown>> = {
  id: { type: 'text', name: 'id' },
  label: { type: 'text', name: 'label' },
  closed_on: { type: 'date', name: 'closed_on' },
  tags: { type: 'tags', name: 'tags' },
  owners: { type: 'lookup', name: 'owners', reference: 'nra_owner', multiple: true },
  doc: { type: 'json', name: 'doc' },
};

const SHAPES: Record<string, ValueShapeFieldDef> = Object.fromEntries(
  Object.entries(FIELDS).map(([name, f]) => [name, { type: String(f.type), multiple: f.multiple === true }]),
);

const ROWS = [
  { id: 'r1', label: 'a', closed_on: '2026-01-10', tags: ['hidden'], owners: ['u1'], doc: ['hidden'] },
  { id: 'r2', label: 'b', closed_on: '2026-02-10', tags: ['open'], owners: ['u2'], doc: ['open'] },
  { id: 'r3', label: 'c', closed_on: '2026-03-10', tags: ['hidden', 'open'], owners: ['u1', 'u2'], doc: ['hidden', 'open'] },
  { id: 'r4', label: null, closed_on: null, tags: null, owners: null, doc: null },
];

const CUBE: Cube = {
  name: OBJECT,
  title: 'Items',
  sql: OBJECT,
  measures: { total: { label: 'Total', type: 'count', sql: '*' } },
  dimensions: { id: { label: 'Id', type: 'string', sql: 'id' } },
  public: true,
} as unknown as Cube;

const QUERY = { cube: OBJECT, measures: ['total'], dimensions: ['id'] } as AnalyticsQuery;
const CALLER = { userId: 'u1' } as never;

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };

interface CodedError extends Error {
  code?: unknown;
  status?: unknown;
}

const envelopeOf = (e: CodedError | undefined) => ({ code: e?.code, status: e?.status });
const REFUSED = { code: 'READ_SCOPE_COMPILE_FAILED', status: 500 };
const ids = (rows: Array<Record<string, unknown>>): string[] => rows.map((r) => String(r.id)).sort();

function thrownBy(fn: () => unknown): CodedError | undefined {
  try {
    fn();
    return undefined;
  } catch (e) {
    return e as CodedError;
  }
}

describe('read-scope rules on the native-SQL face, executed on SQLite', () => {
  let driver: SqliteWasmDriver;
  let engine: ObjectQL;
  let scope: unknown;

  const runRawSql = async (sql: string, params: unknown[]): Promise<Record<string, unknown>[]> => {
    const result = await driver.execute(sql.replace(/\$\d+/g, '?'), params as unknown[]);
    if (Array.isArray(result)) return result as Record<string, unknown>[];
    if (result && typeof result === 'object' && 'rows' in (result as Record<string, unknown>)) {
      return (result as { rows: Record<string, unknown>[] }).rows;
    }
    return [];
  };

  /** A native-face service; `judged` wires the engine's own judge. */
  function nativeService(judged: boolean) {
    const rawSql = vi.fn(runRawSql);
    const service = new AnalyticsService({
      cubes: [CUBE],
      logger: quiet,
      queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: true, inMemory: false }),
      getReadScope: () => (scope ?? undefined) as FilterCondition | undefined,
      sourceFieldMeta: (object: string, field: string) => (object === OBJECT ? SHAPES[field] : undefined),
      sqlDialect: () => 'sqlite' as const,
      hasObjectMiddleware: () => false,
      executeRawSql: (_object: string, sql: string, params: unknown[]) => rawSql(sql, params),
      executeAggregate: async () => {
        throw new Error('the native face must not hand this query to the engine path');
      },
      ...(judged ? { judgeFilter: (o: string, w: any, j: any) => engine.judgeFilter(o, w, j) } : {}),
    } as never);
    return { service, rawSql };
  }

  async function outcome(service: AnalyticsService, s: unknown): Promise<{ rows?: string[]; refusal?: CodedError }> {
    scope = s;
    try {
      return { rows: ids((await service.query(QUERY, CALLER)).rows) };
    } catch (e) {
      return { refusal: e as CodedError };
    }
  }

  beforeAll(async () => {
    driver = new SqliteWasmDriver({ filename: ':memory:' });
    (driver as unknown as { logger: unknown }).logger = quiet;
    await driver.initObjects([{ name: OBJECT, fields: FIELDS }] as never);
    for (const row of ROWS) await driver.create(OBJECT, { ...row });
    engine = new ObjectQL({ logger: quiet });
    engine.registerDriver(driver as never, true);
    await engine.init();
    engine.registerObject({ name: OBJECT, label: 'Item', fields: FIELDS } as never);
  });

  afterAll(async () => {
    await driver?.disconnect?.();
  });

  afterEach(() => {
    scope = undefined;
  });

  describe('rule 1: the native read-scope merge passes the engine admission judge', () => {
    it('a scope the engine refuses is refused before any statement runs', async () => {
      const refusedScope = { closed_on: { $lt: 'RESTRICTED-NOT-A-DATE' } };
      expect(engine.judgeFilter(OBJECT, refusedScope as never, { operation: 'aggregate' }).ok, 'the engine refuses it').toBe(false);
      const { service, rawSql } = nativeService(true);
      const { rows, refusal } = await outcome(service, refusedScope);
      expect(rows, 'the scope must not be served').toBeUndefined();
      expect(envelopeOf(refusal)).toEqual(REFUSED);
      expect(rawSql).not.toHaveBeenCalled();
    });

    it('a scope the engine admits is served natively with exactly its rows', async () => {
      const { service, rawSql } = nativeService(true);
      const { rows, refusal } = await outcome(service, { closed_on: { $lt: '2026-02-01' } });
      expect(refusal).toBeUndefined();
      expect(rows).toEqual(['r1']);
      expect(rawSql).toHaveBeenCalledTimes(1);
    });

    it('a host with no judge keeps the behaviour it had', async () => {
      const { service, rawSql } = nativeService(false);
      const { refusal } = await outcome(service, { closed_on: { $lt: '2026-02-01' } });
      expect(refusal).toBeUndefined();
      expect(rawSql).toHaveBeenCalledTimes(1);
    });
  });

  describe('rule 2: a read-scope leaf on a multi-value field is membership or refused, never a scalar comparison', () => {
    const MULTI = ['tags', 'owners', 'doc'] as const;
    const SCALAR_LEAVES: Array<[string, (f: string) => Record<string, unknown>]> = [
      ['implicit equality', (f) => ({ [f]: 'hidden' })],
      ['$eq', (f) => ({ [f]: { $eq: 'hidden' } })],
      ['$ne', (f) => ({ [f]: { $ne: 'hidden' } })],
      ['$in', (f) => ({ [f]: { $in: ['open'] } })],
      ['$nin', (f) => ({ [f]: { $nin: ['hidden'] } })],
      ['$gt', (f) => ({ [f]: { $gt: 'a' } })],
      ['$gte', (f) => ({ [f]: { $gte: 'a' } })],
      ['$lt', (f) => ({ [f]: { $lt: 'z' } })],
      ['$lte', (f) => ({ [f]: { $lte: 'z' } })],
      ['$between', (f) => ({ [f]: { $between: ['a', 'z'] } })],
      ['$startsWith', (f) => ({ [f]: { $startsWith: '["open' } })],
      ['$endsWith', (f) => ({ [f]: { $endsWith: 'open"]' } })],
      ['$ne under $not', (f) => ({ $not: { [f]: { $ne: 'hidden' } } })],
      ['$nin under $or', (f) => ({ $or: [{ label: 'zzz' }, { [f]: { $nin: ['hidden'] } }] })],
    ];
    const compile = (s: unknown) =>
      compileScopedFilterToSql(s as FilterCondition, OBJECT, {
        object: OBJECT,
        dialect: 'sqlite',
        declaredValueShape: (field) => SHAPES[field],
      });

    for (const field of MULTI) {
      for (const [name, leaf] of SCALAR_LEAVES) {
        it(`${field}: a ${name} leaf is refused by the compiler`, () => {
          expect(envelopeOf(thrownBy(() => compile(leaf(field))))).toEqual(REFUSED);
        });
      }
    }

    for (const judged of [false, true]) {
      for (const op of ['$ne', '$nin'] as const) {
        it(`a ${op} leaf on a multi-value field is refused on the native face before any statement runs (${judged ? 'judged' : 'unjudged'} host)`, async () => {
          const { service, rawSql } = nativeService(judged);
          const s = op === '$ne' ? { tags: { $ne: 'hidden' } } : { tags: { $nin: ['hidden'] } };
          const { rows, refusal } = await outcome(service, s);
          expect(rows, 'the scope must not be served').toBeUndefined();
          expect(envelopeOf(refusal)).toEqual(REFUSED);
          expect(rawSql).not.toHaveBeenCalled();
        });
      }
    }

    it('the membership negation is served with exactly its rows', async () => {
      const { service } = nativeService(true);
      const { rows, refusal } = await outcome(service, { tags: { $notContains: 'hidden' } });
      expect(refusal).toBeUndefined();
      expect(rows).toEqual(['r2', 'r4']);
    });

    it('the null tests and the empty $in still compile on a multi-value field', () => {
      for (const s of [{ tags: null }, { tags: { $eq: null } }, { tags: { $ne: null } }, { tags: { $in: [] } }, { tags: { $null: true } }]) {
        expect(thrownBy(() => compile(s)), JSON.stringify(s)).toBeUndefined();
      }
    });

    it('a scalar comparison on a single-value field still compiles', () => {
      for (const s of [{ label: { $ne: 'a' } }, { label: { $nin: ['a'] } }, { label: 'a' }]) {
        expect(thrownBy(() => compile(s)), JSON.stringify(s)).toBeUndefined();
      }
    });

    it('a host that names no declared shape is not judged', () => {
      expect(thrownBy(() => compileScopedFilterToSql({ tags: { $ne: 'hidden' } } as FilterCondition, OBJECT, { dialect: 'sqlite' }))).toBeUndefined();
    });
  });
});
