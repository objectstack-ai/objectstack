// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `field-title-keys-to-parent` (protocol 19.1, #41414 PR 2b) — the two edges
 * of #42373 the fixture pair (conversions.test.ts) does not reach:
 *
 *  1. a bare `child` entry on the parent where the child holds several
 *     relationships to it: the entry is split per relationship, so each list
 *     keeps its own title (a label on the bare child titles every list);
 *  2. a parent with no `relatedLists`: `[{ list, label }, '*']` moves the
 *     titled list's tab first, and the notice says so; a declared list with
 *     `'*'` keeps its order, and its notice does not.
 */

import { describe, expect, it } from 'vitest';

import { ALL_CONVERSIONS } from '../../registry.js';
import type { ConversionApplication, ConversionTodoDetail } from '../../types.js';

const conversion = () => ALL_CONVERSIONS.find((c) => c.id === 'field-title-keys-to-parent')!;

function run(stack: Record<string, unknown>, context?: { atRest?: boolean }) {
  const notices: ConversionApplication[] = [];
  const todos: ConversionTodoDetail[] = [];
  const out = conversion().apply(structuredClone(stack), (n) => notices.push(n), {
    ...context,
    reportTodo: (t) => todos.push(t),
  });
  return { out: out as { objects: Array<Record<string, any>>; translations?: any[] }, notices, todos };
}

const parent = (extra: Record<string, unknown> = {}) => ({
  name: 'account',
  label: 'Account',
  fields: { name: { type: 'text' } },
  ...extra,
});

/** A child holding two relationships to `account`, each with its own title unless left out. */
const twoFkChild = (billing: string | undefined, shipping: string | undefined) => ({
  name: 'invoice',
  label: 'Invoice',
  fields: {
    billing: { type: 'lookup', reference: 'account', ...(billing ? { relatedListTitle: billing } : {}) },
    shipping: { type: 'lookup', reference: 'account', ...(shipping ? { relatedListTitle: shipping } : {}) },
  },
});

describe('field-title-keys-to-parent — #42373 item 1: a bare child entry over two relationships', () => {
  it('splits the bare entry per relationship, in place, so each list keeps its own title', () => {
    const { out, notices, todos } = run({
      objects: [
        parent({ relatedLists: ['contact', 'invoice', '*'] }),
        twoFkChild('Billed Invoices', 'Shipped Invoices'),
      ],
    });
    expect(out.objects[0]!.relatedLists).toEqual([
      'contact',
      { list: 'invoice.billing', label: 'Billed Invoices' },
      { list: 'invoice.shipping', label: 'Shipped Invoices' },
      '*',
    ]);
    expect(out.objects[1]!.fields).toEqual({
      billing: { type: 'lookup', reference: 'account' },
      shipping: { type: 'lookup', reference: 'account' },
    });
    expect(todos).toEqual([]);
    expect(notices.map((n) => n.to)).toEqual([
      "label of the relatedLists entry 'invoice.billing' of 'account'",
      "label of the relatedLists entry 'invoice.shipping' of 'account'",
    ]);
  });

  it('moves each bundle string to its own split entry', () => {
    const { out } = run({
      objects: [parent({ relatedLists: ['invoice'] }), twoFkChild('Billed Invoices', 'Shipped Invoices')],
      translations: [{
        'zh-CN': { objects: { invoice: { fields: { billing: { relatedListTitle: '账单发票' }, shipping: { relatedListTitle: '发货发票' } } } } },
      }],
    });
    expect(out.translations![0]['zh-CN'].objects).toEqual({
      account: {
        _relatedLists: {
          'invoice.billing': { label: '账单发票' },
          'invoice.shipping': { label: '发货发票' },
        },
      },
    });
  });

  it('keeps the bare entry\'s columns on every split entry, and titles only the titled relationship', () => {
    const { out } = run({
      objects: [
        parent({ relatedLists: [{ list: 'invoice', columns: ['name'] }] }),
        twoFkChild(undefined, 'Shipped Invoices'),
      ],
    });
    expect(out.objects[0]!.relatedLists).toEqual([
      { list: 'invoice.billing', columns: ['name'] },
      { list: 'invoice.shipping', columns: ['name'], label: 'Shipped Invoices' },
    ]);
  });

  it('does not split a bare entry that already declares its own label: it covers both lists and stands', () => {
    const { out, notices } = run({
      objects: [
        parent({ relatedLists: [{ list: 'invoice', label: 'All Invoices' }] }),
        twoFkChild('Billed Invoices', 'Shipped Invoices'),
      ],
    });
    expect(out.objects[0]!.relatedLists).toEqual([{ list: 'invoice', label: 'All Invoices' }]);
    expect(notices.map((n) => n.to)).toEqual([
      "(removed: the relatedLists entry for 'invoice' of 'account' declares its own label, which stands)",
      "(removed: the relatedLists entry for 'invoice' of 'account' declares its own label, which stands)",
    ]);
  });

  it('does not split the bare entry of a child holding ONE relationship: the bare entry takes the label', () => {
    const { out } = run({
      objects: [
        parent({ relatedLists: ['invoice'] }),
        { name: 'invoice', fields: { billing: { type: 'lookup', reference: 'account', relatedListTitle: 'Invoices' } } },
      ],
    });
    expect(out.objects[0]!.relatedLists).toEqual([{ list: 'invoice', label: 'Invoices' }]);
  });
});

