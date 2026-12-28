// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33795] The roll-up recomputes a batch owes (`deferSummaryRecompute`), and
 * [ADR-0172 D2] what a savepoint of one write does to them.
 *
 * A scope keeps one {@link OwedRollUps} for the transaction it was opened in. The
 * savepoint a hook asks for (`write-savepoint.ts`) gets one of its own while it
 * is open, for two reasons:
 *
 *  - **What it recomputes early may be undone.** A read inside it can run what
 *    writes made before it left pending. That recompute is in the savepoint: rolled
 *    back, the parent holds its old total again. So a recompute recorded around
 *    the savepoint is only marked there, and is taken off when the savepoint is
 *    released. Rolled back, it is still owed.
 *  - **What it records belongs to the batch.** Released, its writes are writes of
 *    the transaction around it, and join what that one owes: one recompute for the
 *    batch, not one for each write. Rolled back, they did not happen, and nothing
 *    is owed for them.
 *
 * Work beside an open savepoint goes on seeing as owed what the savepoint marked.
 * It may recompute the same total once more, which costs time and changes nothing.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { SummaryRecomputeFailure } from './summary-errors.js';

/**
 * Recomputes recorded as one: one child object, one caller. A row is recorded as
 * the foreign keys the recompute reads off it, a copy taken when it was recorded,
 * so a later strip of the row a caller is answered with
 * (`omitInternalFieldsFromWriteResponse`) cannot move it.
 */
export interface OwedRollUp {
  readonly childObject: string;
  readonly execCtx: ExecutionContext | undefined;
  readonly records: Record<string, unknown>[];
  readonly previous: Record<string, unknown>[];
}

/** What one transaction of a scope, or one savepoint in it, owes. */
export class OwedRollUps {
  /** Recorded here, by the key of `summaryBatchKey`. One key can have several: a recompute that has begun takes no more rows. */
  readonly #recorded = new Map<OwedRollUp, string>();
  /** The one of each key that still takes rows. */
  readonly #open = new Map<string, OwedRollUp>();
  /** Recorded around this savepoint, and recomputed in it. */
  readonly #settledHere = new Set<OwedRollUp>();
  readonly #around: OwedRollUps | undefined;
  /** Is a write made here recorded? Not in a savepoint of a transaction the scope was not opened in: it may commit before the scope ends. */
  readonly records: boolean;
  /** [#44239] The early run in progress: a second reader waits for it, never reads beside it. Each savepoint has its own: a run around it may be waiting for it to end. */
  settling?: Promise<void>;
  /** [#44239] What an early run could not recompute, thrown with the end's own failures. */
  readonly failures: SummaryRecomputeFailure[] = [];

  constructor(records: boolean, around?: OwedRollUps) {
    this.records = records;
    this.#around = around;
  }

  /** What is owed as this transaction or savepoint sees it, the oldest first. */
  pending(): OwedRollUp[] {
    const around = this.#around?.pending().filter((owed) => !this.#settledHere.has(owed)) ?? [];
    return [...around, ...this.#recorded.keys()];
  }

  /** Record rows of `childObject` under `key`. */
  owe(key: string, { childObject, execCtx, records, previous }: OwedRollUp): void {
    let owed = this.#open.get(key);
    if (!owed) {
      owed = { childObject, execCtx, records: [], previous: [] };
      this.#open.set(key, owed);
      this.#recorded.set(owed, key);
    }
    for (const row of records) owed.records.push(row);
    for (const row of previous) owed.previous.push(row);
  }

  /**
   * What to recompute now, each with every recorded piece it covers: pieces of one
   * child object and caller are one recompute. From here on they take no more rows.
   */
  begin(): Array<{ owed: OwedRollUp; pieces: OwedRollUp[] }> {
    const runs = new Map<string, OwedRollUp[]>();
    for (const piece of this.pending()) {
      const key = this.#seal(piece);
      const pieces = runs.get(key);
      if (pieces) pieces.push(piece);
      else runs.set(key, [piece]);
    }
    return [...runs.values()].map((pieces) => ({
      pieces,
      owed: { ...pieces[0], records: pieces.flatMap((piece) => piece.records), previous: pieces.flatMap((piece) => piece.previous) },
    }));
  }

  /** `pieces` are recomputed: off the list, or marked where they were recorded around this savepoint. */
  settled(pieces: readonly OwedRollUp[]): void {
    for (const piece of pieces) if (!this.#recorded.delete(piece)) this.#settledHere.add(piece);
  }

  /** The savepoint is released: what it recorded and recomputed counts for the transaction around it. */
  release(): void {
    const around = this.#around!;
    around.settled([...this.#settledHere]);
    for (const [owed, key] of this.#recorded) around.owe(key, owed);
    around.failures.push(...this.failures);
  }

  /** Close `piece` for more rows, where it was recorded, and answer its key. */
  #seal(piece: OwedRollUp): string {
    const key = this.#recorded.get(piece);
    if (key === undefined) return this.#around!.#seal(piece);
    if (this.#open.get(key) === piece) this.#open.delete(key);
    return key;
  }
}
