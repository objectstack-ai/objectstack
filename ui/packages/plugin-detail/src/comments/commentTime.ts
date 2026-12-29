/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { formatDate, toDisplayDate } from '@object-ui/core';

/**
 * When a comment or an activity entry was written, as its line says it:
 * 「刚刚」, minutes, hours or days ago within a week, the date after that. The
 * date is the day the page's own fields write for that moment: in the display
 * zone, in the display locale.
 */
export function formatCommentTime(
  timestamp: string,
  t: (key: string, options?: Record<string, unknown>) => string,
  locale: string,
  now: Date = new Date(),
): string {
  const date = toDisplayDate(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  const diffMins = Math.floor((now.getTime() - date.getTime()) / 60000);
  if (diffMins < 1) return t('detail.justNow');
  if (diffMins < 60) return t('detail.minutesAgo', { count: diffMins });
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return t('detail.hoursAgo', { count: diffHours });
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return t('detail.daysAgo', { count: diffDays });
  return formatDate(date, undefined, { locale, alwaysShowYear: true });
}
