// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `homeWorkSummary` — the line under the greeting. objectstack#39873: the
 * open tasks assigned to the person, and how many are overdue, join the
 * approvals count when the caller hands in a task reading; with none (the
 * retired desktop home) the line names approvals only, as before.
 *
 * `t` renders KEY(count,overdue), so each assertion names the sentence picked
 * and the numbers it was given, never English copy.
 */

import { describe, it, expect } from 'vitest';
import { homeWorkSummary, type HomeWorkSummaryTasks } from '../HomeGreeting';

const t = (key: string, opts?: Record<string, unknown>) => {
  const args = ['count', 'overdue'].filter((k) => opts && k in opts).map((k) => `${k}=${opts![k]}`);
  return `${key}(${args.join(',')})`;
};
const ready = (count: number, overdue = 0): HomeWorkSummaryTasks => ({ status: 'ready', count, overdue });

describe('homeWorkSummary: the open tasks join the summary (objectstack#39873)', () => {
  it('no approval and no task: nothing is waiting', () => {
    expect(homeWorkSummary(t, 'ready', 0, ready(0))).toBe('home.summary.none()');
  });

  it('some tasks, none overdue: says how many are open', () => {
    expect(homeWorkSummary(t, 'ready', 0, ready(3))).toBe('home.summary.tasks(count=3)');
  });

  it('overdue tasks: says how many of them are overdue', () => {
    expect(homeWorkSummary(t, 'ready', 0, ready(3, 2))).toBe('home.summary.tasksOverdue(count=3,overdue=2)');
  });

  it('approvals and tasks: the approvals sentence, then the tasks tail', () => {
    expect(homeWorkSummary(t, 'ready', 2, ready(3))).toBe(
      'home.summary.approvals(count=2)home.summary.andTasks(count=3)',
    );
    expect(homeWorkSummary(t, 'ready', 2, ready(3, 1))).toBe(
      'home.summary.approvals(count=2)home.summary.andTasksOverdue(count=3,overdue=1)',
    );
  });

  it('approvals and no task: the approvals sentence alone', () => {
    expect(homeWorkSummary(t, 'ready', 2, ready(0))).toBe('home.summary.approvals(count=2)');
  });

  it('makes no claim until the task read has answered, nor after it fails', () => {
    expect(homeWorkSummary(t, 'ready', 0, { status: 'loading', count: 0, overdue: 0 })).toBeUndefined();
    expect(homeWorkSummary(t, 'ready', 2, { status: 'error', count: 4, overdue: 1 })).toBeUndefined();
  });

  it('with no task reading handed in, names approvals only, as the retired desktop home does', () => {
    expect(homeWorkSummary(t, 'ready', 0)).toBe('home.summary.none()');
    expect(homeWorkSummary(t, 'ready', 2)).toBe('home.summary.approvals(count=2)');
    expect(homeWorkSummary(t, 'loading', 2)).toBeUndefined();
  });

  it('says an approver waits for an answer instead of "nothing" (objectstack#47919)', () => {
    expect(homeWorkSummary(t, 'ready', 0, undefined, true)).toBe('home.summary.answerAwaited()');
    // Not read yet: no claim that nothing waits.
    expect(homeWorkSummary(t, 'ready', 0, undefined, null)).toBeUndefined();
    expect(homeWorkSummary(t, 'ready', 2, undefined, true)).toBe('home.summary.approvals(count=2)');
  });
});
