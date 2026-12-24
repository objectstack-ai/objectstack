// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D3] The unit-grant leaf (`UnitSharedRecordIds`) on the analytics
 * native compiler (`compileScopedFilterToSql`), from the leaf's own
 * description: its conformance cases (`UNIT_SHARED_RECORD_IDS_CASE_SET`), live
 * on SQLite, answer exactly their rows; the write form and a misplaced leaf are
 * refused, `INTERNAL_ERROR` / 500; and the native strategy serves a read scope
 * that carries it. `fixed-read-leaf-native-compile.test.ts` holds the strategies'
 * declines, which ask the engine's recognition whatever the leaf.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectQL, fixedReadLeafClassOfEngine } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { UNIT_SHARED_RECORD_IDS_CASE_SET, UnitSharedRecordIds, isComposedReadableIds, isFixedReadLeaf } from '@objectstack/spec/data';
import type { Cube, FilterCondition } from '@objectstack/spec/data';
import type { AnalyticsQuery } from '@objectstack/spec/contracts';

import { AnalyticsService } from '../analytics-service.js';
import {
  READ_SCOPE_FIXED_READ_LEAF_BRANDS,
  assertReadScopeComparandsRunnable,
  compileScopedFilterToSql,
} from '../read-scope-sql.js';

const S = UNIT_SHARED_RECORD_IDS_CASE_SET;
const REFUSED = { code: 'INTERNAL_ERROR', status: 500 };
const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };

/** Every column a case-set table's rows carry, declared text. */
const fieldsOf = (table: (typeof S.tables)[number]): Record<string, Record<string, unknown>> =>
  Object.fromEntries([...new Set(table.rows.flatMap((row) => Object.keys(row)))].map((name) => [name, { type: 'text', name }]));

/** What a case's `where` holds that this read-only compiler never compiles. */
function unservedIn(value: unknown): 'composed' | 'write-form' | undefined {
  if (isComposedReadableIds(value)) return 'composed';
  if (isFixedReadLeaf(value)) return value.accessLevels === undefined ? undefined : 'write-form';
  if (value === null || typeof value !== 'object') return undefined;
  return Object.values(value).map(unservedIn).find((found) => found !== undefined);
}

type Thrown = (Error & { code?: string; status?: number }) | null;
const thrownBy = (fn: () => unknown): Thrown => {
  try {
    fn();
    return null;
  } catch (e) {
    return e as Thrown;
  }
};
const envelopeOf = (err: Thrown) => ({ code: err?.code, status: err?.status });

const leafOf = (object = 'usrid_doc', user = 'u1') =>
  UnitSharedRecordIds.read({ object, user, recipientType: 'business_unit', organization: 'org_a', units: ['bu_east', 'bu_west'] });

