// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `field-title-keys-to-parent` (protocol 19.1, #41414 PR 2b) — the two edges
 * of #42373 the fixture pair (conversions.test.ts) does not reach:
 *
 *  1. a bare `child` entry on the parent where the child holds several
 *     relationships to it: the entry is split per relationship, so each list
 *     keeps its own title (a label on the bare child titles every list);
 *  2. a parent with no `relatedLists`: `[{ list, label }, '*']` moves the
 *     titled list's tab first, and the notice says so; an entry placed before
 *     a declared `'*'` now precedes the remaining lists, and its notice says so.
 *
 * Plus the L2 round-3 edges: a `child.field` entry beside a hidden sibling FK
 * (S1), audit FKs left out of the count (S2), every insert before `'*'` (S3).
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

  it("places the entry just before a declared '*', and that notice says it now precedes the remaining lists", () => {
    // [L2 S3] Two remaining lists ('contact', 'lead') that '*' keeps: the titled
    // entry draws ahead of both, wherever it drew among them before.
    const { out, notices } = run({
      objects: [
        parent({ relatedLists: ['*'] }),
        { name: 'contact', fields: { account: { type: 'lookup', reference: 'account' } } },
        { name: 'invoice', fields: { account: { type: 'lookup', reference: 'account', relatedListTitle: 'Invoices' } } },
        { name: 'lead', fields: { account: { type: 'lookup', reference: 'account' } } },
      ],
    });
    expect(out.objects[0]!.relatedLists).toEqual([{ list: 'invoice', label: 'Invoices' }, '*']);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.to).toContain("label of the relatedLists entry 'invoice' of 'account' (inserted just before '*'");
    expect(notices[0]!.to).toContain('now precedes the remaining lists');
  });

  it("says the second title written before '*' precedes the remaining lists too, and the first stays first", () => {
    // [L2 S3] No declared relatedLists, two titled lists from two children:
    // the first writes [{…}, '*'], the second is placed before that '*'.
    const { out, notices } = run({
      objects: [
        parent(),
        { name: 'contact', fields: { account: { type: 'lookup', reference: 'account' } } },
        { name: 'invoice', fields: { account: { type: 'lookup', reference: 'account', relatedListTitle: 'Invoices' } } },
        { name: 'quote', fields: { account: { type: 'lookup', reference: 'account', relatedListTitle: 'Quotes' } } },
        { name: 'lead', fields: { account: { type: 'lookup', reference: 'account' } } },
      ],
    });
    expect(out.objects[0]!.relatedLists).toEqual([
      { list: 'invoice', label: 'Invoices' },
      { list: 'quote', label: 'Quotes' },
      '*',
    ]);
    expect(notices).toHaveLength(2);
    expect(notices[0]!.to).toContain("so this list's tab now stands first and precedes the remaining lists");
    expect(notices[0]!.to).not.toContain('every other list');
    expect(notices[1]!.to).toContain("label of the relatedLists entry 'quote' of 'account' (inserted just before '*'");
    expect(notices[1]!.to).toContain('now precedes the remaining lists');
  });

  it("claims no move where the entry already named the list (nothing is inserted before '*')", () => {
    const { notices } = run({
      objects: [
        parent({ relatedLists: ['contact', 'invoice', '*'] }),
        { name: 'contact', fields: { account: { type: 'lookup', reference: 'account' } } },
        { name: 'invoice', fields: { account: { type: 'lookup', reference: 'account', relatedListTitle: 'Invoices' } } },
      ],
    });
    expect(notices.map((n) => n.to)).toEqual(["label of the relatedLists entry 'invoice' of 'account'"]);
  });
});

/**
 * [L2 S1] A child with a titled FK `a` and a sibling FK to the same parent
 * declaring `relatedList: false`: the bare child draws one list, but the
 * parent may already name it by `child.a` (lint's hint steers authors there).
 * That entry takes the title.
 */
const hiddenSibling = {
  name: 'invoice',
  fields: {
    a: { type: 'lookup', reference: 'account', relatedListTitle: 'A Invoices' },
    b: { type: 'lookup', reference: 'account', relatedList: false },
  },
};

