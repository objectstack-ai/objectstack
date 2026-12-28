// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39312] A literal `$in` / `$nin` list within the dialect ceilings it meets
 * (`sql-driver-in-list-ceiling.ts`).
 *
 * Oracle refuses an IN list of more than 1,000 expressions (ORA-01795) and SQL
 * Server a request of more than 2,100 parameters. Neither server runs here: the
 * Oracle and SQL Server halves are read from `toSQL()` through each dialect's
 * own knex client, offline, and the split shape's ANSWER is measured on a real
 * SQLite database, which evaluates the same `IN` / `NOT IN` / `OR` / `AND`
 * under the same three-valued logic.
 */

import { describe, expect, it } from 'vitest';
import knex, { type Knex } from 'knex';
import { LONG_LIST_MEMBERS } from '@objectstack/core';
import { ReadableIds, type FilterCondition } from '@objectstack/spec/data';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';
import { emitInList, emitNotInValueTest, MSSQL_MAX_REQUEST_PARAMETERS, ORACLE_IN_LIST_MAX_ITEMS } from './sql-driver-in-list-ceiling.js';

class CompileProbe extends SqlDriver {
  constructor(config: Record<string, unknown>, parents: readonly string[] = []) {
    super({ ...config, schemaMode: 'external' } as unknown as SqlDriverConfig);
    this.registerExternalObject({ name: 't', fields: { name: { type: 'text' }, owner_id: { type: 'text' } }, external: { remoteName: 't' } } as any);
    for (const p of parents) {
      this.registerExternalObject({ name: p, fields: { owner_id: { type: 'text' } }, external: { remoteName: p } } as any);
    }
  }
  compileWhere(where: FilterCondition): { sql: string; bindings: readonly unknown[] } {
    const builder: Knex.QueryBuilder = this.getKnex()('t');
    this.applyFilters(builder, where);
    const native = builder.toSQL().toNative();
    return { sql: native.sql, bindings: native.bindings };
  }
}

const ORACLE = { client: 'oracledb', connection: { user: 'nobody', password: 'unused', connectString: '127.0.0.1:1/NONE' } };
const MSSQL = { client: 'mssql', connection: {} };
const PG = { client: 'pg', connection: {} };
const MYSQL = { client: 'mysql2', connection: {} };
const SQLITE = { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true };

const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `r${i}`);
/** The member counts of every IN / NOT IN list in `sql`, in order. */
const listSizes = (sql: string): number[] =>
  [...sql.matchAll(/ (?:not )?in \(([^()]*)\)/g)].map((m) => m[1]!.split(',').length);

describe('[#39312] Oracle: a list longer than one IN list may be is split into lists that each fit', () => {
  it('a $in of 2,500 ids compiles to an OR of three lists of at most 1,000, binding every id once, in order', () => {
    const { sql, bindings } = new CompileProbe(ORACLE).compileWhere({ name: { $in: ids(2_500) } });
    expect(listSizes(sql)).toEqual([1_000, 1_000, 500]);
    expect(sql).toMatch(/^select \* from "t" where \("name" in \(.*\) or "name" in \(.*\) or "name" in \(.*\)\)$/);
    expect(bindings).toEqual(ids(2_500));
  });

  it('a $nin of 2,500 ids compiles to the NULL-safe arm over an AND of three lists of at most 1,000', () => {
    const { sql, bindings } = new CompileProbe(ORACLE).compileWhere({ name: { $nin: ids(2_500) } });
    expect(listSizes(sql)).toEqual([1_000, 1_000, 500]);
    expect(sql).toMatch(/^select \* from "t" where \("name" is null or \("name" not in \(.*\) and "name" not in \(.*\) and "name" not in \(.*\)\)\)$/);
    expect(bindings).toEqual(ids(2_500));
  });

  it('a split $in under $or stays one disjunct of the $or', () => {
    const { sql } = new CompileProbe(ORACLE).compileWhere({ $or: [{ owner_id: 'u1' }, { name: { $in: ids(1_001) } }] });
    expect(listSizes(sql)).toEqual([1_000, 1]);
    expect(sql).toMatch(/^select \* from "t" where \(\("owner_id" = :1\) or \(\("name" in \(.*\) or "name" in \(:1002\)\)\)\)$/);
  });

  it('a list of exactly 1,000 is one list, as before', () => {
    expect(listSizes(new CompileProbe(ORACLE).compileWhere({ name: { $in: ids(ORACLE_IN_LIST_MAX_ITEMS) } }).sql)).toEqual([1_000]);
  });
});

