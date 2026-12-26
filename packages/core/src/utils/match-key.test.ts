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
import { findExisting, inexactKeyFields, inexactKeyRefusal, rowsSharingKey, withoutHeldKey } from './match-key.js';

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

describe('[#42994] findExisting: a key value its number field cannot hold exactly', () => {
  const SETS = [['code'], ['order_no', 'line']];
  const find = async (data: Record<string, unknown>) => {
    const read = vi.fn(async () => [] as Record<string, any>[]);
    return { verdict: await findExisting({ keySets: SETS, data, scope: null, inexactFields: ['order_no'], read }), read };
  };

  it('is inexact when the row is matched by it, and nothing is read', async () => {
    const { verdict, read } = await find({ order_no: 2 ** 53, line: 1 });
    expect(verdict).toEqual({ match: 'inexact', keySet: ['order_no', 'line'], inexactFields: ['order_no'] });
    expect(read).not.toHaveBeenCalled();
  });

  it('control: a row matched by another key set is looked up', async () => {
    const { verdict, read } = await find({ code: 'A', order_no: 2 ** 53, line: 1 });
    expect(verdict).toEqual({ match: 'none', keySet: ['code'] });
    expect(read).toHaveBeenCalledWith({ code: 'A' }, 2);
  });

  it('rowsSharingKey: two such rows are each their own refusal, never one shared key', () => {
    const rows = [{ order_no: 2 ** 53, line: 1 }, { order_no: 2 ** 53, line: 1 }, { code: 'A' }, { code: 'A' }];
    expect([...rowsSharingKey(rows, SETS, [['order_no'], ['order_no'], [], undefined]).keys()]).toEqual([2, 3]);
  });

  it('inexactKeyFields: a JavaScript number past 2^53 on a field of any type, even an undeclared one', () => {
    expect(inexactKeyFields(SETS, { code: 2 ** 53, order_no: 2 ** 53, line: 2 ** 53 - 1 }, { code: { type: 'text' } })).toEqual(['code', 'order_no']);
  });

  it('inexactKeyRefusal: a field that could keep the digits is told to be sent a string, before a number field', () => {
    const typeOf = (f: string) => (f === 'code' ? 'text' : 'number');
    expect(inexactKeyRefusal(['order_no'], typeOf)).toEqual({ messageKey: 'import_inexact_match_key', fields: ['order_no'] });
    expect(inexactKeyRefusal(['order_no', 'code'], typeOf)).toEqual({ messageKey: 'import_inexact_match_key_sent_as_number', fields: ['code'] });
  });

  it('inexactKeyFields: number fields of a key set only, in the value as sent', () => {
    const fields = { code: { type: 'text' }, order_no: { type: 'number' }, line: { type: 'currency' }, qty: { type: 'number' } };
    const long = '9007199254740993';
    expect(inexactKeyFields(SETS, { code: long, order_no: long, line: 9007199254740993n, qty: long }, fields)).toEqual(['order_no', 'line']);
    expect(inexactKeyFields(SETS, { order_no: '12', line: { $gt: 1 } }, fields)).toEqual([]);
  });
});

