// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #41414 (contract L2 S1 on PR #42201): the batch the boot hydration and the
 * stored pass ask before converting object rows one at a time.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyConversionsToStoredItem, type ConversionTodoNotice } from '@objectstack/spec';
import {
  servedFromStoredBatch,
  storedBatchPassPendingRefusal,
  storedKeysAwaitingBatchPass,
  storedObjectRowsBatch,
  withStoredBatch,
} from './stored-object-rows-batch.js';

const LINES = { key: 'lines', label: 'Lines', relatedList: 'sb_order_line' };
const parent = (fieldGroups: unknown[]) => ({ name: 'sb_order', label: 'Order', fields: {}, fieldGroups });
const CHILD = {
  name: 'sb_order_line',
  label: 'Order Line',
  fields: {
    order: {
      type: 'master_detail',
      reference: 'sb_order',
      inlineEdit: 'form',
      inlineColumns: [{ name: 'qty' }],
      inlineAmountField: 'amount',
    },
  },
};
const row = (body: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  type: 'object',
  state: 'active',
  name: body.name,
  metadata: JSON.stringify(body),
  ...extra,
});

describe('storedObjectRowsBatch', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers the parent and the child of a move, nothing else', () => {
    const p = row(parent([LINES]), { package_id: 'com.acme.core' });
    const c = row(CHILD, { package_id: 'com.acme.sales' });
    const other = row({ name: 'sb_other', label: 'Other', fields: {} });
    const view = { type: 'view', state: 'active', name: 'v', metadata: '{}' };
    const batch = storedObjectRowsBatch([c, p, other, view]);
    expect([...batch.keys()]).toEqual(expect.arrayContaining([p, c]));
    expect(batch.size).toBe(2);
    expect((servedFromStoredBatch(batch, p) as any).fieldGroups[0]).toEqual({
      ...LINES, inlineEdit: 'form', formColumns: [{ name: 'qty' }], amountField: 'amount',
    });
    expect((servedFromStoredBatch(batch, c) as any).fields.order).toEqual({ type: 'master_detail', reference: 'sb_order' });
    expect(servedFromStoredBatch(batch, other)).toBeUndefined();
    const lines = (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).toContain('run "os migrate meta --stored --apply" over every type (no --type) to persist it on both');
      expect(line).not.toContain('Studio edit → save');
    }
  });

  it('no placing group: nothing moves, so the batch answers no row', () => {
    expect(storedObjectRowsBatch([row(parent([{ key: 'info', label: 'Info' }])), row(CHILD)]).size).toBe(0);
  });

  it('a draft parent does not receive an active child\'s values; an excluded row takes no part', () => {
    expect(storedObjectRowsBatch([row(parent([LINES]), { state: 'draft' }), row(CHILD)]).size).toBe(0);
    const p = row(parent([LINES]), { id: 'legacy' });
    expect(storedObjectRowsBatch([p, row(CHILD)], (r) => (r as { id?: string }).id !== 'legacy').size).toBe(0);
  });

  it('the stored pass reads the batch item and notices, and the one-row TODOs', () => {
    const p = row(parent([LINES]));
    const c = row(CHILD);
    const batch = storedObjectRowsBatch([p, c]);
    const alone = { item: applyConversionsToStoredItem('object', parent([LINES])), notices: [], todos: [] };
    const merged = withStoredBatch(batch, p, alone);
    expect(merged.notices.map((n) => n.to)).toEqual([
      "inlineEdit on the field group 'lines'",
      "formColumns on the field group 'lines'",
      "amountField on the field group 'lines'",
    ]);
    expect(merged.todos).toBe(alone.todos);
    const elsewhere = row({ name: 'x', label: 'X', fields: {} });
    expect(withStoredBatch(batch, elsewhere, alone)).toBe(alone);
  });

  describe('stored translation rows (#41414 PR 2b)', () => {
    const TITLED_CHILD = {
      name: 'sb_order_line',
      label: 'Order Line',
      fields: { order: { type: 'master_detail', reference: 'sb_order', inlineTitle: 'Line Items' } },
    };
    const tRow = (name: string, bundle: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      type: 'translation', state: 'active', name, metadata: JSON.stringify(bundle), ...extra,
    });
    const ZH = { name: 'zh', locale: 'zh-CN', objects: { sb_order_line: { fields: { order: { label: '订单', inlineTitle: '明细' } } } } };

    it('moves a translation row\'s FK title string onto the parent\'s section key, read off the object rows beside it', () => {
      const p = row(parent([LINES]));
      const c = row(TITLED_CHILD);
      const t = tRow('zh', ZH);
      const batch = storedObjectRowsBatch([p, c, t]);
      const served = servedFromStoredBatch(batch, t) as any;
      expect(served.objects.sb_order._sections.lines.label).toBe('明细');
      expect(served.objects.sb_order_line.fields.order).toEqual({ label: '订单' });
      // The object rows are context: the parent's group takes the FK's title.
      expect((servedFromStoredBatch(batch, p) as any).fieldGroups[0].label).toBe('Line Items');
      const lines = (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((x) => String(x[0]));
      expect(lines.some((l) => l.startsWith('[Protocol] stored translation/zh') && l.includes('os migrate meta --stored --apply'))).toBe(true);
    });

    it('answers no translation row when no object row of its state stands beside it', () => {
      const t = tRow('zh', ZH);
      expect(storedObjectRowsBatch([t]).size).toBe(0);
      const draftParent = row(parent([LINES]), { state: 'draft' });
      const draftChild = row(TITLED_CHILD, { state: 'draft' });
      expect(storedObjectRowsBatch([draftParent, draftChild, t]).has(t)).toBe(false);
    });

    // #42373 item 3: a draft translation row beside active object rows.
    it('a draft translation row beside only active object rows moves its string, read off the active rows', () => {
      const t = tRow('zh', ZH, { state: 'draft' });
      const batch = storedObjectRowsBatch([row(parent([LINES])), row(TITLED_CHILD), t]);
      expect(batch.has(t)).toBe(true);
      const served = servedFromStoredBatch(batch, t) as any;
      expect(served.objects.sb_order._sections.lines.label).toBe('明细');
      expect(served.objects.sb_order_line.fields.order).toEqual({ label: '订单' });
    });

    it('a draft translation row reads a draft object row of its state before the active row of that name', () => {
      // Draft parent (only in draft) beside the active child: both are read.
      const t = tRow('zh', ZH, { state: 'draft' });
      const draftParent = row(parent([LINES]), { state: 'draft' });
      expect(storedObjectRowsBatch([draftParent, row(TITLED_CHILD), t]).has(t)).toBe(true);
      // A draft child row without the title shadows the active child that has
      // it: nothing moves, so the batch does not answer the row.
      const untitled = { ...TITLED_CHILD, fields: { order: { type: 'master_detail', reference: 'sb_order' } } };
      const shadowed = storedObjectRowsBatch([
        row(parent([LINES])), row(TITLED_CHILD), row(untitled, { state: 'draft' }), t,
      ]);
      expect(shadowed.has(t)).toBe(false);
    });

    it('an active translation row never reads a draft object row', () => {
      const t = tRow('zh', ZH);
      const draftChild = row(TITLED_CHILD, { state: 'draft' });
      expect(storedObjectRowsBatch([row(parent([LINES])), draftChild, t]).has(t)).toBe(false);
    });
  });
});

