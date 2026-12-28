// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46178] `recordLink`: which record a row of a related list leads to. One
 * shape on every surface that declares a related list.
 */
import { describe, expect, it } from 'vitest';
import { RecordRelatedListProps } from '../ui/component.zod';
import { ObjectExtensionListPlacementSchema, ObjectExtensionSchema, ObjectSchema } from './object.zod';

const link = { recordId: 'purchase_bill' };
const object = (entry: unknown) => ({
  name: 'purchase_order',
  label: 'Order',
  fields: { name: { type: 'text', label: 'Name' } },
  relatedLists: [entry],
});

const SURFACES: ReadonlyArray<[string, (recordLink: unknown) => { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; message: string }> }; data?: unknown }]> = [
  ['an object\'s relatedLists entry', (recordLink) => ObjectSchema.safeParse(object({ list: 'bill_line', recordLink })) as never],
  ['an extension\'s list placement', (recordLink) => ObjectExtensionListPlacementSchema.safeParse({ list: 'bill_line', after: 'x', recordLink }) as never],
  ['a .custom package\'s relatedLists entry', (recordLink) => ObjectExtensionSchema.safeParse({ extend: 'purchase_order', relatedLists: [{ list: 'bill_line', recordLink }] }) as never],
  ['the record:related_list block', (recordLink) => RecordRelatedListProps.safeParse({ objectName: 'bill_line', relationshipField: 'purchase_order', recordLink }) as never],
];

describe.each(SURFACES)('[#46178] recordLink on %s', (_surface, parse) => {
  it('is kept as written', () => {
    const result = parse(link);
    expect(result.error?.issues).toBeUndefined();
    expect(JSON.stringify(result.data)).toContain('"recordLink":{"recordId":"purchase_bill"}');
  });

  it('refuses the target object, saying the lookup already names it', () => {
    const result = parse({ object: 'purchase_bill', recordId: 'purchase_bill' });
    expect(result.success).toBe(false);
    const text = JSON.stringify(result.error!.issues);
    expect(text).toContain('already declares the object it points at');
    expect(text).toContain("recordLink: { recordId: 'purchase_bill' }");
  });

  it.each(['purchase_bill.supplier', '{record.id}', '', 'Purchase Bill'])('refuses the recordId %j: it is one field name', (recordId) => {
    const result = parse({ recordId });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error!.issues)).toContain('never a dotted path or a template');
  });

  it('refuses a recordLink that names nothing', () => {
    expect(parse({}).success).toBe(false);
  });

  it('suggests recordId for a near spelling', () => {
    const result = parse({ field: 'purchase_bill' });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error!.issues)).toContain('recordId');
  });
});
