/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** objectstack#46624 — the one rule for the order a document's lines are read in. */

import { describe, expect, it } from 'vitest';
import { attachObjectSortability } from '../column-sortability';
import { defaultListOrder, defaultListViewSort, documentLineOrder, relatedLineOrder } from '../line-order';

const ID = { field: 'id', order: 'asc' };
const def = (...names: string[]) => ({
  fields: { ...Object.fromEntries(names.map((name) => [name, { type: 'number' }])), order: { type: 'master_detail', reference: 'sales_order' } },
});

describe('documentLineOrder', () => {
  it('goes by the declared list order first, position field or not, and hands out its own copy', () => {
    const declared = [{ field: 'amount', order: 'desc' as const }];
    for (const child of [def('created_at', 'amount', 'position'), def('created_at', 'amount')]) {
      const order = documentLineOrder(child, declared);
      expect(order).toEqual(declared);
      expect(order).not.toBe(declared);
    }
  });

  it('leaves out a declared field the reader is not served', () => {
    const declared = [{ field: 'amount', order: 'desc' as const }, { field: 'item', order: 'asc' as const }];
    expect(documentLineOrder(def('position', 'item'), declared)).toEqual([declared[1]]);
    expect(documentLineOrder(def('position'), declared)).toEqual([{ field: 'position', order: 'asc' }, ID]);
  });

  it('goes by the position field without one, before the date of creation', () => {
    expect(documentLineOrder(def('created_at', 'position'))).toEqual([{ field: 'position', order: 'asc' }, ID]);
  });

  it('goes by no field of another type for its name (objectstack#46726)', () => {
    for (const type of ['text', 'select', 'autonumber', 'formula']) {
      const lines = { fields: { ...def('created_at').fields, sequence: { type } } };
      expect(documentLineOrder(lines), type).toEqual([{ field: 'created_at', order: 'asc' }, ID]);
      expect(documentLineOrder({ fields: { ...lines.fields, ...def('line_no').fields } }), type).toEqual([{ field: 'line_no', order: 'asc' }, ID]);
    }
  });

  it('goes by the date of creation else, and names only fields the reader is served', () => {
    expect(documentLineOrder(def('created_at'))).toEqual([{ field: 'created_at', order: 'asc' }, ID]);
    expect(documentLineOrder(def('created_at'), [])).toEqual([{ field: 'created_at', order: 'asc' }, ID]);
    for (const none of [def('amount'), {}, { fields: null }, null, undefined]) expect(documentLineOrder(none)).toEqual([ID]);
  });
});

describe('a field the server does not sort by', () => {
  const lines = (position: object) => ({ fields: { ...def('created_at', 'item').fields, position } });
  const byCreation = [{ field: 'created_at', order: 'asc' }, ID];

  it('is not asked for: a formula, or one that declares `sortable: false`', () => {
    for (const position of [{ type: 'formula' }, { type: 'number', sortable: false }]) {
      expect(documentLineOrder(lines(position))).toEqual(byCreation);
      expect(documentLineOrder(lines(position), [{ field: 'position', order: 'desc' }, { field: 'item', order: 'asc' }])).toEqual([{ field: 'item', order: 'asc' }]);
    }
    expect(documentLineOrder(lines({ type: 'number', sortable: true }))).toEqual([{ field: 'position', order: 'asc' }, ID]);
  });

  it('is told by the server\'s own answer where the definition carries one', () => {
    const served = (position: object | undefined) => attachObjectSortability(lines({ type: 'number' }), {
      fields: { id: { sortable: true }, created_at: { sortable: true }, item: { sortable: true }, ...(position ? { position } : {}) },
    });
    expect(documentLineOrder(served({ sortable: true }))).toEqual([{ field: 'position', order: 'asc' }, ID]);
    for (const refused of [{ sortable: false, reason: 'virtual-type' }, undefined]) expect(documentLineOrder(served(refused))).toEqual(byCreation);
  });
});

describe('defaultListViewSort', () => {
  const sort = [{ field: 'amount', order: 'desc' }];
  const other = [{ field: 'item', order: 'asc' }];
  it('reads the default list view: the flagged one, else the first inline one, else the first served one', () => {
    expect(defaultListViewSort({ list: { sort }, listViews: { all: { sort: other } } })).toEqual(sort);
    expect(defaultListViewSort({ listViews: { served: { isDefault: false, sort: other }, own: { sort } } })).toEqual(sort);
    expect(defaultListViewSort({ listViews: { served: { isDefault: false, sort } } })).toEqual(sort);
    for (const none of [{ list: {} }, { list: { sort: [] } }, {}, null, undefined]) expect(defaultListViewSort(none)).toBeUndefined();
  });
});

describe('relatedLineOrder', () => {
  it('takes the sort of the child\'s default list view, from the listed child where the caller has one', () => {
    const lines = def('line_no', 'amount');
    const list = { sort: [{ field: 'amount', order: 'desc' }] };
    expect(relatedLineOrder({ ...lines, list }, 'order', 'sales_order')).toEqual(list.sort);
    expect(relatedLineOrder(lines, 'order', 'sales_order', { ...lines, list })).toEqual(list.sort);
  });

  it('answers for the master-detail children of the record, and for no other relationship', () => {
    const lines = def('line_no');
    expect(relatedLineOrder(lines, 'order', 'sales_order')).toEqual([{ field: 'line_no', order: 'asc' }, ID]);
    expect(relatedLineOrder(lines, 'order', 'shipment')).toBeUndefined();
    expect(relatedLineOrder(lines, 'line_no', 'sales_order')).toBeUndefined();
    expect(relatedLineOrder({ fields: { ...lines.fields, order: { type: 'lookup', reference: 'sales_order' } } }, 'order', 'sales_order')).toBeUndefined();
    for (const [child, field, parent] of [[undefined, 'order', 'sales_order'], [lines, undefined, 'sales_order'], [lines, 'order', undefined]] as const) {
      expect(relatedLineOrder(child, field, parent)).toBeUndefined();
    }
  });
});

describe('defaultListOrder (objectstack#48156)', () => {
  const sort = [{ field: 'amount', order: 'desc' }, { field: 'item', order: 'asc' }];
  it('is the default list view\'s sort, less what the object as read by name does not sort by', () => {
    expect(defaultListOrder({ ...def('amount', 'item'), list: { sort } })).toEqual(sort);
    expect(defaultListOrder(def('item'), { ...def('amount', 'item'), list: { sort } })).toEqual([sort[1]]);
  });
  it('is none, never a made-up order, where the view declares none or nothing of it is left', () => {
    for (const none of [def('created_at', 'position'), { ...def('created_at'), list: { sort } }, null, undefined]) {
      expect(defaultListOrder(none)).toBeUndefined();
    }
  });
});
