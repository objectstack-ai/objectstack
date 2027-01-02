// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The home greeting: the time-of-day greeting with the person's name, and
 * under it the one-line summary of what is waiting. Drawn by the phone/no-apps
 * home (`HomePage`) and by the workbench home, so both say the same thing.
 *
 * @module
 */

import { useMemo } from 'react';
import { useAuth } from '@object-ui/auth';
import type { HomeInboxStatus } from '../../hooks/useHomeInbox.js';

type TFn = (key: string, opts?: any) => string;

export function pickGreetingKey(hour: number): string {
  if (hour < 5) return 'home.greetingNight';
  if (hour < 12) return 'home.greetingMorning';
  if (hour < 18) return 'home.greetingAfternoon';
  if (hour < 23) return 'home.greetingEvening';
  return 'home.greetingNight';
}

/**
 * The open tasks assigned to the person, as the greeting counts them: the
 * workbench task column's reading (`useWorkbenchTasks`), passed in by the page
 * that already holds it.
 */
export interface HomeWorkSummaryTasks {
  status: HomeInboxStatus;
  /** Open tasks assigned to the person — the read's total. */
  count: number;
  /** How many of them are past their due time. */
  overdue: number;
}

/**
 * The greeting's one-line summary of what is waiting (objectui#12601). Its
 * first number is the pending-approvals count, the one the bell badges and the
 * action center shows, read from the same shared feed. Its second, where the
 * caller hands one in, is the open tasks assigned to the person, with how many
 * are overdue (objectstack#39873) — the workbench home passes its task
 * column's reading; the retired desktop home passes none and names approvals
 * only. An inbox row is never counted as an assignment: it carries a
 * free-text `topic` and no declared kind that marks it one. At zero on every
 * count it says nothing is waiting.
 *
 * Only when every count is an ANSWER — each read `ready`. While a read is in
 * flight, after it fails, or before anything was asked, the line makes no
 * claim at all (`undefined`): "Nothing is waiting" on a failed read is a
 * denial arriving dressed as good news, and a count kept from an earlier read
 * is no longer vouched for.
 */
export function homeWorkSummary(
  t: TFn,
  status: HomeInboxStatus,
  pendingApprovalsCount: number,
  tasks?: HomeWorkSummaryTasks,
  /** Whether an approver waits for this person's answer (objectstack#47919); `null` while that is unread. */
  answerAwaited: boolean | null = false,
): string | undefined {
  if (status !== 'ready') return undefined;
  if (tasks && tasks.status !== 'ready') return undefined;
  const taskCount = tasks?.count ?? 0;
  const overdue = Math.min(tasks?.overdue ?? 0, taskCount);
  if (pendingApprovalsCount > 0) {
    const approvals = t('home.summary.approvals', {
      count: pendingApprovalsCount,
      defaultValue: 'You have {{count}} approval(s) waiting today',
    });
    if (taskCount === 0) return approvals;
    // The tasks join the approvals sentence as its tail, in the locale's own
    // joiner and punctuation (the tail key carries both).
    return (
      approvals +
      (overdue > 0
        ? t('home.summary.andTasksOverdue', {
            count: taskCount,
            overdue,
            defaultValue: ', and {{count}} open task(s) ({{overdue}} overdue)',
          })
        : t('home.summary.andTasks', { count: taskCount, defaultValue: ', and {{count}} open task(s)' }))
    );
  }
  if (taskCount > 0) {
    return overdue > 0
      ? t('home.summary.tasksOverdue', {
          count: taskCount,
          overdue,
          defaultValue: 'You have {{count}} open task(s), {{overdue}} overdue',
        })
      : t('home.summary.tasks', { count: taskCount, defaultValue: 'You have {{count}} open task(s)' });
  }
  // Only the line that says nothing waits needs the answer: the others name what does.
  if (answerAwaited === null) return undefined;
  if (answerAwaited) {
    return t('home.summary.answerAwaited', { defaultValue: 'An approver is waiting for your answer' });
  }
  return t('home.summary.none', { defaultValue: 'Nothing is waiting for you today' });
}

/**
 * The greeting heading and its summary line. The summary line keeps its
 * height while empty, so the row does not jump when the answer lands, and an
 * empty paragraph says nothing to a screen reader either.
 */
export function HomeGreeting({ summary, t }: { summary: string | undefined; t: TFn }) {
  const { user } = useAuth();
  const greeting = useMemo(() => t(pickGreetingKey(new Date().getHours()), { defaultValue: 'Welcome' }), [t]);
  const displayName = (user?.name?.trim() || user?.email?.split('@')[0] || '').trim();
  return (
    <div className="min-w-0">
      {/* The joiners are the locale's punctuation (objectui#11689): zh-CN and
          ja write the full-width comma and full stop, ar its own comma. Two
          keys rather than one interpolated sentence so the name keeps its own
          coloured span. */}
      <h1 className="text-2xl font-semibold tracking-tight text-pretty">
        <span className="text-foreground">
          {greeting}
          {displayName ? t('home.greetingSeparator', { defaultValue: ', ' }) : ''}
        </span>
        {displayName && <span className="text-primary">{displayName}</span>}
        <span className="text-foreground/40">{t('home.greetingEnd', { defaultValue: '.' })}</span>
      </h1>
      <p className="mt-1 min-h-5 text-xs text-muted-foreground" data-testid="home-work-summary">
        {summary}
      </p>
    </div>
  );
}
