// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46622] Which copied columns `cloneData` hands to `engine.insert`: an empty
// one is left out, one that holds a value goes, and `overrides` go whole.
// "Empty" is the write door's own reading (`blankAsNullColumns`), so a blank a
// row stored before that rule still counts. The refusal itself, by field
// permissions over HTTP, is pinned in the dogfood suite
// (`clone-field-permission-46622.dogfood.test.ts`).

import { describe, expect, it, vi } from 'vitest';
// Pay the lint graph's first load during collection, not inside a clocked case.
import '@objectstack/lint';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';

const SCHEMA = {
  name: 'review',
  fields: {
    title: { type: 'text' },
    memo: { type: 'textarea' },
    grade: { type: 'text' },
    code: { type: 'text', unique: true },
    score: { type: 'number' },
    active: { type: 'boolean' },
    stage: { type: 'select', options: [{ value: 'a', label: 'A' }] },
    tags: { type: 'multiselect', options: [{ value: 'a', label: 'A' }] },
    must: { type: 'multiselect', required: true, options: [{ value: 'a', label: 'A' }] },
    detail: { type: 'json' },
  },
};

type Insertable = (object: string, operation: string, context: unknown, data: Record<string, unknown>) => Promise<boolean>;

async function insertedBy(
  source: Record<string, unknown>,
  overrides?: Record<string, unknown>,
  caller: { context?: unknown; canWriteObject?: Insertable } = {},
): Promise<Record<string, unknown>> {
  const insert = vi.fn(async (_object: string, data: any) => ({ id: 'copy', ...data }));
  const engine = {
    registry: { getObject: (n: string) => (n === SCHEMA.name ? SCHEMA : undefined) },
    insert,
    findOne: vi.fn(async (object: string, query?: EngineFindOneQueryInput) => {
      assertEngineFindOnePredicate(object, query);
      return { id: 'src', ...source };
    }),
  };
  const protocol = new ObjectStackProtocolImplementation(
    engine as any, () => new Map<string, any>([['security', { canWriteObject: caller.canWriteObject }]]),
  );
  await protocol.cloneData({ object: SCHEMA.name, id: 'src', overrides, context: caller.context } as any);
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

  it('carries every value: a text empty string, text of spaces only, 0, false, an empty object, a required empty list', async () => {
    const held = { title: 'T', grade: '', memo: '  ', score: 0, active: false, tags: ['a'], detail: {}, must: [] };
    expect(await insertedBy(held)).toEqual(held);
  });

  it('carries whatever overrides name, null included', async () => {
    expect(await insertedBy({ title: 'T', grade: null, score: 1 }, { grade: null, score: null }))
      .toEqual({ title: 'T', grade: null, score: null });
  });
});

// [#46725] The one text `''` left out: the write door refuses this caller the field.
describe('cloneData asks the write door about a text empty string', () => {
  const context = { userId: 'u1' };
  const lockedOut = (...locked: string[]) =>
    vi.fn<Insertable>(async (_object, _operation, _context, data) => !locked.some((f) => f in data));

  it('leaves it out where the caller may not write the field, and keeps it where they may', async () => {
    const canWriteObject = lockedOut('grade');
    expect(await insertedBy({ title: '', grade: '', memo: 'm' }, undefined, { context, canWriteObject }))
      .toEqual({ title: '', memo: 'm' });
  });

  it('asks once, with the payload of the insert, when the caller may write it whole', async () => {
    const canWriteObject = lockedOut();
    const copy = { title: 'Copy', grade: '' };
    expect(await insertedBy({ title: 'T', grade: '' }, { title: 'Copy' }, { context, canWriteObject })).toEqual(copy);
    expect(canWriteObject.mock.calls).toEqual([[SCHEMA.name, 'insert', context, copy]]);
  });

  it('still sends a locked field that holds a value, or that overrides name as empty', async () => {
    const canWriteObject = lockedOut('grade');
    expect(await insertedBy({ title: 'T', grade: 'A' }, undefined, { context, canWriteObject })).toEqual({ title: 'T', grade: 'A' });
    expect(await insertedBy({ title: 'T', grade: 'A' }, { grade: '' }, { context, canWriteObject })).toEqual({ title: 'T', grade: '' });
    expect(canWriteObject, 'no copied empty string, nothing to ask').not.toHaveBeenCalled();
  });

  it('keeps it when nobody can be asked: no context, or a service without the method', async () => {
    const held = { title: 'T', grade: '' };
    const canWriteObject = lockedOut('grade');
    expect(await insertedBy(held, undefined, { canWriteObject })).toEqual(held);
    expect(canWriteObject).not.toHaveBeenCalled();
    expect(await insertedBy(held, undefined, { context })).toEqual(held);
  });
});
