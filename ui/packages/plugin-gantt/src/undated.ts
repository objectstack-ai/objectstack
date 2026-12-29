/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Undated tasks: records that lack a start, an end, or both.
 *
 * A bar needs two ends, so such a task has none. `GanttTask.start` / `end` are
 * always `Date`s, and for a missing one they hold a placeholder. A placeholder
 * is never drawn, never measured (axis, rollup, load, scheduling) and never
 * written back to the record. Every reader asks this module instead of
 * guessing from the value.
 */

/** The part of a task that says which of its dates are the record's own. */
export interface DateOwnership {
  /** `false` when the record lacks at least one of its two dates. */
  hasOwnDates?: boolean;
  /** On a task with `hasOwnDates: false`, the one date the record does carry. */
  ownDate?: 'start' | 'end';
}

/** Whether the task lacks a date, and so has no bar of its own. */
export function isUndated(task: DateOwnership): boolean {
  return task.hasOwnDates === false;
}

/** Whether the task's `edge` came from the record and is not a placeholder. */
export function ownsDate(task: DateOwnership, edge: 'start' | 'end'): boolean {
  return !isUndated(task) || task.ownDate === edge;
}

/**
 * `values` without the dates the task does not own: what a move may write to
 * the record, and what undo may restore. Other keys pass through.
 */
export function withoutPlaceholders<T extends object>(task: DateOwnership, values: T): T {
  if (!isUndated(task)) return values;
  const out = { ...values } as T & { start?: unknown; end?: unknown };
  if (!ownsDate(task, 'start')) delete out.start;
  if (!ownsDate(task, 'end')) delete out.end;
  return out;
}

/**
 * The span the dated tasks cover: the earliest start and the latest end. With
 * tasks but no dated one it is the instant `now`, so the axis opens around
 * today. `null` when there is no task at all.
 */
export function datedExtent(
  tasks: ReadonlyArray<DateOwnership & { start: Date; end: Date }>,
  now: Date,
): { start: Date; end: Date } | null {
  if (!tasks.length) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const task of tasks) {
    if (isUndated(task)) continue;
    min = Math.min(min, task.start.getTime());
    max = Math.max(max, task.end.getTime());
  }
  if (min === Infinity) return { start: new Date(now), end: new Date(now) };
  return { start: new Date(min), end: new Date(max) };
}