describe('[#39312] SQL Server: a list that alone exceeds the request ceiling is refused, naming it', () => {
  const refusal = (where: FilterCondition): (Error & { code?: string; status?: number }) | undefined => {
    try {
      new CompileProbe(MSSQL).compileWhere(where);
    } catch (e) {
      return e as Error & { code?: string; status?: number };
    }
    return undefined;
  };

  for (const op of ['$in', '$nin'] as const) {
    it(`${op} of 2,101 values: INVALID_FILTER / 400, the message naming the 2,100-parameter ceiling`, () => {
      const err = refusal({ name: { [op]: ids(MSSQL_MAX_REQUEST_PARAMETERS + 1) } } as FilterCondition);
      expect(err?.code).toBe('INVALID_FILTER');
      expect(err?.status).toBe(400);
      expect(err?.message).toMatch(/^This filter's "\$n?in" names a list of 2101 values, and SQL Server accepts at most 2,100 parameters in one request, so the statement can never run\./);
    });
  }

  it('a list of 2,100 compiles as one list; SQL Server is never split', () => {
    const { sql, bindings } = new CompileProbe(MSSQL).compileWhere({ name: { $in: ids(MSSQL_MAX_REQUEST_PARAMETERS) } });
    expect(listSizes(sql)).toEqual([2_100]);
    expect(bindings).toHaveLength(2_100);
  });

  it('measured: the comment thread gate binds 1 + s parameters per parent object (s = its composed scope\'s own)', () => {
    // The gate's leaf: one `{ object_name: P, record_id: { $in: ReadableIds.compose(of(P), scope) } }`
    // branch per registered parent object, ORed. Measured with a one-binding owner scope;
    // `name` stands in for `object_name`, `owner_id` for `record_id`.
    const parents = Array.from({ length: 120 }, (_, i) => `p${i}`);
    const branch = (p: string) => ({
      name: p,
      owner_id: { $in: ReadableIds.compose(ReadableIds.of(p), { owner_id: 'u1' }) },
    });
    const { bindings } = new CompileProbe(MSSQL, parents).compileWhere({ $or: parents.map(branch) } as unknown as FilterCondition);
    expect(bindings).toHaveLength(120 * 2);
  });
});

describe('[#39312] every other dialect, and every list within the ceiling, compiles byte-identically', () => {
  const plain = (config: Record<string, unknown>, op: 'in' | 'nin', n: number): string => {
    const k = knex(config as Knex.Config);
    const b = k('t');
    if (op === 'in') b.whereIn('name', ids(n));
    else b.where((qb) => { qb.whereNull('name'); qb.orWhereNotIn('name', ids(n)); });
    const sql = b.toSQL().toNative().sql;
    void k.destroy();
    return sql;
  };
  const cases: Array<[string, Record<string, unknown>, number]> = [
    ['sqlite within the long-list size', SQLITE, LONG_LIST_MEMBERS], ['postgres within the long-list size', PG, LONG_LIST_MEMBERS],
    ['mysql', MYSQL, 2_500],
    ['mssql', MSSQL, 2_100], ['oracle within the list ceiling', ORACLE, 1_000],
  ];
  for (const [name, config, n] of cases) {
    it(`${name}: $in and $nin of ${n}`, () => {
      const d = new CompileProbe(config);
      expect(d.compileWhere({ name: { $in: ids(n) } }).sql).toBe(plain(config, 'in', n));
      expect(d.compileWhere({ name: { $nin: ids(n) } }).sql).toBe(plain(config, 'nin', n));
    });
  }
});

describe('[#39312] the split shape answers what the one long list answers (measured on SQLite)', () => {
  const SPLIT = { isOracle: true, isMssql: false, isMysql: false } as const;
  const ROWS = 3_000;
  const withTable = async (run: (k: Knex) => Promise<void>): Promise<void> => {
    const k = knex(SQLITE as Knex.Config);
    try {
      await k.schema.createTable('t', (tb) => { tb.integer('n'); tb.string('k').nullable(); });
      // Every seventh row has no value: `$nin` holds vacuously for it (the NULL-safe arm).
      const rows = Array.from({ length: ROWS }, (_, n) => ({ n, k: n % 7 === 0 ? null : `r${n}` }));
      for (let i = 0; i < rows.length; i += 200) await k('t').insert(rows.slice(i, i + 200));
      await run(k);
    } finally {
      await k.destroy();
    }
  };
  const answer = async (q: Knex.QueryBuilder): Promise<number[]> => (await q.select('n').orderBy('n')).map((r: { n: number }) => r.n);
  // 2,400 members, every third id plus ids no row holds — three lists once split.
  const list = [...ids(ROWS).filter((_, i) => i % 3 !== 0).slice(0, 1_900), ...Array.from({ length: 500 }, (_, i) => `absent${i}`)];

  it('$in', async () => {
    await withTable(async (k) => {
      const split = await answer(k('t').where((qb) => emitInList(qb, 'and', 'k', list, SPLIT)));
      expect(split).toEqual(await answer(k('t').whereIn('k', list)));
      expect(split.length).toBe(list.filter((v) => v.startsWith('r') && Number(v.slice(1)) % 7 !== 0).length);
    });
  });

  it('$nin, NULL-safe', async () => {
    await withTable(async (k) => {
      const split = await answer(k('t').where((qb) => { qb.whereNull('k'); emitNotInValueTest(qb, 'k', list, SPLIT); }));
      expect(split).toEqual(await answer(k('t').where((qb) => { qb.whereNull('k'); qb.orWhereNotIn('k', list); })));
      expect(split.length).toBeGreaterThan(0);
    });
  });
});
