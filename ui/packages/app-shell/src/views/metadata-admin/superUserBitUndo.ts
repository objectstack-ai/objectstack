// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What ticking View All or Modify All changes on a matrix row beside its own
 * box, remembered so that unticking the box puts it back (objectstack#43643).
 *
 * The tick turns on the grants the bit needs and drops the record scopes it
 * overrides. Without the memory, correcting a slip left the added grants on and
 * lost the scopes, so the row granted more than before the tick.
 *
 * The memory is kept beside the row, never on it, so no save body carries it.
 * Each edit makes a new row object and hands the memory on with
 * {@link carrySuperUserUndo}; an edit that sets the row as a whole does not. A
 * row read from the server has none, and unticks its one box alone.
 */

import type { ObjectPerm, ObjectPermFlag } from './permission-slice.js';

export type SuperUserBit = 'viewAllRecords' | 'modifyAllRecords';
type RowKey = keyof ObjectPerm;

/** The keys a tick of each bit may change beside the bit itself. */
const TOUCHED_BY: Readonly<Record<SuperUserBit, readonly RowKey[]>> = {
  viewAllRecords: ['allowRead', 'readScope'],
  modifyAllRecords: ['allowRead', 'allowEdit', 'readScope', 'writeScope'],
};
const OTHER_BIT: Readonly<Record<SuperUserBit, SuperUserBit>> = {
  viewAllRecords: 'modifyAllRecords',
  modifyAllRecords: 'viewAllRecords',
};

interface Undo {
  /** Each changed key with the value it had before the tick; `undefined`: the key was left out. */
  before: Partial<Record<RowKey, unknown>>;
  /** The row's keys before the first tick. The unsaved mark compares JSON, so key order counts. */
  order: readonly string[];
}

const UNDO = new WeakMap<ObjectPerm, Undo>();

export function isSuperUserBit(flag: ObjectPermFlag): flag is SuperUserBit {
  return flag === 'viewAllRecords' || flag === 'modifyAllRecords';
}

/** The next row of an edit keeps what the row's own entry remembered (`undefined`: it had no entry). */
export function carrySuperUserUndo(from: ObjectPerm | undefined, to: ObjectPerm): void {
  const undo = from && UNDO.get(from);
  if (undo) UNDO.set(to, undo);
}

/** After `bit` was ticked: `row` is the result, `prev` the row before. */
export function rememberSuperUserTick(row: ObjectPerm, prev: ObjectPerm, bit: SuperUserBit): void {
  const held = UNDO.get(row);
  const before = { ...held?.before };
  for (const key of [bit, ...TOUCHED_BY[bit]]) {
    if (!(key in before) && row[key] !== prev[key]) before[key] = prev[key];
  }
  UNDO.set(row, { before, order: held?.order ?? Object.keys(prev) });
}

/**
 * After `bit` was unticked: the row with what its tick changed put back. A key
 * the other bit's tick also covers waits until that box is unticked too.
 */
export function undoSuperUserTick(row: ObjectPerm, bit: SuperUserBit): ObjectPerm {
  const undo = UNDO.get(row);
  if (!undo || !(bit in undo.before)) return row;
  const other = OTHER_BIT[bit];
  const heldByOther = row[other] === true && other in undo.before ? TOUCHED_BY[other] : [];
  const values: Record<string, unknown> = { ...row };
  const before = { ...undo.before };
  for (const key of [bit, ...TOUCHED_BY[bit]]) {
    if (!(key in before) || heldByOther.includes(key)) continue;
    if (before[key] === undefined) delete values[key];
    else values[key] = before[key];
    delete before[key];
  }
  const ordered: Record<string, unknown> = {};
  for (const key of [...undo.order, ...Object.keys(values)]) if (key in values) ordered[key] = values[key];
  if (Object.keys(before).length > 0) UNDO.set(ordered as ObjectPerm, { before, order: undo.order });
  return ordered as ObjectPerm;
}

/** A grant the admin turns on while a super-user bit is on is their own: the untick leaves it. */
export function keepAsOwnGrant(row: ObjectPerm, flag: ObjectPermFlag): void {
  const undo = UNDO.get(row);
  if (!undo || !(flag in undo.before)) return;
  const before = { ...undo.before };
  delete before[flag];
  UNDO.set(row, { ...undo, before });
}
