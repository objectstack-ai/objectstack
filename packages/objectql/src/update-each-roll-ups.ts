// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46908] The roll-ups the entries of one `updateEach` need not recompute again.
 *
 * `updateEach` writes all rows of a list and then lets each entry finish: its
 * after hooks, and the recompute of the parents its row has and had. The first
 * recompute of a parent sums every row of the list already. The next one, for
 * another row under the same parent, sums the same rows, finds the total stored
 * and writes nothing (`summary-unmoved-parent.ts`): one or two statements that
 * can tell nothing new.
 *
 * So a parent whose recompute succeeded is left out of the later ones while
 * nothing that total is made of, nor a record above it, was written in this
 * transaction. What other transactions write does not count: the recompute holds
 * the lock of the parent's row, so whoever moves a line of it recomputes after
 * this transaction ends, as after a save of one row.
 *
 * What the recompute itself stores does not count, and what a hook of the parent,
 * or of a record above it, writes does: a total such a hook set by hand is summed
 * again for the next entry, as before. The parent is written at the same point as
 * before, between the same hooks, and one that could not be recomputed is tried,
 * and reported, for every entry.
 *
 * One thing differs. Where the parent does not store the sum as it was computed (the
 * column rounds it, or a before hook of the parent changes it), each entry wrote the
 * parent again, the same total each time, and ran its hooks. Now that is once.
 *
 * A total that reads more than its own rows is recomputed each time: one that
 * sums a formula, or whose filter goes through a reference. A write of the
 * record it reads there is no write of a line.
 */

import type { SummariesAndExpansionHost } from './engine-summaries-and-expansion.js';
import type { UpdateHost } from './engine-update.js';
import { pendingRollUps } from './summary-batch-current-reads.js';
import { writesOfObjectsInTransaction } from './write-epoch.js';

type Row = Record<string, unknown>;
type Recompute = UpdateHost['recomputeSummaries'];

/** The engine's index of its roll-ups. */
export type RollUpsAsked = Pick<SummariesAndExpansionHost, 'getSummaryDescriptors'>;

/** Does a filter hold a condition on a referenced record, or one this cannot read? */
function filterLeavesRow(filter: unknown, fields: Row): boolean {
  if (Array.isArray(filter)) return filter.some((part) => filterLeavesRow(part, fields));
  if (filter === null || typeof filter !== 'object') return false;
  return Object.entries(filter).some(([key, value]) => {
    if (key.startsWith('$')) return filterLeavesRow(value, fields);
    if (!isStoredField(fields, key)) return true;
    return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)
      && Object.keys(value).some((operator) => !operator.startsWith('$'));
  });
}

/** Is `name` a value of the row itself? The id is not declared; of another column that is not, nothing is known. */
function isStoredField(fields: Row, name: string): boolean {
  const field = fields[name] as { type?: unknown } | undefined;
  return field === undefined ? name === 'id' : field.type !== 'formula';
}

export class StandingRollUps {
  /** The parents that stand, by foreign key and id, and the writes counted when they were recomputed. */
  private readonly standing = new Map<string, number>();
  private readonly links: readonly string[];
  /** Every object a write of which may move a total here, or one above it. `undefined`: that cannot be said. */
  private readonly watched: ReadonlySet<string> | undefined;

  constructor(rollUps: RollUpsAsked, object: string, fields: Row) {
    const descriptors = rollUps.getSummaryDescriptors(object);
    this.links = [...new Set(descriptors.map((desc) => desc.fkField))];
    const ownRowsOnly = descriptors.every((desc) => !filterLeavesRow(desc.filter, fields) && (desc.sourceField === undefined || isStoredField(fields, desc.sourceField)));
    this.watched = ownRowsOnly ? new Set([object, ...pendingRollUps([object], { descriptorsOf: (child) => rollUps.getSummaryDescriptors(child) }).keys()]) : undefined;
  }

  /** Recompute what `asked` names and does not stand. */
  async recompute(transaction: unknown, asked: Parameters<Recompute>, recompute: Recompute): Promise<Awaited<ReturnType<Recompute>>> {
    const [object, records, previous, context] = asked;
    const writes = () => (this.watched ? writesOfObjectsInTransaction(transaction, this.watched) : undefined);
    const before = writes();
    if (before === undefined) return await recompute(...asked);

    const parents = new Set<string>();
    const left = (rows: unknown): Row[] => (Array.isArray(rows) ? rows : rows ? [rows] : []).map((row: Row) => {
      const kept: Row = { ...row };
      for (const link of this.links) {
        const id = row[link];
        if (id === undefined || id === null || id === '') continue;
        const parent = JSON.stringify([link, String(id)]);
        if (this.standing.get(parent) === before) delete kept[link];
        else parents.add(parent);
      }
      return kept;
    });
    const [now, then] = [left(records), left(previous)];
    if (parents.size === 0) return [];
    const failures = await recompute(object, now, then, context);
    if (failures.length > 0) return failures;
    // Under the count from before it: where a hook above wrote a line, or a total by hand, none of these stands.
    for (const parent of parents) this.standing.set(parent, before);
    return failures;
  }
}
