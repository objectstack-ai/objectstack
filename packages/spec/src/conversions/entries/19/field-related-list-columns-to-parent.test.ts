// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `field-related-list-columns-to-parent` (protocol 19.1, #41415) — the paths
 * the fixture pair (conversions.test.ts, run at rest) does not reach: the
 * cross-package list placement in sources, a lookup another package's child
 * gains through this stack's extension, a parent that declares `'*'`, the
 * order the written entries keep, a malformed `relatedLists`, at-rest
 * deletion, an app of several packages at rest, and idempotence.
 */

import { describe, expect, it } from 'vitest';

import { ALL_CONVERSIONS } from '../../registry.js';
import type { ConversionApplication, ConversionTodoDetail } from '../../types.js';
import { ObjectExtensionSchema } from '../../../data/object.zod.js';

const conversion = () => ALL_CONVERSIONS.find((c) => c.id === 'field-related-list-columns-to-parent')!;

type Stack = { objects?: Array<Record<string, any>>; objectExtensions?: Array<Record<string, any>> };

function run(stack: Record<string, unknown>, context?: { atRest?: boolean }) {
  const notices: ConversionApplication[] = [];
  const todos: ConversionTodoDetail[] = [];
  const out = conversion().apply(structuredClone(stack), (n) => notices.push(n), {
    ...context,
    reportTodo: (t) => todos.push(t),
  });
  return { out: out as Stack, notices, todos };
}

const account = (extra: Record<string, unknown> = {}) => ({ name: 'acct', label: 'Account', fields: { name: { type: 'text' } }, ...extra });
const childOf = (name: string, fk: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  name,
  label: name,
  fields: { name: { type: 'text' }, status: { type: 'text' }, acct: { type: 'lookup', reference: 'acct', ...fk } },
  ...extra,
});

