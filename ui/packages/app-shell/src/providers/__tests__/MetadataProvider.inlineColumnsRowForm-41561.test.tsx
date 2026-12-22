/**
 * objectstack#41561 — a placed child whose placing group authors
 * `formColumns` (the relationship's `inlineColumns` before spec 19.1.0,
 * objectstack#41414) keeps its per-row form under the `'grid'` default.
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
import { isInlineRowFormOffered } from '@objectstack/spec/browser-safe';
import { attachInlineSubforms } from '../MetadataProvider';

/** The parent, its group placing the child carrying `group`'s keys (`formColumns`, `inlineEdit`). */
function parentWith(group: Record<string, unknown>) {
  return {
    name: 'quote',
    fields: { number: { type: 'text' } },
    fieldGroups: [{ key: 'lines', relatedList: 'quote_line', ...group }],
  };
}

/** A child with four row-form fields (qty, price, description, notes). */
function child() {
  return {
    name: 'quote_line',
    fields: {
      quote: { type: 'master_detail', reference: 'quote' },
      qty: { type: 'number' },
      price: { type: 'currency' },
      description: { type: 'textarea' },
      notes: { type: 'richtext' },
    },
  };
}

function entryFor(group: Record<string, unknown>) {
  const out = attachInlineSubforms([parentWith(group), child()]);
  const subforms = out.find((o: any) => o.name === 'quote')?.groupSubforms;
  expect(subforms).toHaveLength(1);
  return subforms[0];
}

describe('attachInlineSubforms — authored formColumns keep the row form (objectstack#41561)', () => {
  it('gives an authored-columns entry the child row-form fields, columns as authored, so the row form is offered', () => {
    const columns = ['qty', 'price'];
    const entry = entryFor({ formColumns: columns });

    expect(entry.inlineMode).toBe('grid');
    expect(entry.columns).toEqual(['qty', 'price']);
    expect(entry.formFields).toEqual(['qty', 'price', 'description', 'notes']);
    expect(isInlineRowFormOffered({ inlineMode: entry.inlineMode, formFields: entry.formFields, columns: entry.columns })).toBe(true);
  });

  it('reads an array-spelled field list the same way', () => {
    const line = child();
    const asArray = { ...line, fields: Object.entries(line.fields).map(([name, def]) => ({ name, ...def })) };
    const out = attachInlineSubforms([parentWith({ formColumns: ['qty'] }), asArray]);
    const entry = out.find((o: any) => o.name === 'quote')!.groupSubforms[0];
    expect(entry.formFields).toEqual(['qty', 'price', 'description', 'notes']);
  });

  it('adds no formFields under a declared inlineEdit: form, so its row editor stays the full ObjectForm', () => {
    const entry = entryFor({ formColumns: ['qty', 'price'], inlineEdit: 'form' });

    expect(entry.inlineMode).toBe('form');
    expect(entry.columns).toEqual(['qty', 'price']);
    expect(entry).not.toHaveProperty('formFields');
  });

  it('adds no formFields when the placing group authors no formColumns', () => {
    const entry = entryFor({});
    expect(entry).not.toHaveProperty('formFields');
    expect(entry).not.toHaveProperty('columns');
    expect(entry.inlineMode).toBe('grid');
  });
});
