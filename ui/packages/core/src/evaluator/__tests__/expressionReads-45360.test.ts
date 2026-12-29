/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What an expression reads, told without evaluating it (objectstack#45360):
 * the record's own fields by name, and whether they alone settle its value.
 */
import { describe, it, expect } from 'vitest';
import { readsOnlyOwnFields, recordFieldsRead } from '../../index';

describe('recordFieldsRead', () => {
  it.each([
    ['record.qty * record.price', ['qty', 'price']],
    ['round(coalesce(record.qty, 0) * 100)', ['qty']],
    ['qty * unit_price', ['qty', 'unit_price']],
    ['record.qty * record.product.price', ['qty', 'product']],
    ['record.note == "record.qty" && current_user.id != ""', ['note']],
    ['1 + 2', []],
  ])('%s reads %j', (source, fields) => {
    expect(recordFieldsRead(source)).toEqual(fields);
  });

  it('is null where the expression does not parse', () => {
    expect(recordFieldsRead('record.qty * * 2')).toBeNull();
  });
});

describe('readsOnlyOwnFields', () => {
  it.each([
    'record.qty * record.price',
    'double(round(record.qty * coalesce(record.price, 0)))',
    'record.kind == "free" ? 0 : record.price',
    '1 + 2',
  ])('%s: settled by the record', (source) => {
    expect(readsOnlyOwnFields(source)).toBe(true);
  });

  it.each([
    ['a referenced record', 'record.qty * record.product.price'],
    ['the day', 'record.due < today()'],
    ['the user', 'current_user.id == record.owner'],
    ['a call only the server answers', 'label(record.kind)'],
    ['the whole record', 'size(record) > 1'],
    ['a name outside the record', 'round(qty * price)'],
    ['an expression that does not parse', 'record.qty * * 2'],
  ])('not settled by the record: %s', (_what, source) => {
    expect(readsOnlyOwnFields(source)).toBe(false);
  });
});
