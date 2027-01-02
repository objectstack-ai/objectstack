// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48270] The one order in which a transaction locks the records that hold
 * its roll-up totals.
 *
 * A save inside a transaction writes the totals of its parents there, and each
 * of those writes locks its row until the commit. One line can have several
 * parents (its order and its region), and they have parents of their own (the
 * order's region). Written in the order the roll-ups were declared, each with
 * all above it before the next, two saves of lines under one order took the
 * same two rows the other way round, and the database refused one of them.
 *
 * ## The order
 *
 * 1. An object whose totals feed a roll-up above it comes before the object that
 *    holds that roll-up: nearest the line first ({@link lockLayerOf}).
 * 2. In one layer, by object name.
 * 3. In one object, by id, as the database sorts it: one statement holds them.
 *
 * It follows from the roll-ups alone, not from who saves or which line.
 *
 * ## When they are taken
 *
 * At the recompute, which is after the `after*` hooks. A lock taken before the
 * row is written would be kept through those hooks, and the saves under one
 * region would then run one after the other, however many orders they are on.
 *
 * ## What takes no statement here
 *
 * - A write outside a transaction: each parent is written in a unit of its own.
 * - A single parent. Its own write locks it, and the recompute that write runs
 *   does the same for what is above it, so the order is kept without a hold.
 *
 * ## What is not held, and stays as it was
 *
 * - An object whose driver has no row lock, or that is on another datasource
 *   than the transaction, and a federated object. Those behind it in the order
 *   are not reached through it; the others are still held in order.
 * - The record number. It is taken when the line is written, before this. A
 *   transaction that changed an order first and then adds a numbered line can
 *   still meet a save of another numbered line the other way round.
 * - Rows a transaction takes in two saves. Each save keeps the order, and the
 *   caller chose which save comes first.
 * - More parents of one object than fit one statement
 *   ({@link IDS_AT_ONCE}): each statement is in order, and two such saves can
 *   still meet across them.
 *
 * A save refused after all is answered `LOCK_CONFLICT` and can be sent again.
 */

import type { QueryAST } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ObjectQL } from './engine.js';
import { parentsHeldIn } from './reference-row-lock.js';
import type { SummaryDescriptor } from './summary-aggregate.js';
import { summaryKeysMoved } from './summary-batch-accumulation.js';
import { openRowLock } from './summary-unmoved-parent.js';

type Row = Record<string, unknown>;

/** The roll-ups that read `object`, as the engine indexes them. */
export type RollUpsOver = (object: string) => readonly Pick<SummaryDescriptor, 'parentObject'>[];

/** How many parents one statement holds. */
export const IDS_AT_ONCE = 500;

/**
 * How many steps up one cycle are followed to find what is above a record: a
 * task that sums its subtasks, whose own parent is a task. The records beyond
 * are locked by their own writes, as all were before.
 */
const CYCLE_STEPS = 32;

/** Every object above `object`, itself only where the roll-ups lead back to it. */
function above(rollUpsOver: RollUpsOver, object: string): Set<string> {
  const seen = new Set<string>();
  const queue = [object];
  while (queue.length > 0) {
    for (const { parentObject } of rollUpsOver(queue.pop()!)) {
      if (seen.has(parentObject)) continue;
      seen.add(parentObject);
      queue.push(parentObject);
    }
  }
  return seen;
}

/**
 * The layer of `object`: how many layers of roll-ups are above it. A higher
 * one is locked first. Objects that lead back to each other are one layer. It
 * depends only on what is above the object, so every save finds the same.
 */
export function lockLayerOf(rollUpsOver: RollUpsOver, object: string): number {
  const up = above(rollUpsOver, object);
  let layer = 0;
  for (const parent of up) {
    // In one cycle with `object`: the same layer, and what is above it is above `object` too.
    if (parent === object || above(rollUpsOver, parent).has(object)) continue;
    layer = Math.max(layer, 1 + lockLayerOf(rollUpsOver, parent));
  }
  return layer;
}

/** Sorts objects into the order they are locked in. */
export function byLockOrder(rollUpsOver: RollUpsOver): (a: string, b: string) => number {
  const layers = new Map<string, number>();
  const layerOf = (object: string): number => {
    const known = layers.get(object);
    if (known !== undefined) return known;
    const layer = lockLayerOf(rollUpsOver, object);
    layers.set(object, layer);
    return layer;
  };
  return (a, b) => layerOf(b) - layerOf(a) || (a < b ? -1 : a > b ? 1 : 0);
}

/** A parent the recompute is about to write, and the totals it writes there. */
export interface ParentToWrite {
  readonly parentObject: string;
  readonly parentId: string;
  readonly descs: readonly SummaryDescriptor[];
}

