/**
 * objectstack-ai/objectstack#44995 — the columns of the list behind a number.
 */
import { describe, it, expect } from 'vitest';
import { drillListFields, uniformColumns } from '../drillListColumns';

describe('drillListFields', () => {
  const highlights = ['customer', 'item', 'open', 'reserved', 'promised', 'warehouse'];

  it("shows the name and the object's highlight fields, six columns at most", () => {
    expect(drillListFields('name', highlights, [])).toEqual(['name', 'customer', 'item', 'open', 'reserved', 'promised']);
    expect(drillListFields('name', ['item', 'name'], [])).toEqual(['name', 'item']);
    expect(drillListFields(null, ['item'], [])).toEqual(['item']);
  });

  it('always shows the fields the number stands for: a highlight in its place, another one after the name', () => {
    expect(drillListFields('name', highlights, ['item'])).toEqual(['name', 'customer', 'item', 'open', 'reserved', 'promised']);
    expect(drillListFields('name', highlights, ['warehouse'])).toEqual(['name', 'customer', 'item', 'open', 'reserved', 'warehouse']);
    expect(drillListFields('name', highlights, ['amount', 'amount'])).toEqual(['name', 'amount', 'customer', 'item', 'open', 'reserved']);
    expect(drillListFields('name', highlights, ['a', 'b', 'c', 'd', 'e', 'f'])).toEqual(['name', 'a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('shows the name and the drilled fields of an object without highlight fields', () => {
    expect(drillListFields('name', [], ['stage', 'amount'])).toEqual(['name', 'stage', 'amount']);
  });
});

describe('uniformColumns', () => {
  it('writes every column as an entry once one is, and leaves plain names alone', () => {
    expect(uniformColumns(['order', { field: 'due', width: 90 }])).toEqual([{ field: 'order' }, { field: 'due', width: 90 }]);
    expect(uniformColumns(['order', 'due'])).toEqual(['order', 'due']);
  });
});
