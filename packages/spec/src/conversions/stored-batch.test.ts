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
    // The batch set is one unit: its own entries run in registry order among themselves.
    const keys = /relatedListColumns|tableColumns|highlightFields|fieldGroups|inlineEdit|inlineColumns|inlineAmountField|formColumns|amountField|relatedListTitle|inlineTitle|relatedLists|_relatedLists|_sections|totalField|details|childObject|relationshipField|object-master-detail-form/;
    const batch = new Set(storedBatchConversionIds());
    for (const id of batch) {
      const at = ALL_CONVERSIONS.findIndex((c) => c.id === id);
      expect(at, id).toBeGreaterThanOrEqual(0);
      const later = ALL_CONVERSIONS.slice(at + 1)
        .filter((c) => !batch.has(c.id) && keys.test(`${c.surface} ${c.summary}`)).map((c) => c.id);
      expect(later, `entries after '${id}' that touch its keys`).toEqual([]);
    }
  });
});

describe('applyConversionsToStoredItems — the layout titles (#41414 PR 2b)', () => {
  const titled = {
    ...lineFk,
    inlineEdit: undefined,
    inlineColumns: undefined,
    inlineAmountField: undefined,
    inlineTitle: 'Line Items',
    relatedListTitle: 'Order Lines',
  };
  const titledChild = () => child({ order: JSON.parse(JSON.stringify(titled)) });

  it('a stored child row\'s titles land on the parent row: relatedLists entry and the table-only group label', () => {
    const { out, notices } = run([parent([placing]), titledChild()]);
    const p = out[0] as any;
    expect(p.relatedLists).toEqual([{ list: 'sb_order_line', label: 'Order Lines' }, '*']);
    expect(p.fieldGroups[0].label).toBe('Line Items');
    expect((out[1] as any).fields.order).toEqual({ type: 'master_detail', reference: 'sb_order' });
    const moves = notices.filter((n) => n.notice.conversionId === 'field-title-keys-to-parent' && n.indexes.length === 2);
    expect(moves).toHaveLength(2);
  });

  it('a group holding other fields keeps its label; the title is deleted with a notice naming both', () => {
    const { out, notices } = run([parent([{ ...placing, fields: ['name'] }]), titledChild()]);
    expect((out[0] as any).fieldGroups[0].label).toBe('Lines');
    expect(notices.map((n) => n.notice.to).join('\n')).toContain('holds other fields, so its label "Lines"');
  });

  it('a stored translation row moves under the parent beside the environment\'s object rows', () => {
    const bundle = {
      'zh-CN': { objects: { sb_order_line: { fields: { order: { label: '订单', inlineTitle: '明细', relatedListTitle: '订单明细' } } } } },
    };
    const notices: Array<{ to: string; indexes: readonly number[] }> = [];
    const [converted] = applyConversionsToStoredItems('translation', [bundle], {
      beside: { objects: [parent([placing]), titledChild()] },
      onNotice: (n, indexes) => notices.push({ to: n.to, indexes }),
    });
    expect(converted).toEqual({
      'zh-CN': {
        objects: {
          sb_order_line: { fields: { order: { label: '订单' } } },
          sb_order: { _relatedLists: { sb_order_line: { label: '订单明细' } }, _sections: { lines: { label: '明细' } } },
        },
      },
    });
    expect(notices.length).toBe(2);
    for (const n of notices) expect(n.indexes).toEqual([0]);
  });

  it('a translation row read alone (no object rows beside it) deletes the two strings, as the one-row seam does', () => {
    const bundle = { 'zh-CN': { objects: { sb_order_line: { fields: { order: { label: '订单', inlineTitle: '明细' } } } } } };
    expect(applyConversionsToStoredItems('translation', [bundle])).toEqual([
      { 'zh-CN': { objects: { sb_order_line: { fields: { order: { label: '订单' } } } } } },
    ]);
  });
});

