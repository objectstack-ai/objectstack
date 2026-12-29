/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */
import { describe, expect, it } from 'vitest';
import { datedExtent, ownsDate, withoutPlaceholders } from './undated';
import { computeCriticalPath, computeProjectRescheduleDetailed, type SchedulableTask } from './scheduling';

const day = (n: number) => new Date(2024, 0, n);
const dated = (id: string, from: number, to: number, dependencies: string[] = []): SchedulableTask => ({
  id, start: day(from), end: day(to), dependencies,
});
const undated = (id: string, dependencies: string[] = []): SchedulableTask => ({
  ...dated(id, 20, 20, dependencies), hasOwnDates: false,
});

describe('undated tasks (objectstack#43597)', () => {
  it('owns both dates unless marked, and only the named one when half-dated', () => {
    expect(ownsDate({}, 'start')).toBe(true);
    expect(ownsDate({ hasOwnDates: false }, 'start')).toBe(false);
    expect(ownsDate({ hasOwnDates: false, ownDate: 'end' }, 'end')).toBe(true);
    expect(ownsDate({ hasOwnDates: false, ownDate: 'end' }, 'start')).toBe(false);
  });

  it('strips only the dates a task does not own', () => {
    const values = { title: 'x', start: day(1), end: day(2) };
    expect(withoutPlaceholders({}, values)).toEqual(values);
    expect(withoutPlaceholders({ hasOwnDates: false }, values)).toEqual({ title: 'x' });
    expect(withoutPlaceholders({ hasOwnDates: false, ownDate: 'end' }, values)).toEqual({ title: 'x', end: day(2) });
  });

  it('spans the dated tasks, today when there are none, and nothing without tasks', () => {
    expect(datedExtent([dated('a', 2, 4), undated('n')], day(30))).toEqual({ start: day(2), end: day(4) });
    expect(datedExtent([undated('n')], day(30))).toEqual({ start: day(30), end: day(30) });
    expect(datedExtent([], day(30))).toBeNull();
  });

  it('an undated predecessor pushes no successor, with or without a working calendar', () => {
    const tasks = [undated('n'), dated('b', 2, 4, ['n'])];
    expect(computeProjectRescheduleDetailed(tasks).changes).toEqual([]);
    expect(computeProjectRescheduleDetailed(tasks, { skipWeekends: true }).changes).toEqual([]);
  });

  it('a self-dated summary carries its dated descendants past an undated level', () => {
    const tasks: SchedulableTask[] = [
      dated('before', 1, 10),
      dated('p', 5, 8, ['before']),
      { ...undated('level'), parent: 'p' },
      { ...dated('leaf', 5, 6), parent: 'level' },
    ];
    const { changes } = computeProjectRescheduleDetailed(tasks, undefined, { summaryExtent: 'self' });
    expect(changes.map((c) => c.id).sort()).toEqual(['leaf', 'p']);
  });

  it('is never on the critical path', () => {
    const { criticalIds } = computeCriticalPath([dated('a', 1, 5), dated('b', 5, 9, ['a']), undated('n', ['b'])]);
    expect([...criticalIds].sort()).toEqual(['a', 'b']);
  });
});
