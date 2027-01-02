// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#48461] A field that declares `clone: false` is not part of the copy
// `cloneData` inserts. The same over HTTP, with defaults and a validation rule:
// `clone-field-left-out-48461.dogfood.test.ts`.

import { describe, expect, it, vi } from 'vitest';
// Pay the lint graph's first load during collection, not inside a clocked case.
import '@objectstack/lint';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';

const SCHEMA = {
  name: 'ticket',
  fields: {
    title: { type: 'text' },
    asked_at: { type: 'datetime', clone: false },
    answer: { type: 'text', clone: false },
    articles: { type: 'lookup', reference: 'article', multiple: true, clone: false },
    kept: { type: 'text', clone: true },
  },
};
const SOURCE = { id: 'src', title: 'T', asked_at: '2026-11-01T00:00:00Z', answer: '', articles: ['a1'], kept: 'k' };

async function clone(overrides?: Record<string, unknown>) {
  const insert = vi.fn(async (_object: string, data: any) => ({ id: 'copy', ...data }));
  const engine = {
    registry: { getObject: (n: string) => (n === SCHEMA.name ? SCHEMA : undefined) },
    insert,
    findOne: vi.fn(async (object: string, query?: EngineFindOneQueryInput) => {
      assertEngineFindOnePredicate(object, query);
      return { ...SOURCE };
    }),
  };
  const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map<string, any>());
  const answer = await protocol.cloneData({ object: SCHEMA.name, id: 'src', overrides } as any);
  return { inserted: insert.mock.calls[0][1], answer };
}

describe('cloneData and a field that declares `clone: false`', () => {
  it('leaves its value out, an empty text included, and copies every other field', async () => {
    const { inserted, answer } = await clone();
    expect(inserted).toEqual({ title: 'T', kept: 'k' });
    expect(answer).not.toHaveProperty('droppedFields');
  });

  it('takes what `overrides` gives it', async () => {
    expect((await clone({ answer: 'new', articles: null })).inserted).toEqual({ title: 'T', kept: 'k', answer: 'new', articles: null });
  });
});
