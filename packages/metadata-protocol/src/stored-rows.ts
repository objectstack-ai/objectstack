// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44337] The asking half of `packages/objectql/src/stored-rows.ts`: an insert
 * that is refused although its rows are stored, because what runs after the
 * write failed. Such a row is an error and is never inserted again.
 *
 * Every stored row of the batch takes the error, the ones before the failing
 * hook too. The hooks of the rows after it never ran, and no row of the batch
 * had its parent's total computed or its event published, so none of them went
 * well. It is what a row inserted alone gets.
 */

import { isSummaryRecomputeRefusal } from '@objectstack/types';

/** The engine's options-bag key (`STORED_ROWS`, `@objectstack/objectql`), named here because objectql depends on this package. */
const STORED_ROWS: unique symbol = Symbol.for('objectstack.objectql.storedRows') as never;

interface RowOutcome { ok: boolean; record?: any; error?: unknown }

export class StoredRows {
  private readonly rows = new WeakSet<object>();

  /** Did an insert made through this object store `row`, whatever it answered? */
  has(row: unknown): boolean {
    return row !== null && typeof row === 'object' && this.rows.has(row);
  }

  /** Insert `row` through `write`, which is handed `options` with the question on them. Its error is rethrown as it is. */
  async insertOne<T, O extends object>(row: unknown, options: O, write: (options: O) => Promise<T>): Promise<T> {
    return write(this.asking([row], options, () => {}));
  }

  /**
   * Insert `rows` through `write`, one outcome for each. An error raised once
   * they were stored is the outcome of each stored row; a row refused before
   * the write keeps its own reason. Any other error is rethrown, as is the one
   * that says the rows are fine and only a parent's total is not
   * (`ERR_SUMMARY_RECOMPUTE`).
   */
  async insertMany<R extends RowOutcome, O extends object>(
    rows: readonly unknown[], options: O, write: (options: O) => Promise<R[]>,
  ): Promise<Array<R | RowOutcome>> {
    let refusals: readonly unknown[] | undefined;
    try {
      return await write(this.asking(rows, options, (told) => { refusals = told; }));
    } catch (error) {
      const told = refusals;
      if (told === undefined || isSummaryRecomputeRefusal(error)) throw error;
      return rows.map((_, i) => ({ ok: false, error: told[i] ?? error }));
    }
  }

  private asking<O extends object>(rows: readonly unknown[], options: O, told: (refusals: readonly unknown[]) => void): O {
    return {
      ...options,
      [STORED_ROWS]: (refusals: readonly unknown[]) => {
        rows.forEach((row, i) => { if (refusals[i] === undefined && row !== null && typeof row === 'object') this.rows.add(row); });
        told(refusals);
      },
    };
  }
}