/**
 * Lock `parents`, and the records above them that their totals feed, in the
 * order above, in the transaction that is open. Nothing where none is, or where
 * the writes keep the order by themselves.
 *
 * `context` is the recompute's own, the system's: a parent the caller may not
 * read is written all the same, so it is locked all the same.
 */
export async function holdParentsInOrder(engine: ObjectQL, parents: readonly ParentToWrite[], context: ExecutionContext): Promise<void> {
  if (parents.length < 2) return;
  const rollUpsOver = (object: string): SummaryDescriptor[] => engine['getSummaryDescriptors'](object);
  const inOrder = byLockOrder(rollUpsOver);

  interface Wanted { ids: Set<string>; fields: Set<string> }
  const wanted = new Map<string, Wanted>();
  const want = (object: string, id: string, field: string): boolean => {
    let one = wanted.get(object);
    if (!one) wanted.set(object, one = { ids: new Set(), fields: new Set() });
    one.fields.add(field);
    const fresh = !one.ids.has(id);
    one.ids.add(id);
    return fresh;
  };
  for (const { parentObject, parentId, descs } of parents) for (const desc of descs) want(parentObject, parentId, desc.summaryField);

  /** The roll-ups that read a total of `object` about to be written. */
  const feeds = (object: string): SummaryDescriptor[] => {
    const up = rollUpsOver(object);
    if (up.length === 0) return up;
    const keys = summaryKeysMoved(up, Object.fromEntries([...wanted.get(object)!.fields].map((field) => [field, null])), engine.registry.getObject(object));
    return up.filter((desc) => keys.includes(desc.fkField));
  };
  /** Wants what `rows` of `object` feed; whether any of it is new in the same layer. */
  const climb = (object: string, rows: readonly Row[], layer: ReadonlySet<string>): boolean => {
    let more = false;
    for (const desc of feeds(object)) {
      for (const row of rows) {
        const id = row[desc.fkField];
        if (id === null || id === undefined || id === '') continue;
        const fresh = want(desc.parentObject, String(id), desc.summaryField);
        if (fresh && layer.has(desc.parentObject)) more = true;
      }
    }
    return more;
  };
  const read = async (object: string, ids: readonly string[], lock: boolean): Promise<Row[]> => {
    const at = openRowLock(engine, object, context);
    if (!at) return [];
    const links = [...new Set(feeds(object).map((desc) => desc.fkField))];
    // One this transaction holds already is asked for again only for its links.
    const before = parentsHeldIn(engine, at.driverOptions?.transaction);
    const sorted = ids.filter((id) => !lock || links.length > 0 || !before.has(`${object} ${id}`)).sort();
    const rows: Row[] = [];
    for (let start = 0; start < sorted.length; start += IDS_AT_ONCE) {
      rows.push(...((await at.driver.find(object, {
        object, where: { id: { $in: sorted.slice(start, start + IDS_AT_ONCE) } }, fields: ['id', ...links], orderBy: [{ field: 'id', order: 'asc' }],
      } as QueryAST, lock ? { ...at.driverOptions, lockRows: true } : at.driverOptions)) ?? []) as Row[]);
    }
    if (lock) for (const row of rows) before.add(`${object} ${String(row.id)}`);
    return rows;
  };

  const held = new Map<string, Set<string>>();
  const open = (object: string): string[] => [...wanted.get(object)?.ids ?? []].filter((id) => !held.get(object)?.has(id));
  for (;;) {
    const next = [...wanted.keys()].filter((object) => open(object).length > 0).sort(inOrder)[0];
    if (next === undefined) return;
    // The objects one cycle joins are locked together: what is above a record of
    // theirs can be a record of theirs, which only its row names.
    const ring = above(rollUpsOver, next);
    const layer = new Set(ring.has(next) ? [...ring].filter((object) => above(rollUpsOver, object).has(next)) : []);
    if (layer.size > 0) {
      const walked = new Map<string, Set<string>>();
      for (let step = 0; step < CYCLE_STEPS; step++) {
        let more = false;
        for (const object of [...layer].sort()) {
          const seen = walked.get(object) ?? new Set<string>();
          walked.set(object, seen);
          const ids = open(object).filter((id) => !seen.has(id));
          if (ids.length === 0) continue;
          ids.forEach((id) => seen.add(id));
          if (climb(object, await read(object, ids, false), layer)) more = true;
        }
        if (!more) break;
      }
    }
    // A link that moved since the walk names a record not walked: it is held on
    // the next turn, behind some it should have come before.
    for (const object of layer.size > 0 ? [...layer].sort() : [next]) {
      const ids = open(object);
      if (ids.length === 0) continue;
      const taken = held.get(object) ?? new Set<string>();
      held.set(object, taken);
      ids.forEach((id) => taken.add(id));
      climb(object, await read(object, ids, true), layer);
    }
  }
}