describe('[ADR-0170 D3] the unit-grant leaf on the analytics native compiler', () => {
  let driver: SqliteWasmDriver;
  let engine: ObjectQL;

  const runRawSql = async (sql: string, params: unknown[]): Promise<Record<string, unknown>[]> => {
    const result = await driver.execute(sql.replace(/\$\d+/g, '?'), params);
    return Array.isArray(result) ? result as Record<string, unknown>[] : (result as { rows?: Record<string, unknown>[] } | null)?.rows ?? [];
  };

  beforeAll(async () => {
    driver = new SqliteWasmDriver({ filename: ':memory:' });
    (driver as unknown as { logger: unknown }).logger = quiet;
    await driver.initObjects(S.tables.map((t) => ({ name: t.object, fields: fieldsOf(t) })) as never);
    for (const table of S.tables) for (const row of table.rows) await driver.create(table.object, { ...row });
    engine = new ObjectQL({ logger: quiet });
    engine.registerDriver(driver as never, true);
    await engine.init();
    for (const table of S.tables) engine.registerObject({ name: table.object, label: table.object, fields: fieldsOf(table) } as never);
  });

  afterAll(async () => {
    await driver?.disconnect?.();
  });

  for (const c of S.cases) {
    const unserved = unservedIn(c.where());
    it(`${unserved === undefined ? 'matches' : `refuses (${unserved})`}: ${c.name}`, async () => {
      const compile = () => compileScopedFilterToSql(c.where(), c.object, { object: c.object, dialect: 'sqlite' });
      if (unserved !== undefined) {
        const err = thrownBy(compile);
        expect(err?.status).toBe(500);
        if (unserved === 'write-form') {
          expect(envelopeOf(err)).toEqual(REFUSED);
          expect(err?.message).toContain('UnitSharedRecordIds.read(…)');
        }
        return;
      }
      const { sql, params } = compile();
      // The outer statement's tenant wall is the caller's; the subquery carries none.
      const wall = c.options ? ` AND "${c.object}"."${S.tenantField}" = ?` : '';
      const rows = await runRawSql(
        `SELECT "id" FROM "${c.object}" WHERE (${sql})${wall} ORDER BY "id"`,
        c.options ? [...params, c.options.tenantId] : params,
      );
      expect(rows.map((r) => String(r.id))).toEqual([...c.expected]);
      if (c.holdsLeaf) expect(sql).toContain('IN (SELECT "record_id" FROM "sys_record_share" WHERE');
    });
  }

  it('binds every value and splices none; the person reaches neither the statement nor its parameters', () => {
    const units = ["bu' OR 1=1 --", 'bu_west'];
    const leaf = UnitSharedRecordIds.read({ object: 'usrid_doc', user: 'u-secret-42', recipientType: 'unit_and_subordinates', organization: 'org_a', units });
    const { sql, params } = compileScopedFilterToSql({ id: { $in: leaf } } as FilterCondition, 't', { object: 'usrid_doc' });
    expect(sql).toBe(
      '"t"."id" IN (SELECT "record_id" FROM "sys_record_share" WHERE "object_name" = ? AND "recipient_type" = ? ' +
        'AND "source" = ? AND "organization_id" = ? AND "recipient_id" IN (?, ?) AND "record_id" IS NOT NULL AND "record_id" <> \'\')',
    );
    expect(params).toEqual(['usrid_doc', 'unit_and_subordinates', 'rule', 'org_a', ...units]);
  });

  const MISPLACED: Array<[string, () => unknown]> = [
    ['under $nin', () => ({ id: { $nin: leafOf() } })],
    ['as a list member', () => ({ id: { $in: [leafOf()] } })],
    ['as a bare field value', () => ({ id: leafOf() })],
    ['as a $not operand', () => ({ $not: leafOf() })],
    ['on another field', () => ({ owner: { $in: leafOf() } })],
    ["in another object's scope", () => ({ id: { $in: leafOf('usrid_note') } })],
  ];
  for (const [where, scope] of MISPLACED) {
    it(`a misplaced leaf is refused by the compiler and the engine-bound merge alike: ${where}`, () => {
      for (const err of [
        thrownBy(() => compileScopedFilterToSql(scope() as FilterCondition, 'usrid_doc', { object: 'usrid_doc' })),
        thrownBy(() => assertReadScopeComparandsRunnable(scope(), 'usrid_doc', {
          admitReadableIds: true, admitFixedReadLeaves: READ_SCOPE_FIXED_READ_LEAF_BRANDS, object: 'usrid_doc',
        })),
      ]) {
        expect(envelopeOf(err)).toEqual(REFUSED);
        expect(err?.message).toContain('UnitSharedRecordIds');
        expect(err?.message).not.toContain('bu_east');
      }
    });
  }

  it('the native strategy serves a read scope that carries it, with exactly the case\'s rows', async () => {
    const scope = S.cases.find((c) => c.name.startsWith("the read scope's shape"))!;
    const rawSql = vi.fn(runRawSql);
    const service = new AnalyticsService({
      cubes: [{
        name: 'docs', sql: 'usrid_doc', public: true,
        measures: { n: { sql: '*', type: 'count', title: 'n' } },
        dimensions: { id: { label: 'id', type: 'string', sql: 'id' } },
      } as unknown as Cube],
      logger: quiet,
      queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }),
      getReadScope: () => scope.where(),
      executeRawSql: (_object: string, sql: string, params: unknown[]) => rawSql(sql, params),
      hasObjectMiddleware: () => false,
      sqlDialect: () => 'sqlite' as const,
      fixedReadLeafClassOf: (leaf: any) => fixedReadLeafClassOfEngine(engine, leaf) ?? null,
      judgeFilter: (o: string, w: any, j: any) => engine.judgeFilter(o, w, j),
    });
    const { rows } = await service.query({ cube: 'docs', dimensions: ['id'], measures: ['n'] } as AnalyticsQuery, { userId: 'u1' } as never);
    expect(rows.map((r) => String(r.id)).sort()).toEqual([...scope.expected]);
    expect(rawSql).toHaveBeenCalledTimes(1);
  });
});
