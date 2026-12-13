/**
 * objectstack#40888 — "New" from a record pointer list seeds the pair's object
 * half beside the link, read from the list's own scope (`filter[via]`, which
 * `deriveRelatedLists` writes). A lookup relationship seeds nothing here: its
 * seed stays `relatedCreateSeedOf`'s.
 */
import { describe, expect, it } from 'vitest';
import { recordPointerSeedOf } from '../RelatedRecordActionsBridge';

const fields = {
  object_name: { type: 'text' },
  record_id: { type: 'text', referenceVia: 'object_name' },
  account_id: { type: 'lookup', reference: 'account' },
};

describe('recordPointerSeedOf', () => {
  it('seeds the object half the list is scoped by', () => {
    expect(recordPointerSeedOf(fields, 'record_id', { object_name: 'account' })).toEqual({ object_name: 'account' });
    const asArray = Object.entries(fields).map(([name, def]) => ({ name, ...def }));
    expect(recordPointerSeedOf(asArray, 'record_id', { object_name: 'account' })).toEqual({ object_name: 'account' });
  });

  it('seeds nothing for a lookup, an unscoped pointer list, or a non-string scope (controls)', () => {
    expect(recordPointerSeedOf(fields, 'account_id', { object_name: 'account' })).toBeUndefined();
    expect(recordPointerSeedOf(fields, 'record_id', undefined)).toBeUndefined();
    expect(recordPointerSeedOf(fields, 'record_id', { object_name: { $in: ['a', 'b'] } })).toBeUndefined();
    expect(recordPointerSeedOf(fields, 'nope', { object_name: 'account' })).toBeUndefined();
  });
});