describe('[#44912] blankKeyFields: a key field a row may leave blank', () => {
  const PRICE_KEY = [['item', 'customer']];
  const lookup = async (
    data: Record<string, unknown>,
    blankKeyFields?: string[],
    scope: { field: string; organization: string } | null = null,
    keySets = PRICE_KEY,
  ) => {
    const read = vi.fn(async () => [] as Record<string, any>[]);
    const { match } = await findExisting({ keySets, data, scope, blankKeyFields, read });
    return { match, where: (read.mock.calls as unknown[][])[0]?.[0] };
  };

  it.each([['absent', {}], ['null', { customer: null }], ['an empty text', { customer: '' }]])(
    '%s: matches the records where the field is empty, and has no key without the list', async (_label, blank) => {
      const data = { item: 'A', ...blank };
      expect(await lookup(data, ['customer'])).toEqual({ match: 'none', where: { item: 'A', customer: { $empty: true } } });
      expect(await lookup(data)).toEqual({ match: 'blank', where: undefined });
    });

  it('a row blank in a field the list does not name, or in every field, has no key', async () => {
    expect((await lookup({ customer: 'c1' }, ['customer'])).match).toBe('blank');
    expect((await lookup({ customer: '' }, ['item', 'customer'])).match).toBe('blank');
  });

  it('a filled field is matched by its value, listed or not; 0 and false are values', async () => {
    expect((await lookup({ item: 'A', customer: 'c1' }, ['customer'])).where).toEqual({ item: 'A', customer: 'c1' });
    expect((await lookup({ item: 0, customer: false }, ['customer'])).where).toEqual({ item: 0, customer: false });
  });

  it('where the lookup is scoped, a blank tenant column in the key is the caller\'s organization', async () => {
    const scope = { field: 'organization_id', organization: 'org1' };
    expect((await lookup({ item: 'A' }, ['organization_id'], scope, [['item', 'organization_id']])).where)
      .toEqual({ item: 'A', organization_id: 'org1' });
    expect((await lookup({ item: 'A' }, ['organization_id'], null, [['item', 'organization_id']])).where)
      .toEqual({ item: 'A', organization_id: { $empty: true } });
  });

  it('rowsSharingKey: a blank is one value of the key, and none without the list', () => {
    const rows = [{ item: 'A' }, { item: 'A', customer: '' }, { item: 'A', customer: 'c1' }, { item: 'B' }];
    expect([...rowsSharingKey(rows, PRICE_KEY, [], ['customer'])]).toEqual([
      [0, { rowNos: [1, 2], keySet: ['item', 'customer'] }],
      [1, { rowNos: [1, 2], keySet: ['item', 'customer'] }],
    ]);
    expect(rowsSharingKey(rows, PRICE_KEY).size).toBe(0);
  });
});

describe('[#45679] withoutHeldKey: an update leaves out the key fields the record holds already', () => {
  const kept = (sent: unknown, stored: unknown, type?: string) =>
    'key' in withoutHeldKey({ key: sent, note: 'n' }, ['key'], { id: 'r', key: stored }, () => type);

  it('leaves out the key alone, and hands back a new row', () => {
    const row = { code: 'C1', name: 'Acme', note: 'n' };
    expect(withoutHeldKey(row, ['code'], { id: 'r', code: 'C1', name: 'Acme' }, () => 'text')).toEqual({ name: 'Acme', note: 'n' });
    expect(row).toEqual({ code: 'C1', name: 'Acme', note: 'n' });
  });

  it.each([
    ['one text', 'C1', 'C1', 'text'],
    ['a decimal the database answers as text', 12.5, '12.50', 'currency'],
    ['a day and the midnight it is answered as', '2026-01-05', '2026-01-05T00:00:00.000Z', 'date'],
    ['one instant in two spellings', '2026-01-05T08:00:00+08:00', new Date('2026-01-05T00:00:00Z'), 'datetime'],
    ['a number as the text of a text field', 7, '7', 'text'],
    ['a blank, and the empty text', null, '', 'text'],
  ])('the same value: %s', (_what, sent, stored, type) => { expect(kept(sent, stored, type)).toBe(false); });

  it.each([
    ['another case', 'c1', 'C1', 'text'],
    ['a trailing space', 'C1', 'C1 ', 'text'],
    ['leading zeros of a text field', '007', '7', 'text'],
    ['another day', '2026-01-05', '2026-01-06', 'date'],
    ['a blank, and a value', '', 'C1', 'text'],
    ['a record expanded in place of its id', 'b1', { id: 'b1' }, 'lookup'],
  ])('another value, written as any field: %s', (_what, sent, stored, type) => { expect(kept(sent, stored, type)).toBe(true); });

  it('a key field the read left out is written', () => {
    expect(withoutHeldKey({ key: null }, ['key'], { id: 'r' }, () => 'text')).toEqual({ key: null });
  });
});
