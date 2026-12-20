// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #41414 (contract L2 S1 on PR #42201): the batch the boot hydration and the
 * stored pass ask before converting object rows one at a time.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyConversionsToStoredItem } from '@objectstack/spec';
import { servedFromStoredBatch, storedObjectRowsBatch, withStoredBatch } from './stored-object-rows-batch.js';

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
      expect(line).toContain('run "os migrate meta --stored --apply" to persist it on both');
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
  });
});
