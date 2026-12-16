/**
 * objectstack#41561 — a placed child whose relationship authors
 * `inlineColumns` keeps its per-row form under the `'grid'` default.
 *
 * `attachInlineSubforms` hands an authored entry its columns exactly as
 * authored, and the renderer keeps such an entry's own `formFields` without
 * deriving any. So the entry itself must carry the child's row-form fields, or
 * `isInlineRowFormOffered` answers false and a field outside the columns
 * cannot be entered from the parent form. The offer is a count comparison:
 * more row-form fields than columns. Only a `'grid'` entry gets them: a
 * declared `'form'` keeps the child's full ObjectForm as its row editor. An
 * entry with no authored columns is left to the renderer's own derivation: no
 * `formFields` are added there.
 */
import { describe, it, expect } from 'vitest';
import { isInlineRowFormOffered } from '@objectstack/spec/data';
import { attachInlineSubforms } from '../MetadataProvider';

const PARENT = {
  name: 'quote',
  fields: { number: { type: 'text' } },
  fieldGroups: [{ key: 'lines', relatedList: 'quote_line' }],
};

/** A child with four row-form fields (qty, price, description, notes) and two authored columns. */
function childWith(fk: Record<string, unknown>) {
  return {
    name: 'quote_line',
    fields: {
      quote: { type: 'master_detail', reference: 'quote', ...fk },
      qty: { type: 'number' },
      price: { type: 'currency' },
      description: { type: 'textarea' },
      notes: { type: 'richtext' },
    },
  };
}

function entryFor(fk: Record<string, unknown>) {
  const out = attachInlineSubforms([PARENT, childWith(fk)]);
  const subforms = out.find((o: any) => o.name === 'quote')?.groupSubforms;
  expect(subforms).toHaveLength(1);
  return subforms[0];
}

describe('attachInlineSubforms — authored inlineColumns keep the row form (objectstack#41561)', () => {
  it('gives an authored-columns entry the child row-form fields, columns as authored, so the row form is offered', () => {
    const columns = ['qty', 'price'];
    const entry = entryFor({ inlineColumns: columns });

    expect(entry.inlineMode).toBe('grid');
    expect(entry.columns).toEqual(['qty', 'price']);
    expect(entry.formFields).toEqual(['qty', 'price', 'description', 'notes']);
    expect(isInlineRowFormOffered({ inlineMode: entry.inlineMode, formFields: entry.formFields, columns: entry.columns })).toBe(true);
  });

  it('reads an array-spelled field list the same way', () => {
    const child = childWith({ inlineColumns: ['qty'] });
    const asArray = { ...child, fields: Object.entries(child.fields).map(([name, def]) => ({ name, ...def })) };
    const out = attachInlineSubforms([PARENT, asArray]);
    const entry = out.find((o: any) => o.name === 'quote')!.groupSubforms[0];
    expect(entry.formFields).toEqual(['qty', 'price', 'description', 'notes']);
  });

  it('adds no formFields under a declared inlineEdit: form, so its row editor stays the full ObjectForm', () => {
    const entry = entryFor({ inlineColumns: ['qty', 'price'], inlineEdit: 'form' });

    expect(entry.inlineMode).toBe('form');
    expect(entry.columns).toEqual(['qty', 'price']);
    expect(entry).not.toHaveProperty('formFields');
  });

  it('adds no formFields when the relationship authors no inlineColumns', () => {
    const entry = entryFor({});
    expect(entry).not.toHaveProperty('formFields');
    expect(entry).not.toHaveProperty('columns');
    expect(entry.inlineMode).toBe('grid');
  });
});
