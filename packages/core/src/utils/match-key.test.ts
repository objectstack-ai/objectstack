// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39764 R-c, ruling 7792937708] Which match-key values are one plain value.
 *
 * The ruling: a `matchFields` value that is an object or an array is refused
 * (`NON_SCALAR_MATCH_KEY`), never handed to the lookup. The first cut judged
 * only arrays and PLAIN objects, so a class instance an in-process caller
 * hands — a `Map`, a `Set`, a `Buffer`, a `RegExp`, a boxed string — passed as
 * a key value and reached the lookup as whatever the driver makes of it.
 * Measured at 2a745661: `findExisting` called `read` with each of them.
 *
 * The rule now: every object is non-scalar except a `Date`, the one object the
 * engine reads as a single value (a date or datetime key, as an in-process
 * caller or the import's own cell coercion may hand it).
 */

import { describe, expect, it, vi } from 'vitest';
import { findExisting, rowsSharingKey } from './match-key.js';

const KEY = [['erp_ref']];

const ask = async (value: unknown) => {
  const read = vi.fn(async () => [] as Record<string, any>[]);
  const verdict = await findExisting({ keySets: KEY, data: { erp_ref: value }, scope: null, read });
  return { verdict, read };
};

describe('[#39764 R-c] findExisting: an object that is not a Date is no key value', () => {
  it.each([
    ['a Map', new Map([['a', 1]])],
    ['a Set', new Set(['ERP-1'])],
    ['a Buffer', Buffer.from('ERP-1')],
    ['a Uint8Array', new Uint8Array([1, 2])],
    ['a RegExp', /ERP-.*/],
    ['a URL', new URL('https://example.com/ERP-1')],
    ['a boxed string', Object('ERP-1')],
    ['a class instance', new (class Key { value = 'ERP-1'; })()],
    // The first cut's population, kept: a plain object, a null-prototype one, an array.
    ['a plain object', { $ne: null }],
    ['a null-prototype object', Object.assign(Object.create(null), { $ne: null })],
    ['an array', ['ERP-1']],
  ])('%s: non_scalar, and nothing is read', async (_label, value) => {
    const { verdict, read } = await ask(value);
    expect(verdict).toEqual({ match: 'non_scalar', keySet: [], nonScalarFields: ['erp_ref'] });
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    ['a Date', new Date('2026-01-02T00:00:00.000Z')],
    ['a string', 'ERP-1'],
    ['a number', 42],
    ['a boolean', true],
    ['a bigint', 42n],
  ])('control: %s is a key value and is looked up as sent', async (_label, value) => {
    const { verdict, read } = await ask(value);
    expect(verdict).toEqual({ match: 'none', keySet: ['erp_ref'] });
    expect(read).toHaveBeenCalledWith({ erp_ref: value }, 2);
  });

  it('rowsSharingKey: two rows holding a Map are each their own refusal, never one shared key', () => {
    const rows = [{ erp_ref: new Map() }, { erp_ref: new Map() }, { erp_ref: 'ERP-1' }, { erp_ref: 'ERP-1' }];
    expect([...rowsSharingKey(rows, KEY).keys()]).toEqual([2, 3]);
  });
});