describe('storedObjectRowsBatch — stored page rows beside the object rows (#41948)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const LINE_CHILD = {
    name: 'sb_order_line',
    label: 'Order Line',
    fields: {
      order: { type: 'master_detail', reference: 'sb_order', inlineAmountField: 'line_total' },
      line_total: { type: 'currency' },
    },
  };
  const ENTRY = { childObject: 'sb_order_line', totalField: 'total_amount' };
  const desk = (details: unknown[]) => ({
    name: 'sb_order_desk',
    label: 'Order Desk',
    regions: [{ name: 'main', components: [{ type: 'object-master-detail-form', properties: { objectName: 'sb_order', details } }] }],
  });
  const pRow = (body: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    type: 'page', state: 'active', name: body.name, metadata: JSON.stringify(body), ...extra,
  });
  const detailsOf = (item: unknown) => (item as any).regions[0].components[0].properties.details;

  it('a page row whose child is a stored row of its state is served with `amountField` written, the page type defaulted', () => {
    const pg = pRow(desk([ENTRY]));
    const batch = storedObjectRowsBatch([pg, row(LINE_CHILD), row(parent([]))]);
    expect(batch.has(pg)).toBe(true);
    const served = servedFromStoredBatch(batch, pg) as any;
    expect(detailsOf(served)).toEqual([{ ...ENTRY, amountField: 'line_total' }]);
    // The one-row read's page default (`convertStoredItem`) holds on this door too.
    expect(served.type).toBeDefined();
    const lines = (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((x) => String(x[0]));
    expect(lines.some((l) => l.startsWith('[Protocol] stored page/sb_order_desk') && l.includes('os migrate meta --stored --apply'))).toBe(true);
  });

  it('the page wording rides only the detail entry\'s notice; another notice of the row keeps the one-row remedy', () => {
    const body = {
      ...desk([ENTRY]),
      regions: [{
        name: 'main',
        components: [
          ...desk([ENTRY]).regions[0].components,
          { type: 'record:line_items', properties: { childObject: 'sb_order_line', relationshipField: 'order', columns: [{ name: 'qty' }], totalField: 'total_amount' } },
        ],
      }],
    };
    const pg = pRow(body);
    servedFromStoredBatch(storedObjectRowsBatch([pg, row(LINE_CHILD)]), pg);
    const lines = (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((x) => String(x[0]));
    const detail = lines.filter((l) => l.includes('.details[0].amountField'));
    const node = lines.filter((l) => l.includes('components[1].properties.amountField'));
    expect(detail).toHaveLength(1);
    expect(node).toHaveLength(1);
    expect(detail[0]).toContain('read off the stored object rows beside it');
    expect(node[0]).not.toContain('read off the stored object rows beside it');
    expect(node[0]).toContain('re-save it');
  });

  it('answers no page row the batch does not convert: child absent, no object row of its state, an excluded row', () => {
    const unproven = pRow(desk([{ childObject: 'sb_order_note', totalField: 'note_total' }]));
    expect(storedObjectRowsBatch([unproven, row(LINE_CHILD)]).has(unproven)).toBe(false);
    const pg = pRow(desk([ENTRY]));
    expect(storedObjectRowsBatch([pg]).has(pg)).toBe(false);
    expect(storedObjectRowsBatch([pg, row(LINE_CHILD, { state: 'draft' })]).has(pg)).toBe(false);
    const legacy = pRow(desk([ENTRY]), { id: 'legacy' });
    expect(storedObjectRowsBatch([legacy, row(LINE_CHILD)], (r) => (r as { id?: string }).id !== 'legacy').has(legacy)).toBe(false);
  });

  it('reads no object row the door declines beside a page: the entry keeps its TODO', () => {
    const pg = pRow(desk([ENTRY]));
    const declined = new Set(['sb_order_line']);
    const batch = storedObjectRowsBatch([pg, row(LINE_CHILD)], undefined, { declinesObjectRow: (name) => declined.has(name) });
    expect(batch.has(pg)).toBe(false);
    // The other way: the door declines another name, so the child row is read.
    const read = storedObjectRowsBatch([pg, row(LINE_CHILD)], undefined, { declinesObjectRow: (name) => name === 'sb_other' });
    expect(detailsOf(servedFromStoredBatch(read, pg))).toEqual([{ ...ENTRY, amountField: 'line_total' }]);
  });

  it('two object rows of the child\'s name in the page row\'s state: the entry keeps its TODO', () => {
    const bare = { ...LINE_CHILD, fields: { ...LINE_CHILD.fields, order: { type: 'master_detail', reference: 'sb_order' }, amount: { type: 'currency' } } };
    const pg = pRow(desk([ENTRY]));
    expect(storedObjectRowsBatch([pg, row(bare, { package_id: 'com.vendor' }), row(LINE_CHILD)]).has(pg)).toBe(false);
    expect(storedObjectRowsBatch([pg, row(LINE_CHILD), row(bare, { package_id: 'com.vendor' })]).has(pg)).toBe(false);
    // The other way: the second row is of another state, so one row of the name is read.
    expect(storedObjectRowsBatch([pg, row(bare, { state: 'draft' }), row(LINE_CHILD)]).has(pg)).toBe(true);
  });

  it('a stored object_extension row of the child that replaces the FK keeps the entry a TODO', () => {
    const pg = pRow(desk([ENTRY]));
    const ext = {
      type: 'object_extension', state: 'active', name: 'sb_order_line.ext',
      metadata: JSON.stringify({ extend: 'sb_order_line', fields: { order: { type: 'master_detail', reference: 'sb_order' } } }),
    };
    expect(storedObjectRowsBatch([pg, row(LINE_CHILD), ext]).has(pg)).toBe(false);
  });

  it('the stored pass: the batch item, and the batch\'s TODOs in place of the one-row TODOs of its entries', () => {
    const body = desk([ENTRY, { childObject: 'sb_order_note', totalField: 'note_total' }]);
    const pg = pRow(body);
    const batch = storedObjectRowsBatch([pg, row(LINE_CHILD)]);
    const todos: ConversionTodoNotice[] = [];
    const aloneItem = applyConversionsToStoredItem('page', body, { onTodo: (t) => todos.push(t) });
    const foreign = { ...todos[0], conversionId: 'some-refused-shape', path: 'pages[0].elsewhere' };
    const alone = { item: aloneItem, notices: [], todos: [...todos, foreign] };
    expect(alone.todos.map((t) => t.path)).toEqual([
      'pages[0].regions[0].components[0].properties.details[0].totalField',
      'pages[0].regions[0].components[0].properties.details[1].totalField',
      'pages[0].elsewhere',
    ]);
    const merged = withStoredBatch(batch, pg, alone);
    expect(detailsOf(merged.item)[0]).toEqual({ ...ENTRY, amountField: 'line_total' });
    expect(merged.notices.map((n) => n.conversionId)).toContain('master-detail-amount-field-defaulted');
    expect(merged.todos.map((t) => t.path)).toEqual([
      'pages[0].elsewhere',
      'pages[0].regions[0].components[0].properties.details[1].totalField',
    ]);
  });
});

