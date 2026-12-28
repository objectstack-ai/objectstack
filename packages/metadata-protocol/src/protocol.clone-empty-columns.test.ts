// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46622] Which copied columns `cloneData` hands to `engine.insert`: an empty
// one is left out, one that holds a value goes, and `overrides` go whole.
// "Empty" is the write door's own reading (`blankAsNullColumns`), so a blank a
// row stored before that rule still counts, and the `''` of a text field where
// the create then leaves the column empty. The refusal itself, by field
// permissions over HTTP, is pinned in the dogfood suite
// (`clone-field-permission-46622.dogfood.test.ts`).

import { describe, expect, it, vi } from 'vitest';
// Pay the lint graph's first load during collection, not inside a clocked case.
import '@objectstack/lint';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { STRING_VALUE_TYPES } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation } from './protocol.js';

const SCHEMA = {
  name: 'review',
  fields: {
    title: { type: 'text' },
    grade: { type: 'text' },
    code: { type: 'text', unique: true },
    score: { type: 'number' },
    active: { type: 'boolean' },
    stage: { type: 'select', options: [{ value: 'a', label: 'A' }] },
    tags: { type: 'multiselect', options: [{ value: 'a', label: 'A' }] },
    must: { type: 'multiselect', required: true, options: [{ value: 'a', label: 'A' }] },
    detail: { type: 'json' },
    stage_note: { type: 'text', defaultValue: 'new' },
    pick_note: { type: 'text', options: [{ value: 'a', label: 'A', default: true }] },
    must_note: { type: 'text', required: true },
    kept_note: { type: 'text', storage: { notNull: true } },
    ...Object.fromEntries([...STRING_VALUE_TYPES].map((type) => [`text_${type}`, { type }])),
  },
};

async function insertedBy(source: Record<string, unknown>, overrides?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const insert = vi.fn(async (_object: string, data: any) => ({ id: 'copy', ...data }));
  const engine = {
    registry: { getObject: (n: string) => (n === SCHEMA.name ? SCHEMA : undefined) },
    insert,
    findOne: vi.fn(async (object: string, query?: EngineFindOneQueryInput) => {
      assertEngineFindOnePredicate(object, query);
      return { id: 'src', ...source };
    }),
  };
  const protocol = new ObjectStackProtocolImplementation(engine as any);
  await protocol.cloneData({ object: SCHEMA.name, id: 'src', overrides } as any);
  expect(insert).toHaveBeenCalledTimes(1);
  return insert.mock.calls[0][1];
}

describe('cloneData leaves the columns the source left empty out of the insert', () => {
  it('leaves out a null or undefined column of any type', async () => {
    const empty = Object.fromEntries(Object.keys(SCHEMA.fields).map((f) => [f, null]));
    expect(await insertedBy({ ...empty, grade: undefined, title: 'T' })).toEqual({ title: 'T' });
  });

  it('leaves out a blank the write door stores as null, from a row written before that rule', async () => {
    expect(await insertedBy({ title: 'T', tags: [], stage: '', code: '', score: '' })).toEqual({ title: 'T' });
  });

  it('leaves out the empty string of every text type', async () => {
    const cleared = Object.fromEntries([...STRING_VALUE_TYPES].map((type) => [`text_${type}`, '']));
    expect(await insertedBy({ title: 'T', grade: '', ...cleared })).toEqual({ title: 'T' });
  });

  it('carries a text empty string where the create would not leave the column empty', async () => {
    const held = { title: 'T', stage_note: '', pick_note: '', must_note: '', kept_note: '' };
    expect(await insertedBy(held)).toEqual(held);
  });

  it('carries every value: text of spaces only, 0, false, an empty object, a required empty list', async () => {
    const held = { title: 'T', grade: '  ', score: 0, active: false, tags: ['a'], detail: {}, must: [] };
    expect(await insertedBy(held)).toEqual(held);
  });

  it('carries whatever overrides name, null included', async () => {
    expect(await insertedBy({ title: 'T', grade: null, score: 1 }, { grade: null, score: null }))
      .toEqual({ title: 'T', grade: null, score: null });
  });
});
