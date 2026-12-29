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
import type { BatchTransactionOperation, DataSource } from '@object-ui/types';
import { idOf, isBlankRow, type ChildSchema } from './masterDetailTx';
import type { LineTotal } from './lineTotal';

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
  /** The total these lines have (`lineTotal`): none when they are in several currencies. */
  totalOf?: (lines: Record<string, any>[]) => LineTotal;
}

/**
 * The totals in `written` that differ from the total of the lines as stored, each
 * with that total, `null` where the stored lines have none. Empty when the save wrote every total right.
 *
 * `results` answers `ops` index by index, a line's record as stored. A line the
 * batch did not write keeps the amount it was read with. An answer that holds
 * no amount the server computes (a data source that returns the id alone) is
 * read again; of a plain amount, what was sent is what is stored. A created
 * header may hold the field's default, 0 as a rule, where no total was written:
 * no total of these lines, so it is emptied unless the answer shows it empty.
 *
 * The builders put each collection's creates in the order the collections and
 * their rows were handed over, which is how a create finds its collection.
 */
export async function totalsToCorrect(
  dataSource: Pick<DataSource, 'findOne'>,
  ops: readonly BatchTransactionOperation[],
  results: unknown,
  collections: readonly TotalledLines[],
  written: Readonly<Record<string, number | null>>,
  parentIndex: number,
): Promise<Record<string, number | null>> {
  const answers: unknown[] = Array.isArray(results) ? results : [];
  const creating = ops[parentIndex]?.action === 'create';
  const creates = ops.flatMap((op, k) => (k !== parentIndex && op.action === 'create' ? [k] : []));
  const updates = new Map(
    ops.flatMap((op, k): [string, number][] =>
      k !== parentIndex && op.action === 'update' && op.id != null ? [[JSON.stringify([op.object, String(op.id)]), k]] : []),
  );
  const correct: Record<string, number | null> = {};
  for (const { childObject, relationshipField, rows, childSchema, amountField, totalField, totalOf } of collections) {
    const lines = rows.filter((row) => !isBlankRow(row, relationshipField));
    const at = lines.map((row) => {
      const id = creating ? undefined : idOf(row);
      return id == null ? creates.shift() : updates.get(JSON.stringify([childObject, String(id)]));
    });
    if (!amountField || !totalField || !totalOf || !(totalField in written)) continue;
    const computed = isExpressionComputedField(childSchema?.fields?.[amountField]);
    const stored = await Promise.all(lines.map(async (row, i) => {
      const k = at[i];
      const answer = k === undefined ? undefined : (answers[k] as Record<string, unknown> | null | undefined);
      if (answer && amountField in answer) return { ...row, ...answer };
      const id = idOf(answer);
      if (!computed || id == null) return row;
      const read = (await dataSource.findOne(childObject, id)) as Record<string, unknown> | null;
      return read?.[amountField] == null ? row : { ...row, ...read };
    }));
    const { sum } = totalOf(stored);
    // A created header takes the field's own default where the save wrote none.
    const header = answers[parentIndex] as Record<string, unknown> | null | undefined;
    const mayHoldDefault = creating && sum === null && header?.[totalField] !== null;
    if (sum !== written[totalField] || mayHoldDefault) correct[totalField] = sum;
  }
  return correct;
}