describe('field-related-list-columns-to-parent — a parent in the stack', () => {
  it("writes the lists drawn before it as bare entries, in registration order, then the entry, then '*': none of the lists the stack carries moves", () => {
    const stack = {
      objects: [
        account(),
        childOf('a_note', {}),
        childOf('b_task', { relatedListColumns: ['status', 'name'] }),
        childOf('c_case', {}),
        childOf('d_deal', { relatedListColumns: ['name', 'status'] }),
        childOf('e_doc', {}),
      ],
    };
    const { out, notices } = run(stack);
    expect(out.objects![0]!.relatedLists).toEqual([
      'a_note',
      { list: 'b_task', columns: ['status', 'name'] },
      'c_case',
      { list: 'd_deal', columns: ['name', 'status'] },
      '*',
    ]);
    expect(notices).toHaveLength(2);
    expect(notices[0]!.to).toContain("with 'a_note', 'c_case' named around it so none of the lists this stack carries moves");
    for (const child of out.objects!.slice(1)) expect(child.fields.acct).not.toHaveProperty('relatedListColumns');
  });

  it("inserts before a declared '*' only the lists '*' would draw ahead of it", () => {
    const stack = {
      objects: [
        account({ relatedLists: ['c_case', '*', 'sys_activity'] }),
        childOf('a_note', {}),
        childOf('b_task', { relatedListColumns: ['status', 'name'] }),
        childOf('c_case', {}),
      ],
    };
    const { out } = run(stack);
    expect(out.objects![0]!.relatedLists).toEqual(['c_case', 'a_note', { list: 'b_task', columns: ['status', 'name'] }, '*', 'sys_activity']);
  });

  // #43059 — the record page draws the lists a field group of the parent
  // places first, then the rest, each half in registration order
  // (`orderedRelations`); the written entries keep that order, so no tab moves.
  it("lists a field group places come first, as the page drew them: the showcase account's order", () => {
    const stack = {
      objects: [
        account({
          fieldGroups: [
            { key: 'invoices', label: 'Invoices', relatedList: 'd_invoice.acct' },
            { key: 'projects', label: 'Projects', relatedList: 'e_project.acct' },
          ],
        }),
        childOf('a_contact', {}),
        childOf('b_zoo', {}),
        childOf('d_invoice', { relatedListColumns: ['name', 'status'] }),
        childOf('e_project', { relatedListColumns: ['status', 'name'] }),
      ],
    };
    const { out } = run(stack);
    expect(out.objects![0]!.relatedLists).toEqual([
      { list: 'd_invoice', columns: ['name', 'status'] },
      { list: 'e_project', columns: ['status', 'name'] },
      '*',
    ]);
  });

  it('an unplaced list with columns is named after every placed list, which the page drew ahead of it', () => {
    const stack = {
      objects: [
        account({ fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'c_line' }] }),
        childOf('a_note', {}),
        childOf('b_task', { relatedListColumns: ['status', 'name'] }),
        childOf('c_line', { type: 'master_detail' }),
      ],
    };
    const { out } = run(stack);
    expect(out.objects![0]!.relatedLists).toEqual(['c_line', 'a_note', { list: 'b_task', columns: ['status', 'name'] }, '*']);
  });

  it("…and under a declared '*' the placed lists '*' holds come first there too", () => {
    const stack = {
      objects: [
        account({ relatedLists: ['sys_activity', '*'], fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'c_line' }] }),
        childOf('a_note', {}),
        childOf('b_task', { relatedListColumns: ['status', 'name'] }),
        childOf('c_line', { type: 'master_detail' }),
      ],
    };
    const { out } = run(stack);
    expect(out.objects![0]!.relatedLists).toEqual(['sys_activity', 'c_line', 'a_note', { list: 'b_task', columns: ['status', 'name'] }, '*']);
  });

  it('names a child with two relationships to the parent as child.field', () => {
    const child = {
      name: 'deal',
      fields: {
        name: { type: 'text' },
        acct: { type: 'lookup', reference: 'acct' },
        partner: { type: 'lookup', reference: 'acct', relatedListColumns: ['name'] },
      },
    };
    const { out } = run({ objects: [account(), child] });
    expect(out.objects![0]!.relatedLists).toEqual(['deal.acct', { list: 'deal.partner', columns: ['name'] }, '*']);
  });

  it('an object entry with its own columns keeps them, for every list it names', () => {
    const child = {
      name: 'deal',
      fields: {
        name: { type: 'text' },
        acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['name'] },
        partner: { type: 'lookup', reference: 'acct', relatedListColumns: ['status'] },
      },
    };
    const own = run({ objects: [account({ relatedLists: [{ list: 'deal', columns: ['id'] }] }), child] });
    expect(own.out.objects![0]!.relatedLists).toEqual([{ list: 'deal', columns: ['id'] }]);
    expect(own.notices.every((n) => n.to.includes('declares its own columns, which stand'))).toBe(true);
  });

  it('a bare entry naming two lists of a child is split into child.field entries in field order, at its position, each with its own columns', () => {
    const both = {
      name: 'deal',
      fields: {
        name: { type: 'text' },
        acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['name'] },
        partner: { type: 'lookup', reference: 'acct', relatedListColumns: ['status'] },
      },
    };
    const kept = run({ objects: [account({ relatedLists: ['memo', { list: 'deal', label: 'Deals' }, 'sys_activity'] }), both, childOf('memo', {})] });
    expect(kept.out.objects![0]!.relatedLists).toEqual([
      'memo',
      { list: 'deal.acct', label: 'Deals', columns: ['name'] },
      { list: 'deal.partner', label: 'Deals', columns: ['status'] },
      'sys_activity',
    ]);
    expect(kept.notices).toHaveLength(2);
    expect(kept.notices[0]!.to).toContain("it is split into one entry per relationship, in field order");

    // Only one relationship carries columns: the sibling list keeps its derived columns under its own entry.
    const one = { ...both, fields: { ...both.fields, acct: { type: 'lookup', reference: 'acct' } } };
    const sibling = run({ objects: [account({ relatedLists: ['deal', '*'] }), one] });
    expect(sibling.out.objects![0]!.relatedLists).toEqual(['deal.acct', { list: 'deal.partner', columns: ['status'] }, '*']);
  });

  it('the first entry naming a list takes its columns, as the reader takes it, whichever form it has', () => {
    const { out } = run({ objects: [account({ relatedLists: ['memo', 'memo.acct', '*'] }), childOf('memo', { relatedListColumns: ['status'] })] });
    expect(out.objects![0]!.relatedLists).toEqual([{ list: 'memo', columns: ['status'] }, 'memo.acct', '*']);
  });

  it("the notice says which other packages' list placements can still move", () => {
    const declared = run({ objects: [account({ relatedLists: ['*'] }), childOf('memo', { relatedListColumns: ['status'] })] });
    expect(declared.notices[0]!.to).toContain("with no anchor stands right before '*', so it now stands after the lists named here");
    const undeclared = run({ objects: [account(), childOf('memo', { relatedListColumns: ['status'] })] });
    expect(undeclared.notices[0]!.to).toContain("'acct' now declares relatedLists, so the list placements other packages write on it start to apply");
  });

  it("a placed table with no tab takes the group's tableColumns; a group's own tableColumns stand", () => {
    const parent = account({ relatedLists: ['sys_activity'], fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'line' }] });
    const { out, notices } = run({ objects: [parent, childOf('line', { type: 'master_detail', relatedListColumns: ['status'] })] });
    expect(out.objects![0]!.fieldGroups).toEqual([{ key: 'lines', label: 'Lines', relatedList: 'line', tableColumns: ['status'] }]);
    expect(out.objects![0]!.relatedLists).toEqual(['sys_activity']);
    expect(notices[0]!.to).toContain('has no tab');

    const own = account({ relatedLists: ['sys_activity'], fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'line', tableColumns: ['name'] }] });
    const kept = run({ objects: [own, childOf('line', { type: 'master_detail', relatedListColumns: ['status'] })] });
    expect(kept.out.objects![0]!.fieldGroups[0].tableColumns).toEqual(['name']);
  });

  it("a placed table that keeps its tab takes the relatedLists entry, which serves the tab and the table", () => {
    const parent = account({ fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'line' }] });
    const { out } = run({ objects: [parent, childOf('line', { type: 'master_detail', relatedListColumns: ['status'] })] });
    expect(out.objects![0]!.relatedLists).toEqual([{ list: 'line', columns: ['status'] }, '*']);
    expect(out.objects![0]!.fieldGroups[0]).not.toHaveProperty('tableColumns');
  });

  it("a declared list without '*' and no group: the list is not drawn, so the columns are deleted", () => {
    const { out, notices } = run({ objects: [account({ relatedLists: ['sys_activity'] }), childOf('memo', { relatedListColumns: ['status'] })] });
    expect(out.objects![0]!.relatedLists).toEqual(['sys_activity']);
    expect(out.objects![1]!.fields.acct).toEqual({ type: 'lookup', reference: 'acct' });
    expect(notices[0]!.to).toContain('the list is not drawn and the columns showed nowhere');
  });

  it("columns that equal what the list derives are deleted; equal names that the list would lead with a name column are moved", () => {
    const derived = run({ objects: [account(), childOf('memo', { relatedListColumns: ['name', 'status'] }, { highlightFields: ['name', 'status'] })] });
    expect(derived.out.objects![0]).not.toHaveProperty('relatedLists');
    expect(derived.notices[0]!.to).toContain("equal to the highlightFields of 'memo'");

    const unled = run({ objects: [account(), childOf('memo', { relatedListColumns: ['status'] }, { highlightFields: ['status'] })] });
    expect(unled.out.objects![0]!.relatedLists).toEqual([{ list: 'memo', columns: ['status'] }, '*']);
  });

  it('a malformed relatedLists is a TODO in sources and a deletion at rest', () => {
    const stack = { objects: [account({ relatedLists: 'memo' }), childOf('memo', { relatedListColumns: ['status'] })] };
    const source = run(stack);
    expect(source.todos).toHaveLength(1);
    expect(source.out.objects![1]!.fields.acct.relatedListColumns).toEqual(['status']);
    const rest = run(stack, { atRest: true });
    expect(rest.out.objects![1]!.fields.acct).not.toHaveProperty('relatedListColumns');
  });

  it('a lookup this stack adds to another package\'s child: its list leads (that child registers first) and is named child.field', () => {
    const stack = {
      objects: [account(), childOf('memo', { relatedListColumns: ['status'] })],
      objectExtensions: [{ extend: 'expense', fields: { acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['amount'] } } }],
    };
    const { out } = run(stack);
    expect(out.objects![0]!.relatedLists).toEqual([
      { list: 'expense.acct', columns: ['amount'] },
      { list: 'memo', columns: ['status'] },
      '*',
    ]);
    expect(out.objectExtensions![0]!.fields.acct).toEqual({ type: 'lookup', reference: 'acct' });
  });

  it("…and under a declared list without '*', that list shows after the named tabs, before a trailing stream run: its entry goes there", () => {
    const stack = {
      objects: [account({ relatedLists: ['memo', 'sys_approval_request', 'sys_activity'] }), childOf('memo', {})],
      objectExtensions: [{ extend: 'expense', fields: { acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['amount'] } } }],
    };
    const { out, notices } = run(stack);
    expect(out.objects![0]!.relatedLists).toEqual(['memo', { list: 'expense.acct', columns: ['amount'] }, 'sys_approval_request', 'sys_activity']);
    expect(notices[0]!.to).toContain("before the trailing 'sys_approval_request', 'sys_activity'");

    const none = run({ ...stack, objects: [account({ relatedLists: ['memo'] }), childOf('memo', {})] });
    expect(none.out.objects![0]!.relatedLists).toEqual(['memo', { list: 'expense.acct', columns: ['amount'] }]);
  });

  it('…keeping its order among the other unnamed lists other packages bring: those drawn ahead of it are named bare', () => {
    const stack = {
      objects: [account({ relatedLists: ['sys_activity'] })],
      objectExtensions: [
        { extend: 'expense', fields: { acct: { type: 'lookup', reference: 'acct' } } },
        { extend: 'trip', fields: { acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['when'] } } },
        { extend: 'visit', fields: { acct: { type: 'lookup', reference: 'acct' } } },
      ],
    };
    const { out, notices } = run(stack);
    expect(out.objects![0]!.relatedLists).toEqual(['expense.acct', { list: 'trip.acct', columns: ['when'] }, 'sys_activity']);
    expect(notices[0]!.to).toContain("with 'expense.acct' named around it");
  });
});