/**
 * A child whose OBJECT holds one relationship to `account` while an extension
 * of it in the same stack adds a second: each owner counts one, but the bare
 * `invoice` entry draws both lists, so the title still goes on its own
 * `invoice.billing` entry (the trigger counts across the stack, as the split does).
 */
const crossOwner = (relatedLists?: unknown[]) => ({
  objects: [
    parent(relatedLists ? { relatedLists } : {}),
    { name: 'invoice', fields: { billing: { type: 'lookup', reference: 'account', relatedListTitle: 'Billed Invoices' } } },
  ],
  objectExtensions: [
    { extend: 'invoice', fields: { shipping: { type: 'lookup', reference: 'account', relatedListTitle: 'Shipped Invoices' } } },
  ],
});

describe('field-title-keys-to-parent — #42373 item 1: the object FK and an extension FK of one child', () => {
  it('splits a bare entry per relationship across the object and its extension', () => {
    const { out, notices, todos } = run(crossOwner(['invoice', '*']));
    expect(out.objects[0]!.relatedLists).toEqual([
      { list: 'invoice.billing', label: 'Billed Invoices' },
      { list: 'invoice.shipping', label: 'Shipped Invoices' },
      '*',
    ]);
    expect(todos).toEqual([]);
    expect(notices.map((n) => n.to)).toEqual([
      "label of the relatedLists entry 'invoice.billing' of 'account'",
      "label of the relatedLists entry 'invoice.shipping' of 'account'",
    ]);
  });

  it("writes one child.field entry per title where the parent declared no relatedLists, never the bare child", () => {
    const { out } = run(crossOwner());
    expect(out.objects[0]!.relatedLists).toEqual([
      { list: 'invoice.billing', label: 'Billed Invoices' },
      { list: 'invoice.shipping', label: 'Shipped Invoices' },
      '*',
    ]);
  });
});

describe("field-title-keys-to-parent — #42373 item 2: '*' written after the entry moves its tab first", () => {
  it("writes [{ list, label }, '*'] where the parent declared no relatedLists, and the notice says the tab moves first", () => {
    const { out, notices } = run({
      objects: [
        parent(),
        { name: 'contact', fields: { account: { type: 'lookup', reference: 'account' } } },
        { name: 'invoice', fields: { account: { type: 'lookup', reference: 'account', relatedListTitle: 'Invoices' } } },
      ],
    });
    expect(out.objects[0]!.relatedLists).toEqual([{ list: 'invoice', label: 'Invoices' }, '*']);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.to).toContain("'account' declared no relatedLists, so this list's tab now stands first");
  });

  it("keeps a declared list's order (the entry goes just before '*'), and that notice claims no move", () => {
    const { out, notices } = run({
      objects: [
        parent({ relatedLists: ['contact', '*'] }),
        { name: 'contact', fields: { account: { type: 'lookup', reference: 'account' } } },
        { name: 'invoice', fields: { account: { type: 'lookup', reference: 'account', relatedListTitle: 'Invoices' } } },
      ],
    });
    expect(out.objects[0]!.relatedLists).toEqual(['contact', { list: 'invoice', label: 'Invoices' }, '*']);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.to).toBe("label of the relatedLists entry 'invoice' of 'account'");
  });
});