describe('applyConversionsToStoredItems — the related list columns (#41415)', () => {
  const columnsFk = { type: 'master_detail', reference: 'sb_order', relatedListColumns: ['qty', 'name'] };
  const columnsChild = (fk: Record<string, unknown> = columnsFk) => child({ order: JSON.parse(JSON.stringify(fk)) });
  const bareParent = () => ({ name: 'sb_order', label: 'Order', fields: { name: { type: 'text', label: 'Name' } } });

  it('a stored child row\'s columns land on the stored parent row\'s relatedLists entry, child first or parent first', () => {
    for (const order of [[0, 1], [1, 0]] as const) {
      const rows = [bareParent(), columnsChild()];
      const { out, notices } = run(order.map((i) => rows[i]));
      const parentOut = out[order.indexOf(0)] as any;
      const childOut = out[order.indexOf(1)] as any;
      // No entry named the list: it is written with '*' after it, so none of the stored lists moves.
      expect(parentOut.relatedLists).toEqual([{ list: 'sb_order_line', columns: ['qty', 'name'] }, '*']);
      expect(childOut.fields.order).toEqual({ type: 'master_detail', reference: 'sb_order' });
      // The move is reported to both rows.
      const moves = notices.filter((n) => n.notice.conversionId === 'field-related-list-columns-to-parent');
      expect(moves).toHaveLength(1);
      expect([...moves[0].indexes].sort()).toEqual([0, 1]);
    }
  });

  it('a list the parent row gives no tab, placed by a group: the group\'s tableColumns', () => {
    const p = { ...parent([placing]), relatedLists: ['sb_note'] };
    const { out } = run([p, columnsChild()]);
    expect((out[0] as any).relatedLists).toEqual(['sb_note']);
    expect((out[0] as any).fieldGroups[0]).toEqual({ ...placing, tableColumns: ['qty', 'name'] });
    expect((out[1] as any).fields.order).toEqual({ type: 'master_detail', reference: 'sb_order' });
  });

  it('runs before the title move, which labels the entry it wrote', () => {
    const { out } = run([bareParent(), columnsChild({ ...columnsFk, relatedListTitle: 'Order Lines' })]);
    expect((out[0] as any).relatedLists).toEqual([
      { list: 'sb_order_line', columns: ['qty', 'name'], label: 'Order Lines' },
      '*',
    ]);
    expect((out[1] as any).fields.order).toEqual({ type: 'master_detail', reference: 'sb_order' });
  });

  it('parent not in the batch: the columns are deleted with a notice (the one-row answer)', () => {
    const { out, notices } = run([columnsChild()]);
    expect(out).toEqual([applyConversionsToStoredItem('object', columnsChild())]);
    expect((out[0] as any).fields.order).toEqual({ type: 'master_detail', reference: 'sb_order' });
    expect(notices.map((n) => n.notice.to).join('\n')).toContain("the parent 'sb_order' is not in this row");
  });
});

