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
 * The greeting's one-line summary of what is waiting (objectui#12601). Its
 * number is the pending-approvals count, the one the bell badges and the
 * action center shows, read from the same shared feed. The artboard's second
 * number — what is assigned to the user — has no source to read today: an
 * inbox row carries a free-text `topic` and no declared kind that marks it an
 * assignment, so the line names approvals only instead of guessing a
 * classification. At zero it says nothing is waiting.
 *
 * Only when the count is an ANSWER — the feed's `ready`. While the read is in
 * flight, after it fails, or before anything was asked, the line makes no
 * claim at all (`undefined`): "Nothing is waiting" on a failed read is a
 * denial arriving dressed as good news, and a count kept from an earlier read
 * is no longer vouched for.
 */
export function homeWorkSummary(t: TFn, status: HomeInboxStatus, pendingApprovalsCount: number): string | undefined {
  if (status !== 'ready') return undefined;
  return pendingApprovalsCount > 0
    ? t('home.summary.approvals', {
        count: pendingApprovalsCount,
        defaultValue: 'You have {{count}} approval(s) waiting today',
      })
    : t('home.summary.none', { defaultValue: 'Nothing is waiting for you today' });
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
