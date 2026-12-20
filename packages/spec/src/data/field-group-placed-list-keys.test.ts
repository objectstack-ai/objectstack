// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ObjectFieldGroupSchema, ObjectSchema } from './object.zod';

/**
 * The placing group's table keys (#41414, ruling 7732150933 Q4/Q5, naming
 * record 7833254308): `tableColumns` (the body table's read columns, child
 * field names), `formColumns` (the form grid's entry columns, strict grid
 * columns), `inlineEdit` ('grid' | 'form') and `amountField` (the totalled
 * child column). Each lives only on a group that places a related list.
 */
describe('ObjectFieldGroupSchema placed-list keys', () => {
  const placing = { key: 'lines', label: 'Lines', relatedList: 'invoice_line' };

  it('accepts all four on a group that places a related list, and keeps them as written', () => {
    const parsed = ObjectFieldGroupSchema.parse({
      ...placing,
      tableColumns: ['product', 'quantity', 'amount'],
      formColumns: [{ name: 'product' }, { name: 'quantity', label: 'Qty' }],
      inlineEdit: 'form',
      amountField: 'amount',
    });
    expect(parsed.tableColumns).toEqual(['product', 'quantity', 'amount']);
    expect(parsed.formColumns).toEqual([{ name: 'product' }, { name: 'quantity', label: 'Qty' }]);
    expect(parsed.inlineEdit).toBe('form');
    expect(parsed.amountField).toBe('amount');
  });

  it('adds no default: absent keys stay absent', () => {
    const parsed = ObjectFieldGroupSchema.parse(placing);
    for (const key of ['tableColumns', 'formColumns', 'inlineEdit', 'amountField']) {
      expect(key in parsed).toBe(false);
    }
  });

  it.each([
    ['tableColumns', ['product']],
    ['formColumns', [{ name: 'product' }]],
    ['inlineEdit', 'grid'],
    ['amountField', 'amount'],
  ])('refuses %s on a group of fields, at that key', (key, value) => {
    const res = ObjectFieldGroupSchema.safeParse({ key: 'basic', label: 'Basic', [key]: value });
    expect(res.success).toBe(false);
    const issue = res.error!.issues[0]!;
    expect(issue.code).toBe('custom');
    expect(issue.path).toEqual([key]);
    // The same group without the key parses: the refusal is about the pair.
    expect(ObjectFieldGroupSchema.safeParse({ key: 'basic', label: 'Basic' }).success).toBe(true);
  });

  it('tableColumns takes child field-name strings, at least one, none empty', () => {
    for (const tableColumns of [[], [''], [{ name: 'product' }]]) {
      const res = ObjectFieldGroupSchema.safeParse({ ...placing, tableColumns });
      expect(res.success).toBe(false);
      expect(res.error!.issues[0]!.path.slice(0, 1)).toEqual(['tableColumns']);
    }
  });

  it("formColumns entries are the strict grid column: an unknown key is refused, the retired 'field' spelling too", () => {
    for (const column of [{ name: 'product', bogus: 1 }, { field: 'product' }]) {
      const res = ObjectFieldGroupSchema.safeParse({ ...placing, formColumns: [column] });
      expect(res.success).toBe(false);
      expect(res.error!.issues[0]!.path.slice(0, 1)).toEqual(['formColumns']);
    }
    expect(ObjectFieldGroupSchema.safeParse({ ...placing, formColumns: [] }).success).toBe(false);
  });

  it.each([true, false, 'list'])('inlineEdit refuses %s', (inlineEdit) => {
    const res = ObjectFieldGroupSchema.safeParse({ ...placing, inlineEdit });
    expect(res.success).toBe(false);
    expect(res.error!.issues[0]!.path).toEqual(['inlineEdit']);
  });

  it('amountField refuses an empty string', () => {
    const res = ObjectFieldGroupSchema.safeParse({ ...placing, amountField: '' });
    expect(res.success).toBe(false);
    expect(res.error!.issues[0]!.path).toEqual(['amountField']);
  });

  it('the layout `columns` refusal on a placing group points at tableColumns', () => {
    const res = ObjectFieldGroupSchema.safeParse({ ...placing, columns: 2 });
    expect(res.success).toBe(false);
    expect(res.error!.issues[0]!.path).toEqual(['columns']);
    expect(res.error!.issues[0]!.message).toContain('tableColumns');
  });

  it('locates the refusals under the object, at fieldGroups[i].KEY', () => {
    const res = ObjectSchema.safeParse({
      name: 'invoice',
      fields: { customer: { type: 'text', label: 'Customer' } },
      fieldGroups: [
        { key: 'basic', label: 'Basic', fields: ['customer'], amountField: 'amount', inlineEdit: 'grid' },
        { key: 'lines', label: 'Lines', relatedList: 'invoice_line', amountField: 'amount', inlineEdit: 'grid' },
      ],
    });
    expect(res.success).toBe(false);
    const paths = res.error!.issues.map((i) => i.path.join('.'));
    expect(paths).toEqual(expect.arrayContaining(['fieldGroups.0.amountField', 'fieldGroups.0.inlineEdit']));
    expect(paths.some((p) => p.startsWith('fieldGroups.1.'))).toBe(false);
  });
});
