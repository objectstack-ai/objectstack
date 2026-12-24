/**
 * objectstack-ai/objectstack#44995 — the columns the list behind a number
 * opens with when nobody names any: the object's default list view's.
 */
import { describe, it, expect } from 'vitest';
import { defaultListColumns, uniformColumns, withDrilledFields } from '../drillListColumns';

const view = (over: Record<string, unknown>) => ({ name: 'line.default', isDefault: true, columns: ['order', 'customer'], ...over });

describe('defaultListColumns', () => {
  it('reads the view marked default, in its order, and no other view', () => {
    expect(defaultListColumns([{ name: 'line.late', isDefault: false, columns: ['due'] }, view({})])).toEqual(['order', 'customer']);
    expect(defaultListColumns([view({}), view({ name: 'mine', columns: ['item'] })])).toEqual(['item']);
  });

  it('keeps how a column is drawn, without its button and its total', () => {
    expect(defaultListColumns([view({
      columns: [{ field: 'order', link: true, width: 200 }, { field: 'total', label: 'Total', summary: 'sum', action: 'recount' }],
    })])).toEqual([{ field: 'order', link: true, width: 200 }, { field: 'total', label: 'Total' }]);
  });

  it("applies the view's hidden fields and field order, and skips a column that is hidden or names no field", () => {
    expect(defaultListColumns([view({
      columns: ['order', { field: 'note', hidden: true }, 'cost', 'customer', {}, 'due'],
      hiddenFields: ['cost'],
      fieldOrder: ['due', 'order'],
    })])).toEqual(['due', 'order', 'customer']);
  });

  it('answers none when there is no default view, or it names no column', () => {
    for (const views of [undefined, null, [], {}, [null], [view({ isDefault: false })], [view({ columns: undefined })], [view({ columns: [] })]]) {
      expect(defaultListColumns(views)).toEqual([]);
    }
  });
});

describe('withDrilledFields', () => {
  it('leaves a field the list shows in its place, and adds one it lacks after the first column', () => {
    expect(withDrilledFields([{ field: 'order' }, 'customer', 'due'], ['due', 'amount', 'amount'])).toEqual([{ field: 'order' }, 'amount', 'customer', 'due']);
    expect(withDrilledFields(['order'], [])).toEqual(['order']);
  });
});

describe('uniformColumns', () => {
  it('writes every column as an entry once one is, and leaves plain names alone', () => {
    expect(uniformColumns(['order', { field: 'due', width: 90 }])).toEqual([{ field: 'order' }, { field: 'due', width: 90 }]);
    expect(uniformColumns(['order', 'due'])).toEqual(['order', 'due']);
  });
});