describe("field-related-list-columns-to-parent — a stack's own extension of its own object (L2 N9)", () => {
  it('takes the lookup it adds after the object\'s own fields, as defineStack merges them, and names both lists child.field', () => {
    const stack = {
      objects: [
        account(),
        { name: 'deal', fields: { name: { type: 'text' }, acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['name'] } } },
      ],
      objectExtensions: [{ extend: 'deal', fields: { partner: { type: 'lookup', reference: 'acct', relatedListColumns: ['status'] } } }],
    };
    const { out } = run(stack);
    expect(out.objects![0]!.relatedLists).toEqual([
      { list: 'deal.acct', columns: ['name'] },
      { list: 'deal.partner', columns: ['status'] },
      '*',
    ]);
    expect(out.objects![1]!.fields.acct).toEqual({ type: 'lookup', reference: 'acct' });
    expect(out.objectExtensions![0]!.fields.partner).toEqual({ type: 'lookup', reference: 'acct' });
  });

  it('a bare entry naming the merged object splits in merged field order', () => {
    const stack = {
      objects: [
        account({ relatedLists: ['deal', '*'] }),
        { name: 'deal', fields: { name: { type: 'text' }, acct: { type: 'lookup', reference: 'acct' } } },
      ],
      objectExtensions: [{ extend: 'deal', fields: { partner: { type: 'lookup', reference: 'acct', relatedListColumns: ['status'] } } }],
    };
    const { out } = run(stack);
    expect(out.objects![0]!.relatedLists).toEqual(['deal.acct', { list: 'deal.partner', columns: ['status'] }, '*']);
  });

  it('a lookup it adds to an object whose data API is off derives no list: deleted', () => {
    const stack = {
      objects: [account(), { name: 'deal', enable: { apiEnabled: false }, fields: { name: { type: 'text' } } }],
      objectExtensions: [{ extend: 'deal', fields: { acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['name'] } } }],
    };
    const { out, notices } = run(stack);
    expect(out.objectExtensions![0]!.fields.acct).toEqual({ type: 'lookup', reference: 'acct' });
    expect(out.objects![0]!.relatedLists).toBeUndefined();
    expect(notices[0]!.to).toContain('derives no related list');
  });
});

