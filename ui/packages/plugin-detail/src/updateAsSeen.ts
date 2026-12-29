/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { toDisplayDate } from '@object-ui/core';
import type { DataSource } from '@object-ui/types';
import { isConcurrentUpdateError } from './ConcurrentUpdateDialog';

const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}.*)?$/;

/** A stored value in the one spelling two reads of it are compared in. */
function comparable(value: unknown): unknown {
  if (value === undefined || value === null || value === '') return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(comparable);
  if (typeof value === 'object') {
    // An expanded reference is its key.
    const { id, _id } = value as { id?: unknown; _id?: unknown };
    return id ?? _id ?? value;
  }
  return String(value);
}

function sameStoredValue(a: unknown, b: unknown): boolean {
  const x = comparable(a);
  const y = comparable(b);
  if (typeof x === 'string' && typeof y === 'string' && x !== y && DATE_RE.test(x) && DATE_RE.test(y)) {
    // One moment has several spellings; a calendar day has no time to compare.
    if (x.length === 10 || y.length === 10) return x.slice(0, 10) === y.slice(0, 10);
    return toDisplayDate(x).getTime() === toDisplayDate(y).getTime();
  }
  return JSON.stringify(x) === JSON.stringify(y);
}

export interface UpdateAsSeenArgs {
  dataSource: Pick<DataSource, 'update'>;
  objectName: string;
  recordId: string;
  /** The fields a gesture writes. */
  patch: Record<string, unknown>;
  /**
   * The record as the person saw it when they made the gesture: the values
   * `patch` replaces, and the `updated_at` the write is guarded by. A record
   * without one is written unguarded.
   */
  seen: Record<string, unknown>;
  /** Whether a lock by hand closes the write over the record as it is now. */
  lockedOver?: (current: Record<string, unknown>) => boolean;
}

/** The last write of each record that has not been answered, by source. */
const unanswered = new WeakMap<object, Map<string, Promise<unknown>>>();

/**
 * Write what a drag on a board, a calendar or a gantt changes, unless somebody
 * else has changed one of the same fields since the person saw it.
 *
 * The write carries the version that was read. Refused `409`, the written
 * fields of the current record are compared with what was seen. Unchanged, the
 * write goes out once more on the current version, so a change of any other
 * field does not refuse the drag. Changed, the `409` is thrown and nothing is
 * written; it is also thrown when it carries no record to compare with, and
 * when the second write is stale too.
 *
 * The writes of one record go out one after the other, in the order the
 * gestures were made: the last of several quick moves is the one that stays.
 */
export function updateAsSeen(args: UpdateAsSeenArgs): Promise<'written' | 'locked'> {
  let writes = unanswered.get(args.dataSource);
  if (!writes) unanswered.set(args.dataSource, (writes = new Map()));
  const waiting = writes;
  const key = JSON.stringify([args.objectName, args.recordId]);
  const before = waiting.get(key);
  const write = () => writeAsSeen(args);
  const turn = before ? before.then(write, write) : write();
  waiting.set(key, turn);
  const answered = () => {
    if (waiting.get(key) === turn) waiting.delete(key);
  };
  turn.then(answered, answered);
  return turn;
}

async function writeAsSeen(args: UpdateAsSeenArgs): Promise<'written' | 'locked'> {
  const { dataSource, objectName, recordId, patch, seen, lockedOver } = args;
  const version = seen.updated_at;
  try {
    await dataSource.update(
      objectName, recordId, patch,
      ...(typeof version === 'string' && version ? [{ ifMatch: version }] : []),
    );
  } catch (err) {
    const current = isConcurrentUpdateError(err) ? err.currentRecord : null;
    if (!isConcurrentUpdateError(err) || !err.currentVersion || !current) throw err;
    const fields = Object.keys(patch);
    // They made the same change: nothing is left to write.
    if (fields.every((f) => f in current && sameStoredValue(current[f], patch[f]))) return 'written';
    if (!fields.every((f) => f in current && (sameStoredValue(current[f], seen[f]) || sameStoredValue(current[f], patch[f])))) throw err;
    if (lockedOver?.(current)) return 'locked';
    await dataSource.update(objectName, recordId, patch, { ifMatch: err.currentVersion });
  }
  return 'written';
}

/** The written fields as a `409` reports them now, to draw in place of a refused gesture. */
export function currentValuesOf(err: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const current = isConcurrentUpdateError(err) ? err.currentRecord : null;
  if (!current) return {};
  return Object.fromEntries([...Object.keys(patch), 'updated_at'].filter((f) => f in current).map((f) => [f, current[f]]));
}