describe('field-title-keys-to-parent — L2 S1: a parent naming the list by child.field beside a hidden sibling', () => {
  it.each([
    ['with', ['invoice.a', '*'], [{ list: 'invoice.a', label: 'A Invoices' }, '*']],
    ['without', ['invoice.a'], [{ list: 'invoice.a', label: 'A Invoices' }]],
  ])("titles the declared 'invoice.a' entry %s '*'", (_, relatedLists, expected) => {
    const { out, notices, todos } = run({
      objects: [parent({ relatedLists }), hiddenSibling],
      translations: [{ 'zh-CN': { objects: { invoice: { fields: { a: { relatedListTitle: 'A 发票' } } } } } }],
    });
    expect(out.objects[0]!.relatedLists).toEqual(expected);
    expect(todos).toEqual([]);
    expect(notices[0]!.to).toBe("label of the relatedLists entry 'invoice.a' of 'account'");
    expect(out.translations![0]['zh-CN'].objects).toEqual({
      account: { _relatedLists: { 'invoice.a': { label: 'A 发票' } } },
    });
  });

  it("titles the declared 'invoice.a' entry at rest too, rather than deleting the title", () => {
    const { out } = run({ objects: [parent({ relatedLists: ['invoice.a'] }), hiddenSibling] }, { atRest: true });
    expect(out.objects[0]!.relatedLists).toEqual([{ list: 'invoice.a', label: 'A Invoices' }]);
  });
});

describe('field-title-keys-to-parent — L2 S2: an audit FK draws no list and is never split out', () => {
  it("leaves owner_id out: the bare entry draws one list and takes the title, with no 'invoice.owner_id' entry", () => {
    const { out, notices } = run({
      objects: [
        parent({ relatedLists: ['invoice'] }),
        {
          name: 'invoice',
          fields: {
            manager: { type: 'lookup', reference: 'account', relatedListTitle: 'Managed Invoices' },
            owner_id: { type: 'lookup', reference: 'account' },
          },
        },
      ],
    });
    expect(out.objects[0]!.relatedLists).toEqual([{ list: 'invoice', label: 'Managed Invoices' }]);
    expect(notices.map((n) => n.to)).toEqual(["label of the relatedLists entry 'invoice' of 'account'"]);
  });
});

/** A child whose audit FK `audit` carries a title, beside a live `manager` FK (titled when `managed` is given). */
const auditTitled = (audit: string, managed?: string, auditFirst = true) => {
  const auditFk = { [audit]: { type: 'lookup', reference: 'account', relatedListTitle: 'Owned Invoices' } };
  const manager = { manager: { type: 'lookup', reference: 'account', ...(managed ? { relatedListTitle: managed } : {}) } };
  return { name: 'invoice', fields: auditFirst ? { ...auditFk, ...manager } : { ...manager, ...auditFk } };
};

describe('field-title-keys-to-parent — L2 S4: a title on an audit FK has no list to carry it', () => {
  it.each(['created_by', 'updated_by', 'owner_id'])(
    "deletes %s's title with a notice on a parent with no relatedLists, writing no entry",
    (audit) => {
      const { out, notices, todos } = run({ objects: [parent(), auditTitled(audit)] });
      expect(out.objects[0]!.relatedLists).toBeUndefined();
      expect(out.objects[1]!.fields[audit]).toEqual({ type: 'lookup', reference: 'account' });
      expect(notices).toHaveLength(1);
      expect(notices[0]!.path).toBe(`objects[1].fields.${audit}.relatedListTitle`);
      expect(notices[0]!.to).toContain(`'${audit}' is an audit relationship`);
      expect(todos).toEqual([]);
    },
  );

  it('leaves a bare child entry untitled, so the sibling FK list keeps its plural label', () => {
    const { out, notices } = run({ objects: [parent({ relatedLists: ['invoice', '*'] }), auditTitled('owner_id')] });
    expect(out.objects[0]!.relatedLists).toEqual(['invoice', '*']);
    expect(notices.map((n) => n.path)).toEqual(['objects[1].fields.owner_id.relatedListTitle']);
  });

  it('keeps the sibling title where the audit FK comes first in field order', () => {
    const { out, notices } = run({
      objects: [parent({ relatedLists: ['invoice'] }), auditTitled('owner_id', 'Managed Invoices')],
    });
    expect(out.objects[0]!.relatedLists).toEqual([{ list: 'invoice', label: 'Managed Invoices' }]);
    expect(notices.map((n) => n.to)).toEqual([
      expect.stringContaining("'owner_id' is an audit relationship"),
      "label of the relatedLists entry 'invoice' of 'account'",
    ]);
  });

  it('deletes the audit title bundle string rather than moving it', () => {
    const { out } = run({
      objects: [parent(), auditTitled('owner_id')],
      translations: [{ objects: { invoice: { fields: { owner_id: { relatedListTitle: 'Propriétaire' } } } } }],
    });
    expect(out.translations![0]).toEqual({ objects: {} });
  });
});