describe('applyConversionsToStoredItems — a stored page row\'s detail entry beside the object rows (#41948)', () => {
  // A stored page row whose `object-master-detail-form` entry saves a parent
  // total and names no `amountField` (a row stored before protocol 19).
  const page = (details: unknown[]) => ({
    name: 'sb_order_desk',
    regions: [{ name: 'main', components: [{ type: 'object-master-detail-form', properties: { objectName: 'sb_order', details } }] }],
  });
  const lineChild = (fk: Record<string, unknown>) => child({ order: fk, line_total: { type: 'currency' } });
  const detailsOf = (item: unknown) => (item as any).regions[0].components[0].properties.details;

  function runPages(items: unknown[], beside: { objects?: unknown[]; objectExtensions?: unknown[] } = {}) {
    const notices: Array<{ notice: ConversionNotice; indexes: readonly number[] }> = [];
    const todos: Array<{ path: string; conversionId: string; index: number }> = [];
    const out = applyConversionsToStoredItems('page', items, {
      beside,
      onNotice: (notice, indexes) => notices.push({ notice, indexes }),
      onTodo: (t, index) => todos.push({ path: t.path, conversionId: t.conversionId, index }),
    });
    return { out, notices, todos };
  }

  it('the child row beside proves the column: `amountField` is written; alone the entry keeps its TODO', () => {
    const fk = { type: 'master_detail', reference: 'sb_order', inlineAmountField: 'line_total' };
    const entry = { childObject: 'sb_order_line', totalField: 'total_amount' };
    const other = page([]);
    const { out, notices, todos } = runPages([other, page([entry])], { objects: [parent([]), lineChild(fk)] });
    expect(detailsOf(out[1])).toEqual([{ ...entry, amountField: 'line_total' }]);
    expect(out[0]).toEqual(other);
    const md = notices.filter((n) => n.notice.conversionId === 'master-detail-amount-field-defaulted');
    expect(md.map((n) => [n.notice.to, n.indexes])).toEqual([['"line_total"', [1]]]);
    expect(todos).toEqual([]);

    // The other way: the same row with no object row beside it.
    const alone = runPages([page([entry])]);
    expect(detailsOf(alone.out[0])).toEqual([entry]);
    expect(alone.todos.map((t) => [t.conversionId, t.index])).toEqual([['master-detail-amount-field-defaulted', 0]]);
    expect(applyConversionsToStoredItem('page', page([entry]))).toEqual(page([entry]));
  });

  it('a child row whose FK declares no `inlineAmountField` proves `amount` only where it declares an `amount` field', () => {
    const fk = { type: 'lookup', reference: 'sb_order' };
    const entry = { childObject: 'sb_order_line', relationshipField: 'order', totalField: 'total_amount' };
    const withAmount = child({ order: fk, amount: { type: 'currency' } });
    const { out, todos } = runPages([page([entry])], { objects: [withAmount] });
    expect(detailsOf(out[0])).toEqual([{ ...entry, amountField: 'amount' }]);
    expect(todos).toEqual([]);

    // The other way: at rest, a child with no `amount` field does not prove the fallback.
    const without = runPages([page([entry])], { objects: [lineChild(fk)] });
    expect(detailsOf(without.out[0])).toEqual([entry]);
    expect(without.todos.map((t) => [t.conversionId, t.index])).toEqual([['master-detail-amount-field-defaulted', 0]]);
  });

  it('beside a child re-saved after a one-row read lost its FK `inlineAmountField`: TODO, never `amount`', () => {
    // Studio's object editor reads the child row alone: with no parent in that
    // stack the 19.1 move deletes `inlineAmountField` at rest without placing
    // it, and the save persists the child without it.
    const raw = lineChild({ type: 'master_detail', reference: 'sb_order', inlineAmountField: 'line_total' });
    const resaved = applyConversionsToStoredItem('object', raw) as { fields: Record<string, unknown> };
    expect(resaved.fields.order).toEqual({ type: 'master_detail', reference: 'sb_order' });
    const entry = { childObject: 'sb_order_line', relationshipField: 'order', totalField: 'total_amount' };

    // Beside the raw child the column is read off its FK.
    expect(detailsOf(runPages([page([entry])], { objects: [parent([placing]), raw] }).out[0]))
      .toEqual([{ ...entry, amountField: 'line_total' }]);

    const { out, todos } = runPages([page([entry])], { objects: [parent([placing]), resaved] });
    expect(detailsOf(out[0])).toEqual([entry]);
    expect(todos.map((t) => [t.conversionId, t.index])).toEqual([['master-detail-amount-field-defaulted', 0]]);
  });

  it('an entry whose child is not beside keeps its TODO, beside a converted one; the TODO names its row', () => {
    const fk = { type: 'master_detail', reference: 'sb_order', inlineAmountField: 'line_total' };
    const proven = { childObject: 'sb_order_line', totalField: 'total_amount' };
    const unproven = { childObject: 'sb_order_note', totalField: 'note_total' };
    const { out, todos } = runPages([page([]), page([proven, unproven])], { objects: [lineChild(fk)] });
    expect(detailsOf(out[1])).toEqual([{ ...proven, amountField: 'line_total' }, unproven]);
    expect(todos).toEqual([{
      conversionId: 'master-detail-amount-field-defaulted',
      path: 'pages[1].regions[0].components[0].properties.details[1].totalField',
      index: 1,
    }]);
  });

  it('reads the child FK before the 19.1 move takes it: the value the parent group would receive', () => {
    const fk = { type: 'master_detail', reference: 'sb_order', inlineAmountField: 'line_total' };
    const entry = { childObject: 'sb_order_line', totalField: 'total_amount' };
    const { out } = runPages([page([entry])], { objects: [parent([placing]), lineChild(fk)] });
    expect(detailsOf(out[0])).toEqual([{ ...entry, amountField: 'line_total' }]);
  });

  it('after the move was persisted, the parent\'s placing group carries the column: that one is written', () => {
    const fk = { type: 'master_detail', reference: 'sb_order' };
    const entry = { childObject: 'sb_order_line', totalField: 'total_amount' };
    const { out } = runPages([page([entry])], { objects: [parent([{ ...placing, amountField: 'line_total' }]), lineChild(fk)] });
    expect(detailsOf(out[0])).toEqual([{ ...entry, amountField: 'line_total' }]);
  });

  it('a stored extension row of the child that replaces the FK leaves the column unproven: TODO', () => {
    const fk = { type: 'master_detail', reference: 'sb_order', inlineAmountField: 'line_total' };
    const entry = { childObject: 'sb_order_line', totalField: 'total_amount' };
    const extension = { extend: 'sb_order_line', fields: { order: { type: 'master_detail', reference: 'sb_order' } } };
    const { out, todos } = runPages([page([entry])], { objects: [lineChild(fk)], objectExtensions: [extension] });
    expect(detailsOf(out[0])).toEqual([entry]);
    expect(todos.map((t) => t.index)).toEqual([0]);
  });

  it('two rows of the child\'s name beside the page: TODO, whichever comes first', () => {
    const served = lineChild({ type: 'master_detail', reference: 'sb_order', inlineAmountField: 'line_total' });
    const stale = child({ order: { type: 'master_detail', reference: 'sb_order' }, amount: { type: 'currency' }, line_total: { type: 'currency' } });
    const entry = { childObject: 'sb_order_line', totalField: 'total_amount' };
    for (const objects of [[stale, served], [served, stale]]) {
      const { out, todos } = runPages([page([entry])], { objects });
      expect(detailsOf(out[0])).toEqual([entry]);
      expect(todos.map((t) => [t.conversionId, t.index])).toEqual([['master-detail-amount-field-defaulted', 0]]);
    }
    // The other way: either row alone proves its own column.
    expect(detailsOf(runPages([page([entry])], { objects: [served] }).out[0])).toEqual([{ ...entry, amountField: 'line_total' }]);
    expect(detailsOf(runPages([page([entry])], { objects: [stale] }).out[0])).toEqual([{ ...entry, amountField: 'amount' }]);
  });

  it('two rows of the parent\'s name beside the page: TODO', () => {
    const fk = { type: 'master_detail', reference: 'sb_order', inlineAmountField: 'line_total' };
    const entry = { childObject: 'sb_order_line', totalField: 'total_amount' };
    const { out, todos } = runPages([page([entry])], {
      objects: [parent([placing]), parent([{ ...placing, amountField: 'amount' }]), lineChild(fk)],
    });
    expect(detailsOf(out[0])).toEqual([entry]);
    expect(todos.map((t) => t.index)).toEqual([0]);
    // The other way: one parent row, the same child.
    expect(detailsOf(runPages([page([entry])], { objects: [parent([placing]), lineChild(fk)] }).out[0]))
      .toEqual([{ ...entry, amountField: 'line_total' }]);
  });

  it('the FK and the placing group both declare a column: the group\'s, before and after the object rows convert', () => {
    const fk = { type: 'master_detail', reference: 'sb_order', inlineAmountField: 'line_total' };
    const entry = { childObject: 'sb_order_line', totalField: 'total_amount' };
    const objects = [parent([{ ...placing, amountField: 'amount' }]), child({ order: fk, amount: { type: 'currency' }, line_total: { type: 'currency' } })];
    expect(detailsOf(runPages([page([entry])], { objects }).out[0])).toEqual([{ ...entry, amountField: 'amount' }]);
    const converted = applyConversionsToStoredItems('object', objects);
    expect(detailsOf(runPages([page([entry])], { objects: converted }).out[0])).toEqual([{ ...entry, amountField: 'amount' }]);
  });

  it('a lone empty `amountField` whose placing group declares one: TODO, not deleted', () => {
    const fk = { type: 'master_detail', reference: 'sb_order' };
    const entry = { childObject: 'sb_order_line', amountField: '' };
    const { out, todos } = runPages([page([entry])], { objects: [parent([{ ...placing, amountField: 'line_total' }]), lineChild(fk)] });
    expect(detailsOf(out[0])).toEqual([entry]);
    expect(todos.map((t) => [t.conversionId, t.path])).toEqual([[
      'master-detail-amount-field-defaulted', 'pages[0].regions[0].components[0].properties.details[0].amountField',
    ]]);
    // The other way: the group declares none, so the empty string is deleted.
    expect(detailsOf(runPages([page([entry])], { objects: [parent([placing]), lineChild(fk)] }).out[0]))
      .toEqual([{ childObject: 'sb_order_line' }]);
  });

  it('answers the context rows nowhere: the object rows beside are not returned', () => {
    const fk = { type: 'master_detail', reference: 'sb_order', inlineAmountField: 'line_total' };
    const { out } = runPages([page([{ childObject: 'sb_order_line', totalField: 't' }])], { objects: [parent([placing]), lineChild(fk)] });
    expect(out).toHaveLength(1);
  });
});
