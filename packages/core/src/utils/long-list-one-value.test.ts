// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D3] Which lists are bound as one value, and as what. That both forms
 * answer the same rows is read on real databases, where each list is compiled
 * (`driver-sql`, `service-analytics`).
 */

import { describe, expect, it } from 'vitest';
import { LONG_LIST_MEMBERS, longListAsOneValue, type LongListDialect } from './long-list-one-value.js';

const texts = (n: number): string[] => Array.from({ length: n }, (_, i) => `v${i}`);
const numbers = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const LONG = LONG_LIST_MEMBERS + 1;

/** The test written against `"c"`, and what it bound. */
const written = (dialect: LongListDialect, members: unknown[], negated = false): { sql: string; bound: unknown[] } | undefined => {
  const bound: unknown[] = [];
  const sql = longListAsOneValue(dialect, members)?.('"c"', (value) => `$${bound.push(value)}`, negated);
  return sql === undefined ? undefined : { sql, bound };
};

describe('[ADR-0172 D3] a long list as one bound value', () => {
  it('a list of at most LONG_LIST_MEMBERS keeps its form on both dialects', () => {
    for (const dialect of ['postgres', 'sqlite'] as const) {
      expect(written(dialect, texts(LONG_LIST_MEMBERS - 1))).toBeUndefined();
      expect(written(dialect, texts(LONG_LIST_MEMBERS))).toBeUndefined();
      expect(written(dialect, texts(LONG))).toBeDefined();
    }
  });

  it('PostgreSQL binds the members as an array, a null among them', () => {
    const members = [...texts(LONG), null];
    expect(written('postgres', members)).toEqual({ sql: '"c" = ANY($1)', bound: [members] });
    expect(written('postgres', members, true)?.sql).toBe('"c" <> ALL($1)');
    expect(written('postgres', numbers(LONG))).toBeDefined();
  });

  it('SQLite binds text as one JSON text', () => {
    const members = [...texts(LONG), null, '\u{1F600}', '"\\', ''];
    const { sql, bound } = written('sqlite', members)!;
    expect(sql).toBe('"c" IN (SELECT value FROM json_each($1))');
    expect(bound).toHaveLength(1);
    expect(JSON.parse(String(bound[0]))).toEqual(members);
    expect(written('sqlite', members, true)?.sql).toBe('"c" NOT IN (SELECT value FROM json_each($1))');
  });

  it('SQLite reads numbers as the client binds one: a bound 1 multiplies each, past 32 bits spelled as REAL', () => {
    const { sql, bound } = written('sqlite', [...numbers(LONG), null, 2 ** 31, -(2 ** 31), 12.0625])!;
    expect(sql).toBe('"c" IN (SELECT value * $1 FROM json_each($2))');
    expect(bound[0]).toBe(1);
    expect(String(bound[1])).toMatch(/,1000,null,2147483648\.0,-2147483648,12\.0625\]$/);
    expect(written('sqlite', numbers(LONG), true)?.sql).toBe('"c" NOT IN (SELECT value * $1 FROM json_each($2))');
  });

  it('SQLite: a list that mixes text and numbers, or has a member the JSON would not carry exactly, keeps its form', () => {
    for (const member of ['a\0b', '\ud800', 5, true, 1n, new Date(0), new Uint8Array([1])]) {
      expect(written('sqlite', [...texts(LONG), member]), String(member)).toBeUndefined();
    }
    for (const member of ['5', 1e-300, 1e21, 2 ** 53, 0.1 + 0.2, 3.85524, 123456789012.0625, -0, Number.NaN, Infinity, true, 1n]) {
      expect(written('sqlite', [...numbers(LONG), member]), String(member)).toBeUndefined();
    }
  });

  it('PostgreSQL: bytes and objects (an SQL fragment among them) keep the list its form', () => {
    for (const member of [new Uint8Array([1]), { sql: 'CAST(? AS numeric)' }, [1]]) {
      expect(written('postgres', [...texts(LONG), member])).toBeUndefined();
    }
  });
});
