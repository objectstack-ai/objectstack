/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46178 — a list's `recordLink` reaches the `record:related_list`
 * node the default page draws it with, as a tab and as a body table.
 */

import { describe, it, expect } from 'vitest';
import { buildDefaultPageSchema, type ObjectDefLike } from '../buildDefaultPageSchema';

const def: ObjectDefLike = { name: 'order', label: 'Order', fields: { id: { type: 'text' }, name: { type: 'text' } } };
const BASE = { objectName: 'bill_line', relationshipField: 'order', title: 'Bills' };
const recordLink = { recordId: 'bill' };

function listNodes(node: unknown, found: any[] = []): any[] {
  if (Array.isArray(node)) for (const part of node) listNodes(part, found);
  else if (node && typeof node === 'object') {
    if ((node as any).type === 'record:related_list') found.push(node);
    for (const value of Object.values(node)) listNodes(value, found);
  }
  return found;
}
const nodesOf = (rel: Record<string, unknown>) => listNodes(buildDefaultPageSchema(def, { related: [{ ...BASE, ...rel } as any] }));

describe('the default page forwards recordLink (objectstack#46178)', () => {
  it.each([['a tab', {}], ['a body table', { isBody: true }]])('%s', (_name, place) => {
    const linked = nodesOf({ ...place, recordLink });
    expect(linked.length).toBeGreaterThan(0);
    for (const node of linked) expect(node.properties.recordLink).toEqual(recordLink);
    for (const node of nodesOf(place)) expect(node.properties).not.toHaveProperty('recordLink');
  });
});
