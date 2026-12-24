// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44379] Which rows of a batch are stored although the batch was refused.
 *
 * A driver may write a batch one row at a time without a transaction (a remote
 * Turso database, an ordered `insertMany` on MongoDB). Refused in the middle it
 * keeps the rows before that one and answers with the refusal alone.
 *
 * So each row of a batch gets a fresh id here, before the first write, as the
 * import gives one. When the batch fails, the database is asked once which of
 * these ids it holds, and only the other rows are inserted.
 *
 * Asked instead of letting the second insert collide: a collision runs the
 * row's `beforeInsert` hooks again, may draw a record number, and not every
 * database names the column (MySQL names an index). It is what is left when
 * the question fails, and it still stores nothing twice.
 */

import { randomBytes } from 'node:crypto';
import { isFederatedObject } from '@objectstack/core';

type Row = Record<string, unknown>;

/**
 * May the loader make the ids of this object's rows? Not where another system
 * owns the table and decides how its key looks, not where the object declares
 * an `id` field with rules of its own, nor where no definition says.
 */
function takesLoaderId(definition: unknown): boolean {
  const fields = (definition as { fields?: Row } | null | undefined)?.fields;
  return !!fields && !('id' in fields) && !isFederatedObject(definition);
}

export class SeedBatchIds {
  private readonly given = new Set<string>();
  /** How many rows were found stored: their `afterInsert` hooks never ran. */
  found = 0;
  private answer: Promise<Map<string, Row>> | undefined;

  /**
   * Give each record of `batch` that names no id one of its own, on a copy, in
   * the form the drivers make (16 characters of nanoid's alphabet). A batch of
   * one is left alone: refused, it left nothing.
   */
  constructor(
    definition: unknown,
    batch: Array<{ record: Row }>,
    /** Read the stored rows with these ids, or answer `undefined` after reporting that it could not. */
    private readonly read: (ids: string[]) => Promise<Row[] | undefined>,
  ) {
    if (batch.length < 2 || !takesLoaderId(definition)) return;
    for (const entry of batch) {
      if (entry.record.id !== undefined && entry.record.id !== null) continue;
      const id = randomBytes(12).toString('base64url');
      this.given.add(id);
      entry.record = { ...entry.record, id };
    }
  }

  /** Is `id` one this batch was given? */
  has(id: unknown): boolean {
    return typeof id === 'string' && this.given.has(id);
  }

  /** The stored row of `record`, once its batch has failed: one read for the whole batch, or one for a row whose own insert failed too (`again`). */
  async stored(record: Row, again: boolean): Promise<Row | undefined> {
    if (!this.has(record.id)) return undefined;
    const row = (again
      ? await this.ask([record.id as string])
      : await (this.answer ??= this.ask([...this.given]))).get(record.id as string);
    if (row) this.found++;
    return row;
  }

  private async ask(ids: string[]): Promise<Map<string, Row>> {
    return new Map((await this.read(ids) ?? []).map((row) => [String(row.id), row]));
  }
}
