// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `field-related-list-placement-removed` (protocol 19, #41413) — the paths the
 * fixture pair (conversions.test.ts) does not reach: a parent outside the
 * stack, in sources and at rest, and a site whose added group draws above the
 * parent's ungrouped fields.
 */

import { describe, expect, it } from 'vitest';

import { ALL_CONVERSIONS } from '../../registry.js';
import type { ConversionApplication, ConversionTodoDetail } from '../../types.js';

const conversion = () => ALL_CONVERSIONS.find((c) => c.id === 'field-related-list-placement-removed')!;

function run(stack: Record<string, unknown>, context?: { atRest?: boolean }) {
  const notices: ConversionApplication[] = [];
  const todos: ConversionTodoDetail[] = [];
  const out = conversion().apply(structuredClone(stack), (n) => notices.push(n), {
    ...context,
    reportTodo: (t) => todos.push(t),
  });
  return { out: out as { objects: Array<Record<string, any>> }, notices, todos };
}

const child = (fk: Record<string, unknown>) => ({
  name: 'payment',
  label: 'Payment',
  fields: { quote: { type: 'lookup', reference: 'quote', ...fk } },
});

describe('field-related-list-placement-removed — paths the fixture does not reach', () => {
  it("leaves 'primary' with a TODO in sources when the parent is not in the stack", () => {
    const { out, notices, todos } = run({ objects: [child({ relatedList: 'primary' })] });
    expect(out.objects[0]!.fields.quote.relatedList).toBe('primary');
    expect(notices).toEqual([]);
    expect(todos).toHaveLength(1);
    expect(todos[0]!.reason).toContain("{ key, label, relatedList: 'payment.quote' }");
  });

  it("deletes 'primary' at rest, and the notice names the tab it leaves and the group that restores the table", () => {
    const { out, notices, todos } = run({ objects: [child({ relatedList: 'primary' })] }, { atRest: true });
    expect(out.objects[0]!.fields.quote).not.toHaveProperty('relatedList');
    expect(todos).toEqual([]);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.to).toContain("a tab of 'quote' until a field group of 'quote' names 'payment.quote'");
  });

  it('deletes either value on a field that is not a relationship, which the parse refuses too', () => {
    const stack = { objects: [{ name: 'memo', fields: { a: { type: 'text', relatedList: true }, b: { type: 'number', relatedList: 'primary' } } }] };
    const { out, notices } = run(stack);
    expect(out.objects[0]!.fields).toEqual({ a: { type: 'text' }, b: { type: 'number' } });
    expect(notices.map((n) => n.from)).toEqual(['true', "'primary'"]);
  });

  it('says in the added group\'s notice that the table keeps a tab, is inlined in New / Edit, and draws above ungrouped fields', () => {
    const parent = { name: 'quote', label: 'Quote', fields: { name: { type: 'text' } }, fieldGroups: [{ key: 'basics', label: 'Basics' }] };
    const { out, notices } = run({ objects: [parent, child({ relatedList: 'primary' })] });
    expect(out.objects[0]!.fieldGroups).toEqual([
      { key: 'basics', label: 'Basics' },
      { key: 'payment', label: 'Payment', relatedList: 'payment.quote' },
    ]);
    const added = notices.find((n) => n.path === 'objects[0].fieldGroups[1]')!;
    expect(added.to).toContain('keeps a tab');
    expect(added.to).toContain('inlined');
    expect(added.to).toContain('draws above the fields no group holds');
  });

  it('names no ungrouped-field consequence where every parent field sits in a group', () => {
    const parent = { name: 'quote', label: 'Quote', fields: { name: { type: 'text', group: 'basics' } }, fieldGroups: [{ key: 'basics', label: 'Basics' }] };
    const { notices } = run({ objects: [parent, child({ relatedList: 'primary' })] });
    expect(notices.find((n) => n.path === 'objects[0].fieldGroups[1]')!.to).not.toContain('draws above');
  });
});

describe('field-related-list-placement-removed — the parent\'s extensions in the stack (#41714)', () => {
  const parent = { name: 'quote', label: 'Quote', fields: { name: { type: 'text', group: 'basics' } }, fieldGroups: [{ key: 'basics', label: 'Basics' }] };

  it.each([
    ['a group it places', { extend: 'quote', place: [{ group: { key: 'pay', label: 'Pay', relatedList: 'payment.quote' } }] }],
    ['the fieldGroups a .custom extension writes', { extend: 'quote', fieldGroups: [{ key: 'pay', label: 'Pay', relatedList: 'payment' }] }],
  ])("adds no second group where an extension of the parent already places the list in %s", (_label, extension) => {
    const { out, notices } = run({ objects: [parent, child({ relatedList: 'primary' })], objectExtensions: [extension] });
    expect(out.objects[0]!.fieldGroups).toEqual(parent.fieldGroups);
    expect(out.objects[1]!.fields.quote).not.toHaveProperty('relatedList');
    expect(notices.map((n) => n.path)).toEqual(['objects[1].fields.quote.relatedList']);
  });

  it('adds the group where the extension places another list (control)', () => {
    const extension = { extend: 'quote', place: [{ group: { key: 'other', label: 'Other', relatedList: 'invoice' } }] };
    const { out } = run({ objects: [parent, child({ relatedList: 'primary' })], objectExtensions: [extension] });
    expect(out.objects[0]!.fieldGroups).toContainEqual({ key: 'payment', label: 'Payment', relatedList: 'payment.quote' });
  });

  it('counts a field an extension adds to the parent and no group holds as ungrouped', () => {
    const extension = { extend: 'quote', fields: { region: { type: 'text' } } };
    const { notices } = run({ objects: [parent, child({ relatedList: 'primary' })], objectExtensions: [extension] });
    expect(notices.find((n) => n.path === 'objects[0].fieldGroups[1]')!.to).toContain('draws above the fields no group holds');
  });

  it.each([
    ['its group names a group of the parent', { extend: 'quote', fields: { region: { type: 'text', group: 'basics' } } }],
    ['the extension places it in a group', { extend: 'quote', fields: { region: { type: 'text' } }, place: [{ field: 'region', group: 'basics' }] }],
    ['a group the extension places lists it', { extend: 'quote', fields: { region: { type: 'text' } }, place: [{ group: { key: 'geo', label: 'Geo', fields: ['region'] } }] }],
  ])('names no ungrouped-field consequence when the extension\'s field is held: %s (control)', (_label, extension) => {
    const { notices } = run({ objects: [parent, child({ relatedList: 'primary' })], objectExtensions: [extension] });
    expect(notices.find((n) => n.path === 'objects[0].fieldGroups[1]')!.to).not.toContain('draws above');
  });
});
