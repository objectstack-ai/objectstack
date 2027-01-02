// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#48056] A host's own cleanup asks `readSampleOrigins` of the BUILT
// `@objectstack/cloud-connection`, as ESM and as CJS, with row ids alone: it
// holds no seed record. What each row is then, and that nothing but a recorded
// id makes one a sample.

import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';
import * as esm from '@objectstack/cloud-connection';
import type { SampleCandidate, SampleOrigin, SampleOriginEngine } from '@objectstack/cloud-connection';

const cjs: typeof esm = createRequire(import.meta.url)('@objectstack/cloud-connection');

const entry = (record_id: string, by: { user_id?: string; actor?: string } = {}) =>
  ({ record_id, object_name: 'deal', action: 'create', created_at: '2027-01-01T10:00:00.000Z', new_value: '{"name":"Acme"}', ...by });
const TABLES: Record<string, Array<Record<string, unknown>>> = {
  deal: ['loaded', 'loaded_unlogged', 'matched', 'typed', 'added_by_flow'].map((id) => ({ id, created_at: '2027-01-01T10:00:00.000Z' })),
  sys_seed_landed_key: ['loaded', 'loaded_unlogged', 'typed', null].map((record_id) => ({
    object_name: 'deal', seed_key: `[["name","${record_id}"]]`, record_id, created_at: '2027-01-01T10:00:01.000Z',
  })),
  sys_audit_log: [entry('loaded'), entry('matched'), entry('typed', { user_id: 'u1' }), entry('added_by_flow', { actor: 'svc:flow:f' })],
};
const engine: SampleOriginEngine = {
  find: async (object: string, query?: { where?: Record<string, unknown>; limit?: number }) => {
    const rows = (TABLES[object] ?? []).filter((row) => Object.entries(query?.where ?? {}).every(([field, value]) =>
      (value !== null && typeof value === 'object' ? (value as { $in: unknown[] }).$in.includes(row[field]) : row[field] === value)));
    return typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows;
  },
};

describe.each([['ESM', esm], ['CJS', cjs]])('readSampleOrigins of the built package, %s', (_kind, { readSampleOrigins }) => {
  it('judges row ids alone', async () => {
    const candidates: SampleCandidate[] = TABLES.deal.map(({ id }) => ({ id: String(id) }));
    const { origins } = await readSampleOrigins({ engine, object: 'deal', candidates });
    expect(Object.fromEntries(origins)).toEqual<Record<string, SampleOrigin>>({
      loaded: 'sample',
      loaded_unlogged: 'sample',
      matched: 'unclear',
      typed: 'not-sample',
      added_by_flow: 'not-sample',
    });
  });
});
