// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D3] A long list in a read scope is one bound value on PostgreSQL and
 * SQLite, in the unit-grant leaf and in the scope's own `$in` / `$nin`, by the
 * rule `driver-sql` compiles with (`@objectstack/core`, `long-list-one-value.ts`).
 *
 * The compiled scope is run on the driver of each cell. The reference is the same
 * list asked in runs short enough to keep the old form, their answers joined.
 * The PostgreSQL cell runs where `OS_TEST_POSTGRES_URL` is set, as CI's Temporal
 * Conformance job sets it for this package, and is a named skip elsewhere.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LONG_LIST_MEMBERS } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { UnitSharedRecordIds, type FilterCondition } from '@objectstack/spec/data';
import { compileScopedFilterToSql, type ReadScopeCompileOptions } from '../read-scope-sql.js';

const TABLE = 'analytics_long_list';
const GRANTS = 'sys_record_share';
const ROWS = 120;

const units = (n: number) => Array.from({ length: n }, (_, i) => `bu_${i}`);
const labels = (n: number) => Array.from({ length: n }, (_, i) => `t${i * 2}`);
const amounts = (n: number) => Array.from({ length: n }, (_, i) => i * 2 - 10);
const leaf = (set: string[]) =>
  UnitSharedRecordIds.read({ object: TABLE, user: 'u1', recipientType: 'business_unit', organization: 'org_a', units: set });

const TYPES: Record<string, string> = { label: 'text', amount: 'number', loose: 'number' };
const optionsOf = (dialect: string | undefined): ReadScopeCompileOptions => ({
  object: TABLE,
  dialect,
  declaredValueShape: (field) => (TYPES[field] === undefined ? undefined : { type: TYPES[field] }) as never,
});
const compile = (scope: unknown, dialect: string | undefined) =>
  compileScopedFilterToSql(scope as FilterCondition, TABLE, optionsOf(dialect));

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const CELLS: { label: string; dialect: 'sqlite' | 'postgres'; driver: (() => any) | null }[] = [
  { label: 'sqlite', dialect: 'sqlite', driver: () => new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any) },
  { label: 'sqlite in WebAssembly', dialect: 'sqlite', driver: () => new SqliteWasmDriver({ filename: ':memory:' }) },
  {
    label: PG_URL ? 'live postgres' : 'live postgres (skipped: set OS_TEST_POSTGRES_URL to run this cell)',
    dialect: 'postgres',
    // A schema of its own: other suites make a `sys_record_share` too.
    driver: PG_URL ? () => new SqlDriver({ client: 'pg', connection: PG_URL, searchPath: [TABLE] } as any) : null,
  },
];

