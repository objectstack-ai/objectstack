// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A small in-memory engine for the resolver's suites: tables as rows, a `where`
 * of equalities, `$in` lists, `$lte` / `$gt` / `$lt` on a datetime (compared as
 * SQLite does, a number before every text), `$or` and `$and` answered as written
 * (a predicate it is not given is one it does not apply, so a missing
 * organization predicate shows; one it does not know throws), the first `orderBy`
 * ascending, the `limit` of the read, and a count of the reads made per object.
 */

import type { ResolverEngine } from './resolver.js';

type Row = Record<string, unknown>;
export type HierarchyTables = Record<string, Row[]>;

export interface HierarchyWorld {
  readonly engine: ResolverEngine;
  readonly tables: HierarchyTables;
  /** Every object read since the last {@link reset}, in order. */
  readonly reads: string[];
  reset(): void;
}

const held = (value: unknown): string =>
  value instanceof Date ? value.toISOString() : typeof value === 'number' ? '' : String(value);

function holds(value: unknown, want: unknown): boolean {
  if (want === null) return value == null;
  if (typeof want !== 'object' || want instanceof Date) return value === want;
  return Object.entries(want).every(([op, operand]) => {
    if (op === '$in') return (operand as unknown[]).includes(value);
    if (op === '$lte') return value != null && held(value) <= held(operand);
    if (op === '$gt') return value != null && held(value) > held(operand);
    if (op === '$lt') return value != null && held(value) < held(operand);
    throw new Error(`hierarchyWorld: no predicate ${op}`);
  });
}

const matches = (row: Row, where: Row): boolean =>
  Object.entries(where).every(([key, want]) => {
    if (key === '$and') return (want as Row[]).every((part) => matches(row, part));
    if (key === '$or') return (want as Row[]).some((part) => matches(row, part));
    return holds(row[key], want);
  });

export function hierarchyWorld(tables: HierarchyTables): HierarchyWorld {
  const reads: string[] = [];
  return {
    tables,
    reads,
    reset: () => { reads.length = 0; },
    engine: {
      async find(object, query) {
        reads.push(object);
        const { where = {}, fields, orderBy, limit } =
          (query ?? {}) as { where?: Row; fields?: string[]; orderBy?: Array<{ field: string }>; limit?: number };
        const by = orderBy?.[0]?.field;
        const found = (tables[object] ?? []).filter((row) => matches(row, where));
        return (by ? found.sort((a, b) => (held(a[by] ?? '') < held(b[by] ?? '') ? -1 : 1)) : found)
          .slice(0, limit)
          .map((row) => (fields ? Object.fromEntries(fields.map((f) => [f, row[f] ?? null])) : row));
      },
    },
  };
}
