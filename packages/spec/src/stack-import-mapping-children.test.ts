// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44963] `defineStack` judges the lines of a mapping with `children` against
 * the objects of the whole artifact: the top level, a `packages[i]` body, and
 * what an `objectExtensions` entry adds. An object only `artifactObjects` names
 * is left to the import door, which sees it.
 */

import { describe, expect, it } from 'vitest';
import { defineStack } from './stack.zod';

const manifest = { id: 'com.example.shop', name: 'shop', version: '1.0.0', type: 'app', namespace: 'shop' };
const linesManifest = { id: 'com.example.shop.lines', name: 'shop-lines', version: '1.0.0', type: 'module', namespace: 'shop' };
const order = { name: 'shop_order', label: 'Order', fields: { no: { type: 'text', label: 'No.' } } };
const link = { type: 'master_detail', label: 'Order', reference: 'shop_order', required: true };
const line = {
  name: 'shop_order_line', label: 'Order Line', sharingModel: 'controlled_by_parent',
  fields: { order: link, product: { type: 'text', label: 'Product' } },
};
const orders = (targetObject = 'shop_order_line', target = 'product') => ({
  name: 'orders', targetObject: 'shop_order', mode: 'upsert', upsertKey: ['no'],
  fieldMapping: [{ source: 'No.', target: 'no' }],
  children: [{ targetObject, absentLines: 'delete', fieldMapping: [{ source: 'Product', target }] }],
});

type Refusal = Error & { code?: string; status?: number; issues?: readonly string[] };

/** The refusals of a stack; `[]` when it is accepted. */
function issuesOf(config: Record<string, unknown>, options?: Parameters<typeof defineStack>[1]): readonly string[] {
  try {
    defineStack({ manifest, ...config } as unknown as Parameters<typeof defineStack>[0], options);
    return [];
  } catch (error) {
    const refusal = error as Refusal;
    expect([refusal.code, refusal.status]).toEqual(['STACK_CROSS_REFERENCE_INVALID', 422]);
    return refusal.issues ?? [];
  }
}

const absent = (name: string) => `Mapping 'orders' (children.0.targetObject): The lines target object '${name}', which does not exist.`;
const unknownField = "Mapping 'orders' (children.0.fieldMapping.0): The lines write 'produt', which is no field of 'shop_order_line'.";

describe('[#44963] defineStack and the lines of a document mapping', () => {
  it('judges lines the stack declares itself', () => {
    const objects = [order, line];
    expect(issuesOf({ objects, mappings: [orders()] })).toEqual([]);
    expect(issuesOf({ objects, mappings: [orders('shop_order_lin')] })).toEqual([absent('shop_order_lin')]);
    expect(issuesOf({ objects, mappings: [orders('shop_order_line', 'produt')] })).toEqual([unknownField]);
  });

  it('judges lines another package of the artifact declares', () => {
    const packages = [{ manifest: { ...manifest, objects: [order] } }, { manifest: { ...linesManifest, objects: [line] } }];
    const stack = (mapping: unknown) => issuesOf({ manifest: undefined, packages, objects: [order], mappings: [mapping] });
    expect(stack(orders())).toEqual([]);
    expect(stack(orders('shop_order_lin'))).toEqual([absent('shop_order_lin')]);
    expect(stack(orders('shop_order_line', 'produt'))).toEqual([unknownField]);
  });

  it('counts the fields an extension adds to the lines', () => {
    const { product, ...own } = line.fields;
    const objects = [order, { ...line, fields: own }];
    const objectExtensions = [{ extend: 'shop_order_line', fields: { product } }];
    expect(issuesOf({ objects, mappings: [orders()] })).toHaveLength(1);
    expect(issuesOf({ objects, objectExtensions, mappings: [orders()] })).toEqual([]);
  });

  it('leaves lines a sibling package owns to the import, and still refuses a name nobody lists', () => {
    const siblings = { artifactObjects: ['shop_order_line'] };
    expect(issuesOf({ objects: [order], mappings: [orders()] })).toEqual([absent('shop_order_line')]);
    expect(issuesOf({ objects: [order], mappings: [orders()] }, siblings)).toEqual([]);
    expect(issuesOf({ objects: [order], mappings: [orders('shop_order_lin')] }, siblings)).toEqual([absent('shop_order_lin')]);
  });
});