for (const cell of CELLS) {
  describe.skipIf(!cell.driver)(`[ADR-0172 D3] a long list in a read scope, ${cell.label}`, () => {
    let driver: any;

    const rowsOf = (result: any): any[] => (Array.isArray(result) ? result : result.rows);
    const idsOf = async (scope: unknown): Promise<string[]> => {
      const { sql, params } = compile(scope, cell.dialect);
      const result = await driver.execute(`SELECT "id" FROM "${TABLE}" WHERE ${sql}`, params);
      return rowsOf(result).map((r) => String(r.id)).sort();
    };
    const inRuns = async (scopeOf: (run: any[]) => unknown, list: readonly unknown[], negated: boolean): Promise<string[]> => {
      let joined: string[] | undefined;
      for (let i = 0; i < list.length; i += LONG_LIST_MEMBERS) {
        const part = await idsOf(scopeOf(list.slice(i, i + LONG_LIST_MEMBERS)));
        joined = joined === undefined ? part : negated ? joined.filter((id) => part.includes(id)) : [...new Set([...joined, ...part])];
      }
      return joined!.sort();
    };

    beforeAll(async () => {
      driver = cell.driver!();
      if (cell.dialect === 'postgres') {
        await driver.execute(`drop schema if exists ${TABLE} cascade`);
        await driver.execute(`create schema ${TABLE}`);
      }
      const text = { type: 'text', maxLength: 100 };
      await driver.initObjects([
        { name: TABLE, fields: { label: text, amount: { type: 'number' } } },
        { name: GRANTS, fields: Object.fromEntries(['object_name', 'record_id', 'recipient_type', 'recipient_id', 'access_level', 'source', 'organization_id'].map((f) => [f, text])) },
      ]);
      await driver.bulkCreate(TABLE, [...Array.from({ length: ROWS }, (_, i) => ({ id: `r${i}`, label: `t${i}`, amount: i - 10 })), { id: 'empty' }]);
      // Declared a number, stored as text, each spelling a client may bind a number as.
      await driver.execute(`alter table "${TABLE}" add column loose varchar(40)`);
      for (let i = 0; i < ROWS; i++) {
        await driver.execute(`update "${TABLE}" set loose = '${i % 4 ? i : `${i}.0`}' where id = 'r${i}'`);
      }
      await driver.bulkCreate(GRANTS, Array.from({ length: ROWS / 2 }, (_, i) => ({
        id: `g${i}`, object_name: TABLE, record_id: `r${i}`, recipient_type: 'business_unit', recipient_id: `bu_${i * 50}`,
        access_level: 'read', source: 'rule', organization_id: 'org_a',
      })));
    }, 60_000);

    afterAll(async () => {
      if (cell.dialect === 'postgres') await driver?.execute(`drop schema if exists ${TABLE} cascade`).catch(() => {});
      await driver?.disconnect?.();
    });

    for (const n of [LONG_LIST_MEMBERS - 1, LONG_LIST_MEMBERS, LONG_LIST_MEMBERS + 1, 2_500]) {
      it(`${n} members: the rows of the list in short runs, from the leaf and from the scope's own lists`, async () => {
        const cases: [string, (list: any[]) => unknown, unknown[], boolean][] = [
          ['leaf', (set) => ({ id: { $in: leaf(set) } }), units(n), false],
          ['text $in', (list) => ({ label: { $in: list } }), labels(n), false],
          ['text $nin', (list) => ({ label: { $nin: list } }), labels(n), true],
          ['number $in', (list) => ({ amount: { $in: list } }), amounts(n), false],
          ['number $nin', (list) => ({ amount: { $nin: list } }), amounts(n), true],
          ['number $in, stored as text', (list) => ({ loose: { $in: list } }), amounts(n), false],
          ['number $nin, stored as text', (list) => ({ loose: { $nin: list } }), amounts(n), true],
        ];
        for (const [name, scopeOf, list, negated] of cases) {
          const answer = await idsOf(scopeOf(list));
          expect(answer, name).toEqual(await inRuns(scopeOf, list, negated));
          expect(answer.length, name).toBeGreaterThan(0);
          const { params } = compile(scopeOf(list), cell.dialect);
          expect(params.length > 100, name).toBe(n <= LONG_LIST_MEMBERS);
        }
      });
    }

    it('one statement with three long lists, together past the values it may bind, is answered', async () => {
      const scope = { $or: [{ id: { $in: leaf(units(30_000)) } }, { label: { $in: labels(30_000) }, amount: { $in: amounts(30_000) } }] };
      const shared = Array.from({ length: ROWS / 2 }, (_, i) => `r${i}`);
      const listed = Array.from({ length: ROWS / 2 }, (_, i) => `r${i * 2}`);
      expect(await idsOf(scope)).toEqual([...new Set([...shared, ...listed])].sort());
    });
  });
}

describe('[ADR-0172 D3] the lists that keep their form', () => {
  const LONG = LONG_LIST_MEMBERS + 1;
  const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');

  it('at the size, every dialect compiles one placeholder a member', () => {
    for (const dialect of ['postgres', 'sqlite', 'mysql', undefined]) {
      expect(compile({ label: { $in: labels(LONG_LIST_MEMBERS) } }, dialect).sql).toContain(` IN (${marks(LONG_LIST_MEMBERS)})`);
      expect(compile({ id: { $in: leaf(units(LONG_LIST_MEMBERS)) } }, dialect).sql).toContain(` IN (${marks(LONG_LIST_MEMBERS)})`);
    }
  });

  it('MySQL, and a host that names no dialect, keep it at any length', () => {
    for (const dialect of ['mysql', undefined]) {
      expect(compile({ label: { $in: labels(LONG) } }, dialect).sql).toContain(` IN (${marks(LONG)})`);
      expect(compile({ id: { $in: leaf(units(LONG)) } }, dialect).sql).toContain(` IN (${marks(LONG)})`);
    }
  });

  it('PostgreSQL: a fraction beside an integer-stored field keeps the cast list', () => {
    const { sql } = compileScopedFilterToSql({ stars: { $in: [...amounts(LONG), 3.5] } } as FilterCondition, TABLE, {
      object: TABLE, dialect: 'postgres', declaredValueShape: () => ({ type: 'rating' }) as never,
    });
    expect(sql).toContain('IN (CAST(? AS numeric), ');
  });
});