describe('field-related-list-columns-to-parent — a parent another package defines', () => {
  it('adds a list placement on a new extension of the parent, in sources, and the notice says when it applies', () => {
    const { out, notices } = run({ objects: [childOf('memo', { relatedListColumns: ['status'] })] });
    expect(out.objectExtensions).toEqual([{ extend: 'acct', place: [{ list: 'memo', columns: ['status'] }] }]);
    expect(out.objects![0]!.fields.acct).toEqual({ type: 'lookup', reference: 'acct' });
    expect(notices).toHaveLength(1);
    expect(notices[0]!.to).toContain("applied where 'acct' declares relatedLists");
  });

  it("joins the stack's existing extension of the parent: a placement naming the list takes the columns, and a group it places the tableColumns", () => {
    const stack = {
      objects: [childOf('memo', { relatedListColumns: ['status'] })],
      objectExtensions: [{
        extend: 'acct',
        place: [{ list: 'memo', after: 'contact' }, { group: { key: 'memos', label: 'Memos', relatedList: 'memo' } }],
      }],
    };
    const { out } = run(stack);
    expect(out.objectExtensions![0]!.place).toEqual([
      { list: 'memo', after: 'contact', columns: ['status'] },
      { group: { key: 'memos', label: 'Memos', relatedList: 'memo', tableColumns: ['status'] } },
    ]);
  });

  it('a placement with its own columns keeps them', () => {
    const stack = {
      objects: [childOf('memo', { relatedListColumns: ['status'] })],
      objectExtensions: [{ extend: 'acct', place: [{ list: 'memo', columns: ['name'] }] }],
    };
    const { out, notices } = run(stack);
    expect(out.objectExtensions![0]!.place).toEqual([{ list: 'memo', columns: ['name'] }]);
    expect(notices[0]!.to).toContain('declares its own columns, which stand');
  });

  it('a bare placement naming two lists of the child is split, each with its own columns, and the shared one is not told it declares columns', () => {
    const deal = {
      name: 'deal',
      fields: {
        name: { type: 'text' },
        acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['name'] },
        partner: { type: 'lookup', reference: 'acct', relatedListColumns: ['status'] },
      },
    };
    const { out, notices } = run({ objects: [deal], objectExtensions: [{ extend: 'acct', place: [{ list: 'deal', after: 'contact' }] }] });
    expect(out.objectExtensions![0]!.place).toEqual([
      { list: 'deal.acct', after: 'contact', columns: ['name'] },
      { list: 'deal.partner', after: 'contact', columns: ['status'] },
    ]);
    expect(notices).toHaveLength(2);
    expect(notices.map((n) => n.to).join('\n')).not.toContain('declares its own columns');
    expect(notices[0]!.to).toContain('split into one placement per relationship');
  });

  it('searches every extension of the parent for the placement and the placing group, and says an entry only covering the list leaves the columns unapplied', () => {
    const stack = {
      objects: [childOf('memo', { relatedListColumns: ['status'] })],
      objectExtensions: [
        { extend: 'acct', fields: { extra: { type: 'text' } } },
        { extend: 'acct', place: [{ list: 'memo' }, { group: { key: 'memos', label: 'Memos', relatedList: 'memo' } }] },
      ],
    };
    const { out, notices } = run(stack);
    expect(out.objectExtensions![0]).toEqual({ extend: 'acct', fields: { extra: { type: 'text' } } });
    expect(out.objectExtensions![1]!.place).toEqual([
      { list: 'memo', columns: ['status'] },
      { group: { key: 'memos', label: 'Memos', relatedList: 'memo', tableColumns: ['status'] } },
    ]);
    expect(notices[0]!.to).toContain('leaves these columns unapplied');
  });

  it('a lookup this stack adds to a third package\'s child places child.field', () => {
    const stack = { objectExtensions: [{ extend: 'expense', fields: { acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['amount'] } } }] };
    const { out } = run(stack);
    expect(out.objectExtensions).toEqual([
      { extend: 'expense', fields: { acct: { type: 'lookup', reference: 'acct' } } },
      { extend: 'acct', place: [{ list: 'expense.acct', columns: ['amount'] }] },
    ]);
  });

  it("a lookup added to another package's child under a bare placement of that child: the columns go on a child.field placement of their own, not on the shared one", () => {
    const stack = {
      objectExtensions: [
        { extend: 'expense', fields: { acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['amount'] } } },
        { extend: 'acct', place: [{ list: 'expense', after: 'contact', label: 'Expenses' }] },
      ],
    };
    const { out, notices } = run(stack);
    expect(out.objectExtensions![1]!.place).toEqual([
      { list: 'expense.acct', columns: ['amount'] },
      { list: 'expense', after: 'contact', label: 'Expenses' },
    ]);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.to).toContain("written before the placement 'expense'");
    expect(notices[0]!.to).not.toContain('declares its own columns');
  });

  it("a bare placement of another package's child that declares its own columns applies nothing, so the lookup's columns still get a child.field placement (L2 N10)", () => {
    const stack = {
      objectExtensions: [
        { extend: 'expense', fields: { acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['amount'] } } },
        { extend: 'acct', place: [{ list: 'expense', columns: ['name'] }] },
      ],
    };
    const { out, notices } = run(stack);
    expect(out.objectExtensions![1]!.place).toEqual([
      { list: 'expense.acct', columns: ['amount'] },
      { list: 'expense', columns: ['name'] },
    ]);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.to).not.toContain('which stand');
    expect(notices[0]!.to).toContain('which is left as it is');
  });

  it("an own extension that redeclares the object's lookup is the one site of that relationship; the replaced definition's columns are deleted (L2 N11)", () => {
    const stack = {
      objects: [
        account(),
        { name: 'deal', fields: { name: { type: 'text' }, acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['name'] } } },
      ],
      objectExtensions: [{ extend: 'deal', fields: { acct: { type: 'lookup', reference: 'acct', label: 'Account', relatedListColumns: ['status'] } } }],
    };
    const { out, notices } = run(stack);
    // One relationship, counted once: the served (extension's) columns move, named as the extension's list.
    expect(out.objects![0]!.relatedLists).toEqual([{ list: 'deal.acct', columns: ['status'] }, '*']);
    expect(out.objects![1]!.fields.acct).toEqual({ type: 'lookup', reference: 'acct' });
    expect(out.objectExtensions![0]!.fields.acct).toEqual({ type: 'lookup', reference: 'acct', label: 'Account' });
    expect(notices.find((n) => n.path === 'objects[1].fields.acct.relatedListColumns')!.to).toContain('objectExtensions[0] redeclares');

    // Redeclared without columns: the object's own columns were never served, so they are deleted and nothing is written.
    const quiet = run({ ...stack, objectExtensions: [{ extend: 'deal', fields: { acct: { type: 'lookup', reference: 'acct', label: 'Account' } } }] });
    expect(quiet.out.objects![0]!.relatedLists).toBeUndefined();
    expect(quiet.out.objects![1]!.fields.acct).toEqual({ type: 'lookup', reference: 'acct' });
    // A redeclaration with no `reference` cannot reach the count: the field schema refuses it.
    const parsed = ObjectExtensionSchema.safeParse({ extend: 'deal', fields: { acct: { type: 'lookup', label: 'Account' } } });
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues.some((i) => i.path.join('.').startsWith('fields.acct'))).toBe(true);
  });

  it("a lookup the own extension redeclares keeps the place the object declared it: two lists of one child keep their order, ahead of '*' and in a split entry (L2 S6)", () => {
    const deal = (acct: Record<string, unknown>, acct2: Record<string, unknown>) => ({
      name: 'deal',
      fields: { name: { type: 'text' }, acct: { type: 'lookup', reference: 'acct', ...acct }, acct2: { type: 'lookup', reference: 'acct', ...acct2 } },
    });
    const redeclare = (extra: Record<string, unknown> = {}) => ({
      extend: 'deal',
      fields: { acct: { type: 'lookup', reference: 'acct', label: 'Account', ...extra } },
    });

    // The redeclared (earlier) list carries columns: nothing is drawn before it.
    const first = run({ objects: [account(), deal({}, {})], objectExtensions: [redeclare({ relatedListColumns: ['status'] })] });
    expect(first.out.objects![0]!.relatedLists).toEqual([{ list: 'deal.acct', columns: ['status'] }, '*']);

    // The later list carries columns: the redeclared one is drawn before it, and is named ahead of it.
    const second = run({ objects: [account(), deal({}, { relatedListColumns: ['name'] })], objectExtensions: [redeclare()] });
    expect(second.out.objects![0]!.relatedLists).toEqual(['deal.acct', { list: 'deal.acct2', columns: ['name'] }, '*']);

    // A bare entry naming both is split in the merged field order.
    const split = run({
      objects: [account({ relatedLists: ['deal', '*'] }), deal({}, {})],
      objectExtensions: [redeclare({ relatedListColumns: ['status'] })],
    });
    expect(split.out.objects![0]!.relatedLists).toEqual([{ list: 'deal.acct', columns: ['status'] }, 'deal.acct2', '*']);
  });

  it('at rest, deletes the columns with a notice naming what to write (the one-row seam adds no extension)', () => {
    const { out, notices } = run({ objects: [childOf('memo', { relatedListColumns: ['status'] })] }, { atRest: true });
    expect(out.objectExtensions).toBeUndefined();
    expect(out.objects![0]!.fields.acct).toEqual({ type: 'lookup', reference: 'acct' });
    expect(notices[0]!.to).toContain("{ list: 'memo', columns } on the extension of 'acct'");
  });
});

