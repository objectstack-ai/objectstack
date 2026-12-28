/**
 * objectstack#46178 — where a related list's rows lead (`recordLink`) travels
 * from the parent's `relatedLists` entry to the derived list, for the tab, the
 * body table and an extension's `.custom` arrangement alike, and the record
 * page's one request reads that lookup with the rows whatever columns show.
 */
import { describe, expect, it } from 'vitest';
import { deriveRelatedLists } from '../deriveRelatedLists';
import { recordPageRelatedLists } from '../../views/recordPagePayload';

const order = { name: 'order', label: 'Order', fields: { name: { type: 'text' } } };
const line = {
  name: 'bill_line',
  label: 'Bill line',
  fields: {
    order: { type: 'master_detail', reference: 'order' },
    bill: { type: 'lookup', reference: 'bill', label: 'Bill' },
    product: { type: 'lookup', reference: 'product', label: 'Product' },
    qty: { type: 'number' },
  },
};
const recordLink = { recordId: 'bill' };
const derive = (entry: unknown, more: Record<string, unknown> = {}) =>
  deriveRelatedLists({ ...order, ...more, relatedLists: [entry] } as never, [order, line] as never[]);

describe('relatedLists[].recordLink (objectstack#46178)', () => {
  it('reaches the derived list, beside its columns or alone', () => {
    expect(derive({ list: 'bill_line', recordLink })[0]).toMatchObject({ childObject: 'bill_line', recordLink });
    expect(derive({ list: 'bill_line', columns: ['qty'], recordLink })[0]).toMatchObject({ columns: ['qty'], recordLink });
  });

  it('reaches a list a field group places as a body table', () => {
    const [list] = derive({ list: 'bill_line', recordLink }, { fieldGroups: [{ key: 'lines', relatedList: 'bill_line' }] });
    expect(list).toMatchObject({ recordLink });
  });

  it('a list that says nothing carries nothing', () => {
    expect(derive('bill_line')[0]).not.toHaveProperty('recordLink');
    expect(derive({ list: 'bill_line', columns: ['qty'] })[0]).not.toHaveProperty('recordLink');
  });
});

describe('recordPageRelatedLists reads the lookup the rows lead by (objectstack#46178)', () => {
  const LOOKUPS = () => ['bill', 'product'];
  const expandOf = (relation: Record<string, unknown>) =>
    recordPageRelatedLists(undefined, [{ childObject: 'bill_line', referenceField: 'order', ...relation }], LOOKUPS)[0].expand;

  it('beside the columns, though no column shows it', () => {
    expect(expandOf({ columns: ['qty'] })).toBeUndefined();
    expect(expandOf({ columns: ['qty'], recordLink })).toEqual(['bill']);
    expect(expandOf({ columns: ['product'], recordLink })).toEqual(['bill', 'product']);
  });

  it('from an authored block as from a derived list', () => {
    const page = {
      type: 'record:related_list',
      properties: { objectName: 'bill_line', relationshipField: 'order', columns: ['qty'], recordLink },
    };
    const [list] = recordPageRelatedLists(page, [], LOOKUPS);
    expect(list.expand).toEqual(['bill']);
  });
});