describe('field-title-keys-to-parent — an audit FK whose parent is not an object of the stack', () => {
  // `account` is left out of objects[], so the parent-not-found path answers.
  const outside = (audit: string) => ({ objects: [auditTitled(audit)] });

  it.each(['created_by', 'updated_by', 'owner_id'])(
    "in sources, %s's TODO says to delete the title and prescribes no relatedLists entry",
    (audit) => {
      const { out, notices, todos } = run(outside(audit));
      expect(out.objects[0]!.fields[audit].relatedListTitle).toBe('Owned Invoices');
      expect(notices).toEqual([]);
      expect(todos).toHaveLength(1);
      expect(todos[0]!.path).toBe(`objects[0].fields.${audit}.relatedListTitle`);
      expect(todos[0]!.reason).toContain(`'${audit}' is an audit relationship`);
      expect(todos[0]!.reason).not.toContain('{ list:');
    },
  );

  it.each(['created_by', 'updated_by', 'owner_id'])(
    "at rest, %s's title is deleted with a notice that prescribes no relatedLists entry",
    (audit) => {
      const { out, notices, todos } = run(outside(audit), { atRest: true });
      expect(out.objects[0]!.fields[audit]).toEqual({ type: 'lookup', reference: 'account' });
      expect(todos).toEqual([]);
      expect(notices).toHaveLength(1);
      expect(notices[0]!.path).toBe(`objects[0].fields.${audit}.relatedListTitle`);
      expect(notices[0]!.to).toContain(`'${audit}' is an audit relationship`);
      expect(notices[0]!.to).not.toContain('{ list:');
    },
  );

  it('keeps the relatedLists advice for an ordinary FK on the same path, in sources and at rest', () => {
    const stack = { objects: [auditTitled('owner_id', 'Managed Invoices')] };
    const sources = run(stack);
    expect(sources.todos.find((t) => t.path === 'objects[0].fields.manager.relatedListTitle')!.reason)
      .toContain("{ list: 'invoice.manager', label } on the relatedLists of 'account'");
    const atRest = run(stack, { atRest: true });
    expect(atRest.notices.find((n) => n.path === 'objects[0].fields.manager.relatedListTitle')!.to)
      .toContain("{ list: 'invoice.manager', label } on the relatedLists of 'account'");
  });

  // [#48176] The notice sits on one child; a parent with two lookups from it needs the field named too.
  it.each([false, true])('names the lookup, not the child alone, for an inlineTitle (at rest: %s)', (atRest) => {
    const invoice = { name: 'invoice', label: 'Invoice', fields: { manager: { type: 'lookup', reference: 'account', inlineTitle: 'Lines' } } };
    const { notices, todos } = run({ objects: [invoice] }, atRest ? { atRest: true } : undefined);
    const text = atRest ? notices[0]!.to : todos[0]!.reason;
    expect(text).toContain("whose relatedList names 'invoice.manager'");
  });

  // [#42885] The bundle string's TODO agrees with the field's: delete, no `_relatedLists` address.
  const translated = (audit: string) => ({
    ...outside(audit),
    translations: [{ objects: { invoice: { fields: { [audit]: { relatedListTitle: 'Propriétaire' } } } } }],
  });

  it.each(['created_by', 'updated_by', 'owner_id'])(
    "in sources, the TODO on %s's translated title says to delete it and names no _relatedLists address",
    (audit) => {
      const { out, todos } = run(translated(audit));
      expect(out.translations![0]).toEqual(translated(audit).translations[0]);
      const bundle = todos.find((t) => t.path === `translations[0].objects.invoice.fields.${audit}.relatedListTitle`);
      expect(bundle).toBeDefined();
      expect(bundle!.reason).toContain(`'${audit}' is an audit relationship`);
      expect(bundle!.reason).toContain('delete it');
      expect(bundle!.reason).not.toContain('_relatedLists');
    },
  );

  it('keeps the move-to-_relatedLists TODO for an ordinary FK and for an audit FK inlineTitle', () => {
    const { todos } = run({
      objects: [auditTitled('owner_id', 'Managed Invoices')],
      translations: [{
        objects: { invoice: { fields: { manager: { relatedListTitle: 'Gérées' }, owner_id: { inlineTitle: 'Propriétaire' } } } },
      }],
    });
    const at = (p: string) => todos.find((t) => t.path === `translations[0].objects.invoice.fields.${p}`)!.reason;
    expect(at('manager.relatedListTitle')).toContain('move it to objects.<parent>._relatedLists.<list>.label');
    expect(at('manager.relatedListTitle')).not.toContain('audit relationship');
    expect(at('owner_id.inlineTitle')).toContain('move it to objects.<parent>._sections.<group>.label');
  });
});

