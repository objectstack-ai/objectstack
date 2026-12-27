// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44844, step D] `event_seq` and `version` are derived from the newest
 * history row alone.
 *
 * Both counters used to read every row under their filter, each with the body
 * it recorded, to keep one number: the environment's whole history for
 * `event_seq`, on every save. The read now asks for one row, newest first,
 * which the unique indexes the history object declares answer
 * (`event_seq`; `type, name, version`).
 *
 * Pinned here: what is asked of the engine, the number derived from it, and the
 * one case where a single row settles nothing (a newest row without a number,
 * which PostgreSQL orders first). The refusal of a taken number is unchanged
 * and pinned in `sys-metadata-repository-38984-event-seq-race.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import {
  assertEngineDeleteDispatch,
  assertEngineFindOnePredicate,
  assertEngineUpdateDispatch,
  SysMetadataHistoryObject,
} from '@objectstack/metadata-core';
import { SysMetadataRepository } from './sys-metadata-repository.js';

type Row = Record<string, unknown>;
type Query = {
  where: Record<string, unknown>;
  fields?: string[];
  orderBy?: Array<{ field: string; order: 'asc' | 'desc' }>;
  limit?: number;
};

const HISTORY = 'sys_metadata_history';

/** NULL first descending, as PostgreSQL orders it: the harder of the two. */
const descending = (field: string) => (a: Row, b: Row): number => {
  if (a[field] == null) return b[field] == null ? 0 : -1;
  if (b[field] == null) return 1;
  return (b[field] as number) - (a[field] as number);
};

function makeEngine(history: Row[]) {
  const tables: Record<string, Row[]> = { sys_metadata: [], [HISTORY]: history };
  const historyReads: Query[] = [];
  let nextId = 1;
  const matches = (row: Row, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, value]) => {
      if (key.startsWith('$')) throw new Error(`fake matcher: unimplemented combinator ${key}`);
      return (row[key] ?? null) === (value ?? null);
    });
  return {
    tables,
    historyReads,
    async find(table: string, query: Query) {
      if (table === HISTORY) historyReads.push(query);
      const rows = (tables[table] ?? []).filter((row) => matches(row, query.where));
      const [key] = query.orderBy ?? [];
      if (key) {
        if (key.order !== 'desc') throw new Error(`fake engine: unimplemented order ${key.order}`);
        rows.sort(descending(key.field));
      }
      return typeof query.limit === 'number' ? rows.slice(0, query.limit) : rows;
    },
    async findOne(table: string, query: Query) {
      assertEngineFindOnePredicate(table, query);
      return (tables[table] ?? []).find((row) => matches(row, query.where)) ?? null;
    },
    async insert(table: string, data: Row) {
      const row = { id: `row_${nextId++}`, ...data };
      tables[table]!.push(row);
      return row;
    },
    async update(table: string, data: Row, opts: { where: Record<string, unknown> }) {
      assertEngineUpdateDispatch(data, opts);
      const row = tables[table]!.find((stored) => matches(stored, opts.where));
      if (row) Object.assign(row, data);
      return row;
    },
    async delete(table: string, opts: { where: Record<string, unknown> }) {
      assertEngineDeleteDispatch(opts);
      tables[table] = tables[table]!.filter((row) => !matches(row, opts.where));
    },
  };
}

const REF = { org: 'env', type: 'view' as const, name: 'case_grid' };

/** Out of order on purpose: the newest number is not the last row stored. */
const HISTORY_ROWS = (): Row[] => [
  { id: 'h1', type: 'view', name: 'case_grid', version: 1, event_seq: 3, metadata: '{}' },
  { id: 'h2', type: 'view', name: 'case_grid', version: 4, event_seq: 11, metadata: '{}' },
  { id: 'h3', type: 'view', name: 'case_grid', version: 2, event_seq: 5, metadata: '{}' },
  { id: 'h4', type: 'view', name: 'lead_grid', version: 9, event_seq: 27, metadata: '{}' },
  { id: 'h5', type: 'view', name: 'lead_grid', version: 8, event_seq: 26, metadata: '{}' },
];

const save = async (engine: ReturnType<typeof makeEngine>) => {
  const repo = new SysMetadataRepository({ engine: engine as never, orgLabel: 'env' });
  await repo.put(REF, { label: 'Cases' }, { parentVersion: null, actor: 't' });
  return engine.tables[HISTORY]!.slice(-1)[0]!;
};

describe('[#44844] the history counters read the newest row only', () => {
  it('asks for one number, newest first, for each counter, and reads the history no other way', async () => {
    const engine = makeEngine(HISTORY_ROWS());
    await save(engine);

    expect(engine.historyReads.map(({ where, fields, orderBy, limit }) => ({ where, fields, orderBy, limit }))).toEqual(
      expect.arrayContaining([
        { where: {}, fields: ['event_seq'], orderBy: [{ field: 'event_seq', order: 'desc' }], limit: 1 },
        {
          where: { type: 'view', name: 'case_grid' },
          fields: ['version'],
          orderBy: [{ field: 'version', order: 'desc' }],
          limit: 1,
        },
      ]),
    );
    expect(engine.historyReads).toHaveLength(2);
  });

  it('numbers the save after the highest event of the environment and the highest version of the item', async () => {
    expect(await save(makeEngine(HISTORY_ROWS()))).toMatchObject({ event_seq: 28, version: 5 });
  });

  it('starts both at 1 over an empty history', async () => {
    expect(await save(makeEngine([]))).toMatchObject({ event_seq: 1, version: 1 });
  });

  it('a newest row without a number hides none of the numbered rows under it', async () => {
    const legacy = { id: 'h0', type: 'view', name: 'case_grid', version: null, event_seq: null, metadata: '{}' };
    expect(await save(makeEngine([legacy, ...HISTORY_ROWS()]))).toMatchObject({ event_seq: 28, version: 5 });
  });

  it('each read is answered by a unique index the history object declares', () => {
    const unique = (SysMetadataHistoryObject.indexes ?? [])
      .filter((index) => index.unique !== undefined && index.unique !== false)
      .map((index) => index.fields);
    expect(unique).toContainEqual(['event_seq']);
    expect(unique).toContainEqual(['type', 'name', 'version']);
  });
});