describe('field-related-list-columns-to-parent — two objects[] entries of one name (the stored door, L2 S7)', () => {
  // The stored door hands every object row of a state as one objects[]: two entries can share a name.
  const keyLeft = (out: Stack) => JSON.stringify(out).includes('relatedListColumns');

  it('never throws where one of the entries has no field map, and the columns still move', () => {
    for (const atRest of [false, true]) {
      const later = run({ objects: [account(), childOf('memo', { relatedListColumns: ['status'] }), { name: 'memo', label: 'Memo' }] }, { atRest });
      expect(later.out.objects![0]!.relatedLists).toEqual([{ list: 'memo', columns: ['status'] }, '*']);
      expect(keyLeft(later.out)).toBe(false);

      const earlier = run({ objects: [account(), { name: 'memo', label: 'Memo' }, childOf('memo', { relatedListColumns: ['status'] })] }, { atRest });
      expect(earlier.out.objects![0]!.relatedLists).toEqual([{ list: 'memo', columns: ['status'] }, '*']);
      expect(keyLeft(earlier.out)).toBe(false);
    }
  });

  it('a field only the later entry declares is a site: its definition is read off that entry and no key is left behind', () => {
    const { out, notices } = run({
      objects: [
        account(),
        { name: 'memo', fields: { name: { type: 'text' } } },
        { name: 'memo', fields: { acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['status'] } } },
      ],
    });
    expect(out.objects![0]!.relatedLists).toEqual([{ list: 'memo', columns: ['status'] }, '*']);
    expect(out.objects![2]!.fields.acct).toEqual({ type: 'lookup', reference: 'acct' });
    expect(notices.some((n) => n.from.startsWith('objects[2].fields.acct.relatedListColumns'))).toBe(true);
    expect(keyLeft(out)).toBe(false);
  });

  it('a field both entries declare is the later entry\'s site; the earlier columns are deleted with a notice', () => {
    const { out, notices } = run({
      objects: [account(), childOf('memo', { relatedListColumns: ['name'] }), childOf('memo', { relatedListColumns: ['status'] })],
    });
    expect(out.objects![0]!.relatedLists).toEqual([{ list: 'memo', columns: ['status'] }, '*']);
    expect(notices.find((n) => n.path === 'objects[1].fields.acct.relatedListColumns')!.to).toContain('objects[2]');
    expect(keyLeft(out)).toBe(false);
  });
});

