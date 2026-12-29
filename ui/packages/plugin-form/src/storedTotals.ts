/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A document's total by the amounts the server STORED (objectstack#45942).
 *
 * A form writes the total in the same batch as the lines, summed from the
 * amounts it holds. Where the server computes the amount, the form may hold
 * none: the expression reads more than the line, a linked record's price for
 * one (objectstack#45360), or the column was authored with a type and is not
 * worked out. Such a line counted as 0 in the total, and stayed
 * out of it.
 */

import { isExpressionComputedField } from '@object-ui/core';
import { decimalSum } from '@object-ui/fields';
import type { BatchTransactionOperation, DataSource } from '@object-ui/types';
import { idOf, isBlankRow, type ChildSchema } from './masterDetailTx';

/** One collection as the batch was built from it, and the total it is summed to. */
export interface TotalledLines {
  childObject: string;
  relationshipField: string;
  rows: Record<string, any>[];
  childSchema?: ChildSchema;
  /** The child field summed; none, and the collection has no total. */
  amountField?: string;
  /** The parent field the sum is written to. */
  totalField?: string;
}

/**
 * The totals in `written` that differ from the sum of the stored amounts, each
 * with that sum. Empty when the save wrote every total right.
 *
 * `results` answers `ops` index by index, a line's record as stored. A line the
 * batch did not write keeps the amount it was read with. An answer that holds
 * no amount the server computes (a data source that returns the id alone) is
 * read again; of a plain amount, what was sent is what is stored.
 *
 * The builders put each collection's creates in the order the collections and
 * their rows were handed over, which is how a create finds its collection.
 */
export async function totalsToCorrect(
  dataSource: Pick<DataSource, 'findOne'>,
  ops: readonly BatchTransactionOperation[],
  results: unknown,
  collections: readonly TotalledLines[],
  written: Readonly<Record<string, number>>,
  parentIndex: number,
): Promise<Record<string, number>> {
  const answers: unknown[] = Array.isArray(results) ? results : [];
  const creating = ops[parentIndex]?.action === 'create';
  const creates = ops.flatMap((op, k) => (k !== parentIndex && op.action === 'create' ? [k] : []));
  const updates = new Map(
    ops.flatMap((op, k): [string, number][] =>
      k !== parentIndex && op.action === 'update' && op.id != null ? [[JSON.stringify([op.object, String(op.id)]), k]] : []),
  );
  const correct: Record<string, number> = {};
  for (const { childObject, relationshipField, rows, childSchema, amountField, totalField } of collections) {
    const lines = rows.filter((row) => !isBlankRow(row, relationshipField));
    const at = lines.map((row) => {
      const id = creating ? undefined : idOf(row);
      return id == null ? creates.shift() : updates.get(JSON.stringify([childObject, String(id)]));
    });
    if (!amountField || !totalField || !(totalField in written)) continue;
    const computed = isExpressionComputedField(childSchema?.fields?.[amountField]);
    const amounts = await Promise.all(lines.map(async (row, i) => {
      const k = at[i];
      const answer = k === undefined ? undefined : (answers[k] as Record<string, unknown> | null | undefined);
      if (answer && amountField in answer) return answer[amountField];
      const id = idOf(answer);
      if (!computed || id == null) return row[amountField];
      return ((await dataSource.findOne(childObject, id)) as Record<string, unknown> | null)?.[amountField] ?? row[amountField];
    }));
    const sum = decimalSum(amounts.map(Number));
    if (sum !== written[totalField]) correct[totalField] = sum;
  }
  return correct;
}
