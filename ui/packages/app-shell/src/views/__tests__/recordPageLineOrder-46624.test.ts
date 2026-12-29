/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46624 — the record page's one request asks a list of the
 * record's own lines in the order the list's block asks, so the block takes
 * the answer instead of reading the lines again.
 */
import { describe, expect, it } from 'vitest';
import { recordPageRelatedLists } from '../recordPagePayload';

const byPosition = [{ field: 'position', order: 'asc' as const }, { field: 'id', order: 'asc' as const }];
const lineOrderOf = (object: string) => (object === 'line' ? byPosition : undefined);

const list = (objectName: string, sort?: unknown) => ({
  type: 'record:related_list',
  properties: { objectName, relationshipField: 'order', ...(sort === undefined ? {} : { sort }) },
});
const sortsOf = (...components: unknown[]) =>
  recordPageRelatedLists({ regions: [{ name: 'main', components }] }, undefined, undefined, lineOrderOf).map((l) => l.sort);

describe('recordPageRelatedLists — the order of the record\'s own lines (objectstack#46624)', () => {
  it('asks the line order where the list declares none, and none for another child', () => {
    expect(sortsOf(list('line'), list('payment'))).toEqual([byPosition, undefined]);
    expect(sortsOf(list('line', []))).toEqual([byPosition]);
  });

  it('keeps the order the list declares', () => {
    expect(sortsOf(list('line', '-amount'))).toEqual([[{ field: 'amount', order: 'desc' }]]);
  });
});
