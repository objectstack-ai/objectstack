// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46117] A stored roll-up agrees with its lines after saves that overlap.
 *
 * A recompute is two statements: it reads the total of the lines, then it
 * writes that total on the parent. Two recomputes of one parent can pass each
 * other between the two: A reads 1, a second line is saved, B reads 0, B writes
 * 0, A writes 1. The older total stayed until the next save of a line. Inside
 * two transactions it was worse. Neither recompute sees the other's line,
 * which is not committed yet, and the parent keeps the total of whichever wrote
 * last.
 *
 * So a recompute reads the total again AFTER its write ({@link settleTotals}):
 *
 * - it is the total it wrote: done. This is what a save that met no other
 *   costs: one read more for each roll-up (one for all those over the same
 *   rows of one parent), and no write;
 * - it moved, and the parent no longer holds the value this recompute wrote:
 *   somebody wrote after it, and that writer reads again after its own write;
 * - it moved, and the parent still holds this recompute's value: it writes the
 *   new total and reads again.
 *
 * ## Why that is enough
 *
 * Take the recompute that writes the parent last. It stops only when the total
 * it reads after that write is the one it wrote. A line saved after that read
 * is followed by a write of the parent, and there is none after the last one.
 * So the last write is the total of all lines.
 *
 * Inside a transaction at read committed, the level the engine opens its units
 * at, the parent's row stays locked from the write to the commit. Whoever wrote
 * before this one has committed by then, so its lines are in the second read.
 * Whoever comes after reads after this commit.
 *
 * [#46412] A recompute that finds its totals stored already writes nothing, and
 * reads again all the same. It counts as a write of the same totals at that
 * moment, because it reads the parent under the lock a write takes, and so
 * waits for the same savers (`summary-unmoved-parent.ts`).
 *
 * Nothing is held for it and nothing is shared between processes, so it holds
 * between several servers of one deployment, for a parent on another datasource
 * than its lines, and for a driver without transactions. ⛔ It does not hold in
 * a transaction that a caller opened itself at repeatable read: there the second
 * read answers what the first one did.
 *
 * ## What a write more means
 *
 * It is a whole write of the parent, as the first one is: its hooks, its
 * validation, its audit row and its event run again, for the total that is now
 * stored.
 */

import type { SummaryDescriptor } from './summary-aggregate.js';
import { sameSummaryValue } from './summary-enable-refresh.js';
import { summaryHolds } from './summary-seed-repair.js';

/**
 * How often one recompute writes a total that moved again. Each time needs a
 * line saved in the few statements between, by a save that has not stored its
 * own total yet, so a busy parent ends after one or two.
 */
export const SUMMARY_SETTLE_WRITES = 20;

/**
 * From this repeat on, a difference in the last digits of a double is the same
 * total: a sum of doubles over the same rows in another order. Before it, such
 * a difference is written, because it can be a cent of a very large amount.
 */
const LAST_DIGITS_FROM_WRITE = 3;

/** What one recompute has written on one parent; a write more replaces it in place. */
export interface WrittenTotals {
  parentObject: string;
  parentId: string;
  /** The total written for each roll-up of the parent that was recomputed. */
  totals: Map<SummaryDescriptor, unknown>;
  /** The row the write answered: it says how a column stored a total. */
  answered: unknown;
}

/** What {@link settleTotals} asks of the recompute it is a part of. */
export interface TotalsAccess {
  /** The totals now, for the parents asked of each roll-up. One that cannot be read is told to `failed` and left out. */
  read(asked: ReadonlyMap<SummaryDescriptor, string[]>, failed: (desc: SummaryDescriptor, parentIds: string[], error: unknown) => void): Promise<Map<SummaryDescriptor, Map<string, unknown>>>;
  /** The parent as stored now, or `null` when it is gone. */
  stored(parentObject: string, parentId: string, fields: string[]): Promise<Record<string, unknown> | null>;
  /** Write `fields` on the parent. Answers the row, or `undefined` when there is no such parent any more. */
  write(parentObject: string, parentId: string, fields: Record<string, unknown>): Promise<unknown>;
  /** `desc`'s total on this parent could not be brought up to date. */
  failed(written: WrittenTotals, desc: SummaryDescriptor, error: unknown): void;
}

/** Read the totals in `written` again, and write each one that moved since, until all stand. */
export async function settleTotals(written: WrittenTotals[], access: TotalsAccess): Promise<void> {
  let open = written;
  for (let writes = 0; open.length > 0; writes++) {
    const moved = await movedTotals(open, writes, access);
    open = [];
    for (const [parent, totals] of moved) if (await writeAgain(parent, totals, writes, access)) open.push(parent);
  }
}

/** The totals that are no longer the ones written, per parent. One that cannot be read is a failure. */
async function movedTotals(open: readonly WrittenTotals[], writes: number, access: TotalsAccess): Promise<Map<WrittenTotals, Map<SummaryDescriptor, unknown>>> {
  const moved = new Map<WrittenTotals, Map<SummaryDescriptor, unknown>>();
  const holding = (desc: SummaryDescriptor) => open.filter((parent) => parent.totals.has(desc));
  const asked = new Map([...new Set(open.flatMap((parent) => [...parent.totals.keys()]))]
    .map((desc) => [desc, holding(desc).map((parent) => parent.parentId)]));
  const read = await access.read(asked, (desc, _parentIds, error) => {
    for (const parent of holding(desc)) access.failed(parent, desc, error);
  });
  for (const [desc, now] of read) {
    for (const parent of holding(desc)) {
      const total = now.get(parent.parentId);
      if (sameTotal(parent.totals.get(desc), total, writes)) continue;
      moved.set(parent, (moved.get(parent) ?? new Map<SummaryDescriptor, unknown>()).set(desc, total));
    }
  }
  return moved;
}

/** Write the totals that moved and that nobody else has written since. `false`: nothing is left to do for this parent here. */
async function writeAgain(parent: WrittenTotals, moved: Map<SummaryDescriptor, unknown>, writes: number, access: TotalsAccess): Promise<boolean> {
  const { parentObject, parentId } = parent;
  try {
    const row = await access.stored(parentObject, parentId, [...moved.keys()].map((desc) => desc.summaryField));
    if (!row) return false;
    for (const desc of moved.keys()) if (!isOwn(parent, desc, row[desc.summaryField])) moved.delete(desc);
    if (moved.size === 0) return false;
    if (writes >= SUMMARY_SETTLE_WRITES) {
      throw new Error(`The total kept changing while it was stored: written ${writes + 1} times, and the lines changed again after each.`);
    }
    const answered = await access.write(parentObject, parentId, Object.fromEntries([...moved].map(([desc, total]) => [desc.summaryField, total])));
    if (answered === undefined) return false;
    parent.totals = moved;
    parent.answered = answered;
    return true;
  } catch (error) {
    for (const desc of moved.keys()) access.failed(parent, desc, error);
    return false;
  }
}

/** Does the parent still hold the total this recompute wrote, as its column stores it? */
function isOwn(parent: WrittenTotals, desc: SummaryDescriptor, stored: unknown): boolean {
  const answered = (parent.answered as Record<string, unknown> | null)?.[desc.summaryField];
  return summaryHolds(stored, parent.totals.get(desc)) || (answered !== undefined && sameSummaryValue(stored, answered));
}

function sameTotal(written: unknown, now: unknown, writes: number): boolean {
  if (sameSummaryValue(written, now)) return true;
  if (writes < LAST_DIGITS_FROM_WRITE || written == null || now == null) return false;
  const [a, b] = [Number(written), Number(now)];
  return Math.abs(a - b) <= 1e-13 * Math.max(Math.abs(a), Math.abs(b));
}
