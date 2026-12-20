// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stored BATCH pass (#41414, contract L2 S1 on PR #42201): a stored child
 * row's `inlineEdit` / `inlineColumns` / `inlineAmountField` land on the
 * parent row's placing field group when the door reads both rows together,
 * instead of being deleted as the one-row seam must.
 */

import { describe, expect, it } from 'vitest';
import { ALL_CONVERSIONS } from './registry.js';
import {
  applyConversionsToStoredItem,
  applyConversionsToStoredItems,
  storedBatchConversionIds,
} from './stored.js';
import type { ConversionNotice } from './types.js';

const parent = (fieldGroups: unknown[]) => ({
  name: 'sb_order',
  label: 'Order',
  fields: { name: { type: 'text', label: 'Name' } },
  fieldGroups,
});

const child = (fields: Record<string, unknown>) => ({ name: 'sb_order_line', label: 'Order Line', fields });

const lineFk = {
  type: 'master_detail',
  reference: 'sb_order',
  inlineEdit: 'form',
  inlineColumns: [{ name: 'product' }, { name: 'qty' }],
  inlineAmountField: 'amount',
};

const placing = { key: 'lines', label: 'Lines', relatedList: 'sb_order_line' };

function run(items: unknown[]) {
  const notices: Array<{ notice: ConversionNotice; indexes: readonly number[] }> = [];
  const out = applyConversionsToStoredItems('object', items, {
    onNotice: (notice, indexes) => notices.push({ notice, indexes }),
  });
  return { out, notices };
}

describe('applyConversionsToStoredItems — the moved keys land on the parent row', () => {
  it('moves the child FK keys onto the parent row\'s placing group, child first or parent first', () => {
    for (const order of [[0, 1], [1, 0]] as const) {
      const rows = [parent([placing]), child({ order: lineFk })];
      const { out } = run(order.map((i) => rows[i]));
      const parentOut = out[order.indexOf(0)] as any;
      const childOut = out[order.indexOf(1)] as any;
      expect(parentOut.fieldGroups[0]).toEqual({
        ...placing,
        inlineEdit: 'form',
        formColumns: [{ name: 'product' }, { name: 'qty' }],
        amountField: 'amount',
      });
      expect(childOut.fields.order).toEqual({ type: 'master_detail', reference: 'sb_order' });
    }
  });

  it('reports a move to BOTH rows, a deletion to the child row only', () => {
    const { notices } = run([parent([placing]), child({ order: lineFk, note: { type: 'text', inlineAmountField: 'x' } })]);
    const moves = notices.filter((n) => n.notice.to.includes('on the field group'));
    expect(moves).toHaveLength(3);
    for (const m of moves) expect([...m.indexes].sort()).toEqual([0, 1]);
    const deletions = notices.filter((n) => n.notice.path.includes('.fields.note.'));
    expect(deletions).toHaveLength(1);
    expect(deletions[0].indexes).toEqual([1]);
  });

  it('the group\'s own value stands', () => {
    const { out } = run([parent([{ ...placing, inlineEdit: 'grid' }]), child({ order: lineFk })]);
    expect((out[0] as any).fieldGroups[0].inlineEdit).toBe('grid');
    expect((out[0] as any).fieldGroups[0].formColumns).toEqual([{ name: 'product' }, { name: 'qty' }]);
  });

  it('no placing group: the child keys are deleted with the add-a-group notice, the parent is untouched', () => {
    const p = parent([{ key: 'info', label: 'Info', fields: ['name'] }]);
    const { out, notices } = run([p, child({ order: lineFk })]);
    expect(out[0]).toEqual(p);
    expect((out[1] as any).fields.order).toEqual({ type: 'master_detail', reference: 'sb_order' });
    expect(notices.map((n) => n.notice.to)).toEqual(
      expect.arrayContaining([expect.stringContaining("no field group of 'sb_order' places 'sb_order_line.order'")]),
    );
  });

  it('parent not in the batch: the child keys are deleted (the one-row answer)', () => {
    const { out } = run([child({ order: lineFk })]);
    expect(out).toEqual([applyConversionsToStoredItem('object', child({ order: lineFk }))]);
    expect((out[0] as any).fields.order).toEqual({ type: 'master_detail', reference: 'sb_order' });
  });

  it('a bare relatedList over two FKs: the first FK\'s values move, the second is named', () => {
    const second = { ...lineFk, inlineEdit: 'grid', inlineColumns: [{ name: 'sku' }], inlineAmountField: 'total' };
    const { out, notices } = run([parent([placing]), child({ order: lineFk, alt_order: second })]);
    const group = (out[0] as any).fieldGroups[0];
    expect(group.inlineEdit).toBe('form');
    expect(group.amountField).toBe('amount');
    const named = notices.filter((n) => n.notice.to.includes("names both 'sb_order_line.order' and 'sb_order_line.alt_order'"));
    expect(named).toHaveLength(3);
    expect(named[0].notice.to).toContain('one group carries one');
  });

  it('leaves an item the chain yields nothing of, and a non-object type, as the one-row seam does', () => {
    const views = [{ name: 'v', object: 'sb_order', type: 'list' }];
    expect(applyConversionsToStoredItems('view', views)).toEqual(views.map((v) => applyConversionsToStoredItem('view', v)));
    expect(applyConversionsToStoredItems('object', [])).toEqual([]);
  });

  it('an excluded batch id is not replayed: the one-row chain answers', () => {
    const rows = [parent([placing]), child({ order: lineFk })];
    const out = applyConversionsToStoredItems('object', rows, { excludeConversionIds: ['field-inline-grid-keys-to-placing-group'] });
    expect((out[1] as any).fields.order.inlineEdit).toBe('form');
  });
});

describe('the batch entries run AFTER the rest of the chain', () => {
  // The batch pass runs every other entry row by row first, then the batch
  // entries. That equals the registry's order only while no entry ordered
  // after a batch entry reads or writes the keys it moves.
  it('no entry after a batch entry touches the moved keys', () => {
    const keys = /fieldGroups|inlineEdit|inlineColumns|inlineAmountField|formColumns|amountField/;
    for (const id of storedBatchConversionIds()) {
      const at = ALL_CONVERSIONS.findIndex((c) => c.id === id);
      expect(at, id).toBeGreaterThanOrEqual(0);
      const later = ALL_CONVERSIONS.slice(at + 1).filter((c) => keys.test(`${c.surface} ${c.summary}`)).map((c) => c.id);
      expect(later, `entries after '${id}' that touch its keys`).toEqual([]);
    }
  });
});
