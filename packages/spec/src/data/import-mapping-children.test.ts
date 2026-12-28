// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [#44963] What a mapping with `children` may declare: at parse, and once its objects are known. */

import { describe, expect, it } from 'vitest';
import { documentMappingObjectRefusals, documentMappingShapeRefusals, documentRelationshipField } from './import-mapping-children';
import { MappingSchema } from './mapping.zod';

const lines = { targetObject: 'order_line', fieldMapping: [{ source: 'Product', target: 'product' }], absentLines: 'delete' as const };
const orders = {
  name: 'orders', targetObject: 'order', mode: 'upsert' as const, upsertKey: ['no'],
  fieldMapping: [{ source: 'No.', target: 'no' }], children: [lines],
};
const { absentLines: _replaced, ...added } = lines;

/** `path: sentence` of every refusal of a parse; `[]` when it passes. */
const refusals = (mapping: unknown): string[] => {
  const read = MappingSchema.safeParse(mapping);
  return read.success ? [] : read.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('[#44963] MappingSchema.children', () => {
  it('takes a document with its lines, found again by its key or always added', () => {
    expect(refusals(orders)).toEqual([]);
    expect(refusals({ ...orders, mode: 'update' })).toEqual([]);
    expect(refusals({ ...orders, mode: 'insert', upsertKey: undefined, children: [added] })).toEqual([]);
    expect(refusals({ ...orders, children: undefined })).toEqual([]);
  });

  it.each([
    ['no entry', { children: [] }, 'children'],
    ['a second kind of line', { children: [lines, { ...lines, targetObject: 'order_fee' }] }, 'children.1: A mapping brings one kind of line'],
    ['no key to find the document by', { upsertKey: undefined }, 'upsertKey: A mapping with `children`'],
    ['no word on the stored lines', { children: [added] }, "children.0.absentLines: A mapping in `mode: 'upsert'`"],
    ['a word on stored lines an insert never finds', { mode: 'insert' }, 'children.0.absentLines: `absentLines` is about the stored lines'],
    ['no column for the document', { fieldMapping: [{ source: 'none', transform: 'constant', target: 'no', params: { value: 'X' } }] }, 'fieldMapping: A mapping with `children` reads at least one column'],
    ['no column for the lines', { children: [{ ...lines, fieldMapping: [{ source: 'none', transform: 'constant', target: 'qty', params: { value: 1 } }] }] }, 'children.0.fieldMapping: The `fieldMapping` of the lines reads no column'],
    ['one column for both', { children: [{ ...lines, fieldMapping: [{ source: 'No. *', target: 'product' }] }] }, "children.0.fieldMapping: The column 'No.' is read for the document and for its lines"],
    ['a line that writes the link itself', { children: [{ ...lines, relationshipField: 'order', fieldMapping: [{ source: 'Order', target: 'order' }] }] }, "children.0.fieldMapping: A line's `fieldMapping` may not write 'order'"],
  ])('refuses %s', (_what, change, expected) => {
    expect(refusals({ ...orders, ...change }).join('\n')).toContain(expected);
  });

  it('refuses the lines of a pull', () => {
    for (const source of ['connectorSource', 'datasourceSource']) {
      const pulled = documentMappingShapeRefusals({ ...orders, [source]: {} });
      expect(pulled.map((r) => r.message).join('\n')).toContain(`A mapping with a \`${source}\` takes no \`children\``);
    }
  });
});

describe('[#44963] documentMappingObjectRefusals', () => {
  const link = { type: 'master_detail', reference: 'order', required: true };
  const child = (more: object = {}, fields: object = { order: link }) =>
    ({ name: 'order_line', sharingModel: 'controlled_by_parent', fields: { ...fields, product: { type: 'text' } }, ...more });
  const ask = (object: unknown, change: object = {}) =>
    documentMappingObjectRefusals({ ...orders, children: [{ ...lines, ...change }] }, () => object).map((r) => `${r.path.join('.')}: ${r.message}`).join('\n');

  it('takes a detail that follows the access of its document', () => {
    expect(ask(child())).toBe('');
    expect(documentRelationshipField(lines, 'order', child())).toBe('order');
    expect(documentMappingObjectRefusals({ ...orders, children: undefined }, () => undefined)).toEqual([]);
  });

  it('asks for the field where the lines have two to the document', () => {
    const two = child({}, { order: link, original_order: link });
    expect(ask(two)).toContain("children.0.relationshipField: 'order_line' has 2 `master_detail` fields to 'order' ('order', 'original_order')");
    expect(documentRelationshipField(lines, 'order', two)).toBeUndefined();
    expect(documentRelationshipField({ ...lines, relationshipField: 'original_order' }, 'order', two)).toBe('original_order');
  });

  it.each([
    ['an object that does not exist', undefined, {}, "children.0.targetObject: The lines target object 'order_line', which does not exist"],
    ['a lookup child', child({}, { order: { type: 'lookup', reference: 'order' } }), {}, "children.0.targetObject: 'order_line' has no `master_detail` field to 'order'"],
    ['a field that is no link to the document', child(), { relationshipField: 'product' }, "children.0.relationshipField: `relationshipField` names 'product'"],
    ['to replace lines the person may not all see', child({ sharingModel: 'private' }), {}, "children.0.absentLines: `absentLines: 'delete'` replaces the lines of a document"],
    ['a link the lines write', child(), { fieldMapping: [{ source: 'Order', target: 'order' }] }, 'children.0.fieldMapping: A line\'s `fieldMapping` may not write \'order\''],
    ['an unknown field', child(), { fieldMapping: [{ source: 'Product', target: 'produt' }] }, "children.0.fieldMapping.0: The lines write 'produt', which is no field of 'order_line'"],
    ['a transform the import does not run', child(), { fieldMapping: [{ source: 'Product', target: 'product', transform: 'javascript' }] }, 'children.0.fieldMapping.0: The lines use transform \'javascript\''],
  ])('refuses %s', (_what, object, change, expected) => {
    expect(ask(object, change)).toContain(expected);
  });

  it('lines that are only ever added need not follow the access of the document', () => {
    expect(ask(child({ sharingModel: 'private' }), { absentLines: undefined })).toBe('');
  });
});