/** The entry on the root of an app of two packages, `sales` with the parent and `billing` with the child: frozen, so copy-on-write or it throws. */
const freeze = <T>(value: T): T => {
  if (value !== null && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freeze); }
  return value;
};
function runApp(sales: Record<string, unknown>, billing: Record<string, unknown>) {
  const notices: ConversionApplication[] = [];
  const stack = freeze(structuredClone({ packages: [
    { manifest: { id: 'billing', dependencies: { sales: '^1.0.0' }, ...billing } }, { manifest: { id: 'sales', ...sales } },
  ] }));
  const convert = (input: Record<string, unknown>, emit: (n: ConversionApplication) => void) =>
    conversion().apply(input, emit, { atRest: true, reportTodo: () => { throw new Error('a TODO at rest'); } }) as typeof stack;
  const out = convert(stack, (n) => notices.push(n));
  expect(convert(out, () => { throw new Error('converted again'); })).toBe(out);
  const [child, parent] = out.packages.map((p) => p.manifest as Record<string, any>);
  return { stack, out, child: child!, parent: parent!, notices, salesKept: out.packages[1] === stack.packages[1] };
}

describe('field-title-keys-to-parent — an app of several packages at rest, the parent in a sister package', () => {
  const line = (fk: Record<string, unknown>) => ({
    name: 'invoice', label: 'Invoice', pluralLabel: 'Invoices',
    fields: { name: { type: 'text' }, account: { type: 'lookup', reference: 'account', ...fk } },
  });
  const group = { key: 'lines', label: 'Lines', relatedList: 'invoice' };
  const placing = (place: unknown[]) => ({ objectExtensions: [{ extend: 'account', place }] });

  it("relatedListTitle labels the child package's list placement, beside the columns the entry before it wrote", () => {
    const { salesKept, child: billing, notices } = runApp(
      { objects: [parent({ relatedLists: ['contact', '*'] })] },
      { objects: [line({ relatedListTitle: 'Bills' })], ...placing([{ list: 'invoice', columns: ['name'] }]) },
    );
    expect(salesKept).toBe(true);
    expect(billing).toMatchObject({ objects: [line({})], ...placing([{ list: 'invoice', columns: ['name'], label: 'Bills' }]) });
    expect(billing.objects[0].fields.account).not.toHaveProperty('relatedListTitle');
    expect(notices.map((n) => n.path)).toEqual(['packages[0].manifest.objectExtensions[0].place']);
  });

  it("a label the parent's own entry or group declares stands, and the notice says so", () => {
    const own = parent({ relatedLists: [{ list: 'invoice', label: 'Own' }, '*'], fieldGroups: [group] });
    const { salesKept, child: billing, notices } = runApp({ objects: [own] }, { objects: [line({ relatedListTitle: 'Bills', inlineTitle: 'Rows' })] });
    expect(salesKept).toBe(true);
    expect(billing).not.toHaveProperty('objectExtensions');
    expect(billing.objects).toEqual([line({})]);
    expect(notices.find((n) => n.path.endsWith('relatedListTitle'))!.to).toContain('declares its own label, which stands');
    expect(notices.find((n) => n.path.endsWith('inlineTitle'))!.to).toContain("write it as that group's label there");
  });

  it('a table a group places with no tab has no list to title: deleted, and the notice says what gives it one', () => {
    const { salesKept, notices } = runApp({ objects: [parent({ relatedLists: ['contact'], fieldGroups: [group] })] }, { objects: [line({ relatedListTitle: 'Bills' })] });
    expect(salesKept).toBe(true);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.to).toContain('which gives it a tab too');
  });

  it('inlineTitle heads a group a package places, not one that holds fields too, and its string follows', () => {
    const sales = { objects: [parent({ fieldGroups: [{ key: 'basics', label: 'Basics' }] })] };
    const words = [{ de: { objects: { invoice: { fields: { account: { inlineTitle: 'Zeilen' } } } } } }];
    const moved = runApp(sales, { objects: [line({ inlineTitle: 'Rows' })], ...placing([{ group }]), translations: words });
    expect(moved.salesKept).toBe(true);
    expect(moved.child.objectExtensions).toEqual([{ extend: 'account', place: [{ group: { ...group, label: 'Rows' } }] }]);
    expect(moved.child.translations).toEqual([{ de: { objects: { account: { _sections: { lines: { label: 'Zeilen' } } } } } }]);

    const mixed = runApp(sales, { objects: [line({ inlineTitle: 'Rows' })], ...placing([{ group: { ...group, fields: ['name'] } }]) });
    expect(mixed.child.objectExtensions[0].place[0].group.label).toBe('Lines');
    expect(mixed.notices[0]!.to).toContain('holds other fields');
  });

  it("leaves a parent outside the app, and one in the same package, to each body's own pass", () => {
    const titled = line({ relatedListTitle: 'Bills', inlineTitle: 'Rows' });
    for (const objects of [[titled], [parent(), titled]]) {
      const { stack, out, notices } = runApp({ objects: [{ name: 'other' }] }, { objects });
      expect(out).toBe(stack);
      expect(notices).toEqual([]);
    }
  });
});

