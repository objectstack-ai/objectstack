// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D3] Which lists are bound as one value, and as what. That both forms
 * answer the same rows is read on real databases, where each list is compiled
 * (`driver-sql`, `service-analytics`).
 */

import { describe, expect, it } from 'vitest';
import { LONG_LIST_MEMBERS, longListAsOneValue } from './long-list-one-value.js';

const texts = (n: number): string[] => Array.from({ length: n }, (_, i) => `v${i}`);
const numbers = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const LONG = LONG_LIST_MEMBERS + 1;

describe('[ADR-0172 D3] a long list as one bound value', () => {
  it('a list of at most LONG_LIST_MEMBERS keeps its form on both dialects', () => {
    for (const dialect of ['postgres', 'sqlite'] as const) {
      expect(longListAsOneValue(dialect, texts(LONG_LIST_MEMBERS - 1), false)).toBeUndefined();
      expect(longListAsOneValue(dialect, texts(LONG_LIST_MEMBERS), false)).toBeUndefined();
      expect(longListAsOneValue(dialect, texts(LONG), false)).toBeDefined();
    }
  });

  it('PostgreSQL binds the members as an array, a null among them', () => {
    const members = [...texts(LONG), null];
    const long = longListAsOneValue('postgres', members, false);
    expect(long?.value).toEqual(members);
    expect(long?.test('"c"', '?', false)).toBe('"c" = ANY(?)');
    expect(long?.test('"c"', '?', true)).toBe('"c" <> ALL(?)');
  });

  it('SQLite binds the members as one JSON text', () => {
    const members = [...texts(LONG), null];
    const long = longListAsOneValue('sqlite', members, false);
    expect(JSON.parse(String(long?.value))).toEqual(members);
    expect(long?.test('"c"', '?', false)).toBe('"c" IN (SELECT value FROM json_each(?))');
    expect(long?.test('"c"', '?', true)).toBe('"c" NOT IN (SELECT value FROM json_each(?))');
  });

  it('SQLite: numbers go as one value only against a column declared numeric', () => {
    expect(longListAsOneValue('sqlite', numbers(LONG), true)).toBeDefined();
    expect(longListAsOneValue('sqlite', numbers(LONG), false)).toBeUndefined();
    expect(longListAsOneValue('postgres', numbers(LONG), false)).toBeDefined();
  });

  it('SQLite: a member JSON would not carry exactly keeps the list its form', () => {
    for (const member of ['a\0b', '\ud800', 1e-300, 1e21, Number.NaN, Infinity, true, 1n, new Date(0), new Uint8Array([1])]) {
      expect(longListAsOneValue('sqlite', [...texts(LONG), member], true), String(member)).toBeUndefined();
    }
    expect(longListAsOneValue('sqlite', [...texts(LONG), '\u{1F600}', '"\\', ''], false)).toBeDefined();
  });

  it('PostgreSQL: bytes and objects (an SQL fragment among them) keep the list its form', () => {
    for (const member of [new Uint8Array([1]), { sql: 'CAST(? AS numeric)' }, [1]]) {
      expect(longListAsOneValue('postgres', [...texts(LONG), member], false)).toBeUndefined();
    }
  });
});