describe('storedKeysAwaitingBatchPass — the keys only the stored pass can place (#42392)', () => {
  it('lists each moved key of a relationship field whose parent is another row, and nothing else', () => {
    const titled = {
      ...CHILD,
      fields: { ...CHILD.fields, order: { ...CHILD.fields.order, relatedListTitle: 'Lines', relatedListColumns: ['qty', 'name'] } },
    };
    expect(storedKeysAwaitingBatchPass(titled)).toEqual([
      'fields.order.relatedListColumns',
      'fields.order.inlineEdit',
      'fields.order.inlineColumns',
      'fields.order.inlineAmountField',
      'fields.order.relatedListTitle',
    ]);
  });

  it('the other way: a canonical child, a non-relationship field, a self-relationship, columns the pass places nowhere and a non-object answer nothing', () => {
    expect(storedKeysAwaitingBatchPass({ ...CHILD, fields: { order: { type: 'master_detail', reference: 'sb_order' } } })).toEqual([]);
    // The keys acted on nothing here: the pass deletes them as the read does.
    expect(storedKeysAwaitingBatchPass({ ...CHILD, fields: { note: { type: 'text', inlineAmountField: 'amount' } } })).toEqual([]);
    // The parent is the row itself: the read alone holds it and converts as the batch does.
    expect(storedKeysAwaitingBatchPass({
      name: 'sb_task',
      label: 'Task',
      fields: { parent_task: { type: 'lookup', reference: 'sb_task', inlineAmountField: 'hours' } },
      fieldGroups: [{ key: 'subtasks', label: 'Subtasks', relatedList: 'sb_task.parent_task' }],
    })).toEqual([]);
    // #41415: relatedListColumns the pass deletes with the parent beside it too (it places them nowhere).
    const columnsOnly = (order: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      storedKeysAwaitingBatchPass({ ...CHILD, ...extra, fields: { order: { type: 'master_detail', reference: 'sb_order', ...order } } });
    // Equal to what the list derives anyway: the child's highlightFields, led by its name field.
    expect(columnsOnly({ relatedListColumns: ['name', 'qty'] }, { highlightFields: ['name', 'qty'] })).toEqual([]);
    // A relationship that derives no list.
    expect(columnsOnly({ relatedList: false, relatedListColumns: ['qty'] })).toEqual([]);
    expect(columnsOnly({ relatedListColumns: ['qty'] }, { enable: { apiEnabled: false } })).toEqual([]);
    // CONTROL: the same columns in another order are moved, so the save waits.
    expect(columnsOnly({ relatedListColumns: ['qty', 'name'] }, { highlightFields: ['name', 'qty'] }))
      .toEqual(['fields.order.relatedListColumns']);
    expect(storedKeysAwaitingBatchPass(undefined)).toEqual([]);
    expect(storedKeysAwaitingBatchPass({ name: 'x', fields: [] })).toEqual([]);
  });

  it('the refusal is the ADR-0112 409 of a conflict with the stored state, naming the keys and the whole pass', () => {
    const err = storedBatchPassPendingRefusal('sb_order_line', 'active', ['fields.order.inlineAmountField']);
    expect(err.code).toBe('RESOURCE_CONFLICT');
    expect(err.status).toBe(409);
    expect(err.details).toEqual({ paths: ['fields.order.inlineAmountField'], state: 'active' });
    expect(err.message).toContain('fields.order.inlineAmountField');
    expect(err.message).toContain('"os migrate meta --stored --apply" over every type (no --type) first');
  });
});

describe('storedObjectRowsBatch — two stored object rows of the parent\'s name (#42314 item 1)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const MOVED = { ...LINES, inlineEdit: 'form', formColumns: [{ name: 'qty' }], amountField: 'amount' };
  const groupsOf = (item: unknown) => (item as { fieldGroups: unknown[] }).fieldGroups;

  it('the child\'s values land on the row of the child\'s package, whichever row comes first', () => {
    for (const order of ['core first', 'sales first'] as const) {
      const core = row(parent([LINES]), { package_id: 'com.acme.core' });
      const sales = row(parent([LINES]), { package_id: 'com.acme.sales' });
      const c = row(CHILD, { package_id: 'com.acme.sales' });
      const rows = order === 'core first' ? [core, sales, c] : [sales, core, c];
      const batch = storedObjectRowsBatch(rows);
      expect(groupsOf(batch.get(sales)?.item)[0], order).toEqual(MOVED);
      expect(batch.has(core), order).toBe(false);
      expect((batch.get(c)?.item as any).fields.order, order).toEqual({ type: 'master_detail', reference: 'sb_order' });
      expect(batch.get(c)?.moved, order).toBeUndefined();
    }
  });

  it('no row of the child\'s package: the values move onto neither row, and the notice says why', () => {
    const core = row(parent([LINES]), { package_id: 'com.acme.core' });
    const vendor = row(parent([LINES]), { package_id: 'com.vendor' });
    const c = row(CHILD, { package_id: 'com.acme.sales' });
    const batch = storedObjectRowsBatch([core, vendor, c]);
    expect(batch.has(core)).toBe(false);
    expect(batch.has(vendor)).toBe(false);
    const entry = batch.get(c);
    expect(entry?.moved).toBe(false);
    expect((entry?.item as any).fields.order).toEqual({ type: 'master_detail', reference: 'sb_order' });
    const said = entry?.notices.filter((n) => entry.unplaced?.has(n)) ?? [];
    expect(said.map((n) => n.path.replace(/^objects\[\d+\]/, 'objects[i]'))).toEqual([
      'objects[i].fields.order.inlineEdit',
      'objects[i].fields.order.inlineColumns',
      'objects[i].fields.order.inlineAmountField',
    ]);
    for (const n of said) {
      expect(n.to).toContain("2 stored active object rows are named 'sb_order' (packages: 'com.acme.core', 'com.vendor')");
      expect(n.to).toContain("this row's package ('com.acme.sales')");
      expect(n.message).toContain(n.to);
    }
    servedFromStoredBatch(batch, c);
    const lines = (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((x) => String(x[0]));
    expect(lines.length).toBe(3);
    for (const line of lines) {
      expect(line).toContain('moved onto none of them');
      expect(line).not.toContain('this move spans two rows');
    }
  });

  it('two rows of the name in the child\'s own package are no answer either', () => {
    const a = row(parent([LINES]), { package_id: 'com.acme.sales', id: 'a' });
    const b = row(parent([LINES]), { package_id: 'com.acme.sales', id: 'b' });
    const c = row(CHILD, { package_id: 'com.acme.sales' });
    const batch = storedObjectRowsBatch([a, b, c]);
    expect(batch.has(a) || batch.has(b)).toBe(false);
    expect(batch.get(c)?.moved).toBe(false);
  });

  /** A parent row that refers back to the child: its own relationship names `sb_order_line`. */
  const referringBack = () => ({ ...parent([LINES]), fields: { last_line: { type: 'lookup', reference: 'sb_order_line' } } });

  it('no row of the child\'s package, and a parent row refers back to the child: no row receives the values', () => {
    for (const order of ['core first', 'vendor first'] as const) {
      for (const vendorRefersBack of [false, true]) {
        const label = `${order}, vendor ${vendorRefersBack ? 'refers back too' : 'does not refer back'}`;
        const core = row(referringBack(), { package_id: 'com.acme.core' });
        const vendor = row(vendorRefersBack ? referringBack() : parent([LINES]), { package_id: 'com.vendor' });
        const c = row(CHILD, { package_id: 'com.acme.sales' });
        const batch = storedObjectRowsBatch(order === 'core first' ? [core, vendor, c] : [vendor, core, c]);
        for (const refused of [core, vendor]) {
          expect(batch.has(refused), label).toBe(false);
          const served = batch.get(refused)?.item ?? JSON.parse(refused.metadata);
          expect(groupsOf(served)[0], label).toEqual(LINES);
        }
        const entry = batch.get(c);
        expect(entry?.moved, label).toBe(false);
        expect(entry?.unplaced?.size, label).toBe(3);
        expect((entry?.item as any).fields.order, label).toEqual({ type: 'master_detail', reference: 'sb_order' });
      }
    }
  });

  it('the child\'s package has a row, and the other row refers back to the child: only the child\'s package row receives the values', () => {
    for (const order of ['core first', 'sales first'] as const) {
      const core = row(referringBack(), { package_id: 'com.acme.core' });
      const sales = row(parent([LINES]), { package_id: 'com.acme.sales' });
      const c = row(CHILD, { package_id: 'com.acme.sales' });
      const batch = storedObjectRowsBatch(order === 'core first' ? [core, sales, c] : [sales, core, c]);
      expect(groupsOf(batch.get(sales)?.item)[0], order).toEqual(MOVED);
      expect(batch.has(core), order).toBe(false);
      expect(batch.get(c)?.moved, order).toBeUndefined();
      expect((batch.get(c)?.item as any).fields.order, order).toEqual({ type: 'master_detail', reference: 'sb_order' });
    }
  });

  it('a parent whose own relationship the rule placed on the child still gives the child its value, once', () => {
    // `core` refers back to the child with a related-list title the batch moves:
    // the rule places that relationship on the one `sb_order_line` row, so the
    // child receives it, while the child's own values land on `sales` only.
    const titled = { ...parent([LINES]), fields: { last_line: { type: 'lookup', reference: 'sb_order_line', relatedListTitle: 'Orders' } } };
    const core = row(titled, { package_id: 'com.acme.core' });
    const sales = row(parent([LINES]), { package_id: 'com.acme.sales' });
    const c = row(CHILD, { package_id: 'com.acme.sales' });
    const batch = storedObjectRowsBatch([core, sales, c]);
    expect(groupsOf(batch.get(sales)?.item)[0]).toEqual(MOVED);
    expect(batch.get(core)?.moved).toBeUndefined();
    expect((batch.get(core)?.item as any).fields.last_line).toEqual({ type: 'lookup', reference: 'sb_order_line' });
    const childItem = batch.get(c)?.item as any;
    expect(JSON.stringify(childItem)).toContain('Orders');
    expect(JSON.stringify(childItem).split('Orders').length).toBe(2);
    expect(groupsOf(batch.get(core)?.item)[0]).toEqual(LINES);
  });

  it('a parent and child that each place a relationship on the other: each value moves once, each notice once', () => {
    // `sales` is the child's parent and refers back to the child: it is both a
    // parent of the child's stack and a child of it.
    const titled = { ...parent([LINES]), fields: { last_line: { type: 'lookup', reference: 'sb_order_line', relatedListTitle: 'Orders' } } };
    const core = row(parent([LINES]), { package_id: 'com.acme.core' });
    const sales = row(titled, { package_id: 'com.acme.sales' });
    const c = row(CHILD, { package_id: 'com.acme.sales' });
    const batch = storedObjectRowsBatch([core, sales, c]);
    expect(groupsOf(batch.get(sales)?.item)[0]).toEqual(MOVED);
    expect(batch.has(core)).toBe(false);
    const notices = batch.get(c)?.notices ?? [];
    const titles = notices.filter((n) => n.conversionId === 'field-title-keys-to-parent');
    expect(titles.length).toBe(1);
    expect(new Set(notices.map((n) => `${n.conversionId} ${n.path}`)).size).toBe(notices.length);
  });

  it('a name only one row carries still moves across packages beside a same-named pair elsewhere', () => {
    const p = row(parent([LINES]), { package_id: 'com.acme.core' });
    const c = row(CHILD, { package_id: 'com.acme.sales' });
    const twinA = row({ name: 'sb_twin', label: 'Twin', fields: {} }, { package_id: 'com.a' });
    const twinB = row({ name: 'sb_twin', label: 'Twin', fields: {} }, { package_id: 'com.b' });
    const batch = storedObjectRowsBatch([twinA, p, twinB, c]);
    expect(groupsOf(batch.get(p)?.item)[0]).toEqual(MOVED);
    expect(batch.get(c)?.notices.some((n) => n.to === "inlineEdit on the field group 'lines'")).toBe(true);
    expect(batch.has(twinA) || batch.has(twinB)).toBe(false);
  });
});

describe('storedObjectRowsBatch — every object row answered off one run of the chain (#42314 item 2)', () => {
  /** An untouched row in a pre-protocol shape: the `Z`-suffixed `time` default `time-default-utc-suffix-dropped` converts. */
  const LEGACY = { name: 'sb_shift', label: 'Shift', fields: { opens: { type: 'time', label: 'Opens', defaultValue: '12:00Z' } } };
  /** A child whose parent is no stored row: the batch entries delete its keys, as the one-row read does. */
  const ORPHAN = { ...CHILD, name: 'sb_orphan_line', fields: { order: { ...CHILD.fields.order, reference: 'sb_code_parent' } } };

  /** The one-row conversion of a body: what `convertStoredItemDetailed` answers. */
  const alone = (body: unknown) => {
    const notices: unknown[] = [];
    const item = applyConversionsToStoredItem('object', body, { onNotice: (n) => notices.push(n) });
    return { item, notices };
  };

  it('a row no move touches is answered its one-row conversion, item and notices in order, and is not served by the batch', () => {
    const p = row(parent([LINES]));
    const c = row(CHILD);
    const legacy = row(LEGACY);
    const orphan = row(ORPHAN);
    const batch = storedObjectRowsBatch([c, p, legacy, orphan], undefined, { answerEveryObjectRow: true });
    expect(batch.size).toBe(4);
    for (const [r, body] of [[legacy, LEGACY], [orphan, ORPHAN]] as const) {
      const entry = batch.get(r);
      expect(entry?.alone).toBe(true);
      expect({ item: entry?.item, notices: entry?.notices }).toEqual(alone(body));
      expect(entry?.notices.length).toBeGreaterThan(0);
      expect(servedFromStoredBatch(batch, r)).toBeUndefined();
    }
    // The moved rows are answered as without the option.
    expect(batch.get(p)?.alone).toBeUndefined();
    expect(batch.get(c)?.alone).toBeUndefined();
    expect((servedFromStoredBatch(batch, p) as any).fieldGroups[0].inlineEdit).toBe('form');
  });

  it('a batch of two rows of one name answers its untouched rows the same way', () => {
    const a = row(LEGACY, { package_id: 'com.acme.a' });
    const b = row(LEGACY, { package_id: 'com.acme.b' });
    const batch = storedObjectRowsBatch([a, b], undefined, { answerEveryObjectRow: true });
    for (const r of [a, b]) expect({ item: batch.get(r)?.item, notices: batch.get(r)?.notices, alone: batch.get(r)?.alone }).toEqual({ ...alone(LEGACY), alone: true });
  });

  it('the other way: without the option no untouched row is answered, and with it no row the batch cannot read', () => {
    const legacy = row(LEGACY);
    expect(storedObjectRowsBatch([legacy]).size).toBe(0);
    const unreadable = { type: 'object', state: 'active', name: 'sb_bad', metadata: '{not json' };
    const view = { type: 'view', state: 'active', name: 'v', metadata: '{}' };
    const batch = storedObjectRowsBatch([legacy, unreadable, view], undefined, { answerEveryObjectRow: true });
    expect([...batch.keys()]).toEqual([legacy]);
  });
});
