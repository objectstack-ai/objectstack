/**
 * objectstack-ai/objectstack#44995 — the columns of the list behind a number.
 */
import { describe, it, expect } from 'vitest';
import { uniformColumns } from '../drillListColumns';

describe('uniformColumns', () => {
  it('writes every column as an entry once one is, and leaves plain names alone', () => {
    expect(uniformColumns(['order', { field: 'due', width: 90 }])).toEqual([{ field: 'order' }, { field: 'due', width: 90 }]);
    expect(uniformColumns(['order', 'due'])).toEqual(['order', 'due']);
  });
});
