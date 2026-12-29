/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record each operation of a master-detail edit batch addresses, as the
 * form READ it — the base records `saveBatchWithOcc` takes the operations'
 * `expectedVersion` from (objectstack#42729).
 *
 * - The parent update: the header's own read of the record.
 * - A child update or delete: that row as the collection's baseline holds it
 *   (`original`), found by object and id, so a row of one collection never
 *   lends its version to an operation on another.
 * - A create, or a row with no baseline entry: nothing; that operation is
 *   sent without a version, as before.
 *
 * Pure: it reads only what it is handed.
 */

import type { BatchTransactionOperation } from '@object-ui/types';
import { idOf } from './masterDetailTx';

export interface BaselineCollection {
  childObject: string;
  /** The rows as the form last read (or last saved) them. */
  original: ReadonlyArray<Record<string, unknown>>;
}

export function masterDetailBaseRecords(
  ops: ReadonlyArray<BatchTransactionOperation>,
  parentIndex: number,
  headerRecord: unknown,
  collections: ReadonlyArray<BaselineCollection>,
): unknown[] {
  const rows = new Map<string, Record<string, unknown>>();
  for (const c of collections) {
    for (const r of c.original ?? []) {
      const id = idOf(r);
      if (id != null) rows.set(JSON.stringify([c.childObject, String(id)]), r);
    }
  }
  return ops.map((op, k) => {
    if (op.action !== 'update' && op.action !== 'delete') return undefined;
    if (k === parentIndex) return headerRecord;
    return op.id == null ? undefined : rows.get(JSON.stringify([op.object, String(op.id)]));
  });
}