/**
 * [#42852 row 7] A parent out of the pass's reach: the notice (or the TODO)
 * prescribes the entry to write, so it must name the one list the title is
 * of, by the name `field-related-list-columns-to-parent` gives it.
 */
describe('field-title-keys-to-parent — the list a prescribed entry names, where the parent is not in the stack (#42852)', () => {
  const prescribed = (text: string) => /\{ list: '([^']+)', (?:label|columns) \}/.exec(text)?.[1];
  const columns = () => ALL_CONVERSIONS.find((c) => c.id === 'field-related-list-columns-to-parent')!;
  const person = (fks: string[]) => ({
    name: 'person',
    label: 'Person',
    fields: {
      name: { type: 'text' },
      age: { type: 'number' },
      ...Object.fromEntries(fks.map((fk) => [fk, {
        type: 'lookup', reference: 'company', relatedListTitle: `People by ${fk}`, relatedListColumns: ['name', 'age'],
      }])),
    },
  });
  const columnNames = (stack: Record<string, unknown>) => {
    const notices: ConversionApplication[] = [];
    columns().apply(structuredClone(stack), (n) => notices.push(n), { atRest: true });
    return notices.map((n) => prescribed(n.to));
  };

  it('two relationships to one parent: each title names its own list, as the columns notice does', () => {
    const stack = { objects: [person(['company', 'backup_company'])] };
    const names = run(stack, { atRest: true }).notices.map((n) => prescribed(n.to));
    expect(names).toEqual(['person.company', 'person.backup_company']);
    expect(columnNames(stack)).toEqual(names);
    expect(run(stack).todos.map((t) => prescribed(t.reason))).toEqual(names);
  });

  it('a relationship an extension adds is named by its field, as the columns notice names it', () => {
    const stack = { objectExtensions: [{ extend: 'person', fields: person(['backup_company']).fields }] };
    const names = run(stack, { atRest: true }).notices.map((n) => prescribed(n.to));
    expect(names).toEqual(['person.backup_company']);
    expect(columnNames(stack)).toEqual(names);
  });

  it('control: an only relationship keeps the bare child', () => {
    const stack = { objects: [person(['company'])] };
    expect(run(stack, { atRest: true }).notices.map((n) => prescribed(n.to))).toEqual(['person']);
    expect(columnNames(stack)).toEqual(['person']);
    expect(run(stack).todos.map((t) => prescribed(t.reason))).toEqual(['person']);
  });
});