describe('field-related-list-columns-to-parent — idempotent by construction', () => {
  it('a second pass finds no key and emits nothing', () => {
    const stack = {
      objects: [account(), childOf('memo', { relatedListColumns: ['status'] }), childOf('note', { relatedListColumns: ['name'] })],
      objectExtensions: [{ extend: 'expense', fields: { acct: { type: 'lookup', reference: 'acct', relatedListColumns: ['amount'] } } }],
    };
    const first = run(stack);
    const second = run(first.out as Record<string, unknown>);
    expect(second.notices).toEqual([]);
    expect(second.out).toEqual(first.out);
  });
});

describe("field-related-list-columns-to-parent — an app of several packages at rest, the parent in a sister package", () => {
  type Body = Stack & { id: string; dependencies?: Record<string, string> };
  const crm = (acct: Record<string, unknown> = {}, objects: unknown[] = []): Body => ({ id: 'crm', objects: [account(acct), ...objects] as Stack['objects'] });
  const billing = (objects: unknown[], extra: Record<string, unknown> = {}): Body => ({
    id: 'billing', dependencies: { crm: '^1.0.0' }, objects: objects as Stack['objects'], ...extra,
  });
  const invoice = childOf('invoice', { relatedListColumns: ['status', 'name'] });
  /** The entry on the definition root, frozen: copy-on-write or it throws. */
  const convertApp = (...bodies: Body[]) => {
    const freeze = (v: unknown): void => { if (v !== null && typeof v === 'object') { Object.freeze(v); Object.values(v).forEach(freeze); } };
    const stack = { packages: bodies.map((manifest) => ({ manifest: structuredClone(manifest) })) };
    freeze(stack);
    const notices: ConversionApplication[] = [];
    const out = conversion().apply(stack, (n) => notices.push(n), { atRest: true }) as { packages: Array<{ manifest: Body }> };
    const byId = Object.fromEntries(out.packages.map((e) => [e.manifest.id, e.manifest]));
    return { stack, out, byId, notices };
  };
  const placeOf = (body: Body) => body.objectExtensions?.map((e) => [e.extend, e.place]);

  it('a declared relatedLists is not touched: the columns go on the placement the child package has, or a new one', () => {
    const { byId, stack, notices } = convertApp(
      billing([invoice, childOf('payment', { relatedListColumns: ['name', 'status'] })], { objectExtensions: [{ extend: 'acct', place: [{ list: 'invoice', after: 'contact' }] }] }),
      crm({ relatedLists: ['contact', 'sys_activity'] }),
    );
    expect(placeOf(byId.billing!)).toEqual([['acct', [
      { list: 'invoice', after: 'contact', columns: ['status', 'name'] },
      { list: 'payment', columns: ['name', 'status'] },
    ]]]);
    expect(JSON.stringify(byId.billing)).not.toContain('relatedListColumns');
    expect(byId.crm).toBe(stack.packages[1]!.manifest);
    expect(notices.map((n) => n.path)).toEqual(Array(2).fill('packages[0].manifest.objectExtensions[0].place'));
  });

  it('a declared entry of the same list keeps what it says, and the placement carries its name, long form included', () => {
    for (const entry of ['invoice', 'invoice.acct', { list: 'invoice.acct', columns: ['name'] }]) {
      const { byId, stack } = convertApp(crm({ relatedLists: [entry] }), billing([invoice]));
      const list = typeof entry === 'string' ? entry : entry.list;
      expect(placeOf(byId.billing!)).toEqual([['acct', [{ list, columns: ['status', 'name'] }]]]);
      expect(byId.crm).toBe(stack.packages[0]!.manifest);
    }
  });

  it("a parent that declares none gets the names its page draws up to the last list with columns, and '*'", () => {
    // Listed before the package it depends on: 'crm' registers first, so 'a_note' is drawn first.
    const { byId } = convertApp(
      billing([childOf('z_plan', {}), invoice, childOf('payment', {})]),
      crm({ fieldGroups: [{ key: 'visits', label: 'Visits', relatedList: 'visit' }] }, [childOf('a_note', {}), childOf('visit', {})]),
    );
    expect(byId.crm!.objects![0]!.relatedLists).toEqual(['visit', 'a_note', 'z_plan', 'invoice', '*']);
    expect(placeOf(byId.billing!)).toEqual([['acct', [{ list: 'invoice', columns: ['status', 'name'] }]]]);

    // The parent's own pass then fills its own list in, at the place it has.
    const own = convertApp(billing([invoice]), crm({}, [childOf('a_note', { relatedListColumns: ['status'] })]));
    expect(run(own.byId.crm!, { atRest: true }).out.objects![0]!.relatedLists)
      .toEqual([{ list: 'a_note', columns: ['status'] }, 'invoice', '*']);
  });

  it('a lookup a third package adds to a sister\'s child is that package\'s placement, and both lists are named child.field', () => {
    const visits: Body = {
      id: 'visits', dependencies: { billing: '^1.0.0' },
      objectExtensions: [{ extend: 'invoice', fields: { payer: { type: 'lookup', reference: 'acct', relatedListColumns: ['name'] } } }],
    };
    const { byId } = convertApp(crm(), billing([invoice]), visits);
    expect(byId.crm!.objects![0]!.relatedLists).toEqual(['invoice.acct', 'invoice.payer', '*']);
    expect(placeOf(byId.billing!)).toEqual([['acct', [{ list: 'invoice.acct', columns: ['status', 'name'] }]]]);
    expect(placeOf(byId.visits!)).toEqual([['invoice', undefined], ['acct', [{ list: 'invoice.payer', columns: ['name'] }]]]);
  });

  it('a table the parent\'s group places with no tab takes the tableColumns there, and gains no tab', () => {
    const lines = { key: 'lines', label: 'Lines', relatedList: 'invoice' };
    const { byId, notices } = convertApp(crm({ relatedLists: ['contact'], fieldGroups: [lines] }), billing([invoice]));
    expect(byId.crm!.objects![0]).toMatchObject({ relatedLists: ['contact'], fieldGroups: [{ ...lines, tableColumns: ['status', 'name'] }] });
    expect(byId.billing).toEqual(billing([childOf('invoice', {})]));
    // Told once, where it landed, with the site it left: a caller that keeps only the other body names it.
    expect(notices.map((n) => n.path)).toEqual(['packages[0].manifest.objects[0].fieldGroups[0].tableColumns']);
    expect(notices[0]!.from).toBe('packages[1].manifest.objects[0].fields.acct.relatedListColumns: ["status","name"]');

    const own = convertApp(crm({ relatedLists: ['contact'], fieldGroups: [{ ...lines, tableColumns: ['name'] }] }), billing([invoice]));
    expect(own.byId.crm).toBe(own.stack.packages[0]!.manifest);
    expect(own.byId.billing).toEqual(billing([childOf('invoice', {})]));
    expect(own.notices[0]!.to).toContain('declares its own tableColumns');
  });

  it('leaves to each body\'s own pass: a parent no package of the app defines, and a parent in the same body', () => {
    for (const bodies of [
      [{ id: 'other', objects: [{ name: 'other' }] } as Body, billing([invoice])],
      [billing([account(), invoice])],
    ]) {
      const { out, stack, notices } = convertApp(...bodies);
      expect(out).toBe(stack);
      expect(notices).toEqual([]);
    }
    const alone = run(billing([invoice]), { atRest: true });
    expect(alone.out.objectExtensions).toBeUndefined();
    expect(alone.notices[0]!.to).toContain("the parent 'acct' is not in this row");
  });

  it('columns the list derives anyway are deleted with that reason, also on a lookup added to a sister\'s child', () => {
    const child = childOf('invoice', { relatedListColumns: ['name', 'status'] }, { highlightFields: ['name', 'status'] });
    const visits: Body = {
      id: 'visits', objectExtensions: [{ extend: 'invoice', fields: { payer: { type: 'lookup', reference: 'acct', relatedListColumns: ['name', 'status'] } } }],
    };
    const { byId, stack, notices } = convertApp(crm(), billing([child]), visits);
    expect(JSON.stringify(byId)).not.toContain('relatedListColumns');
    expect(byId.crm).toBe(stack.packages[0]!.manifest);
    expect(placeOf(byId.billing!)).toBeUndefined();
    expect(notices.map((n) => n.to)).toEqual(Array(2).fill("(removed: equal to the highlightFields of 'invoice', which the list derives with no key)"));
  });

  it('a second pass changes nothing', () => {
    const { out } = convertApp(crm(), billing([invoice]));
    expect(conversion().apply(out, () => { throw new Error('converted again'); }, { atRest: true })).toBe(out);
  });
});
