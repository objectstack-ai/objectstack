// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47076] An explicit `[start, end]` whose first bound is after its last is
 * refused, with both named as they were asked.
 *
 * Such a window used to be answered: no rows where rows are counted, which
 * reads as "nothing happened", and believable wrong numbers where a balance is
 * taken at each end. A report shows the sentence to the person who picked the
 * days.
 *
 * ## Judged once, on what the CALLER wrote
 *
 * The public doors of `AnalyticsService` (`query`, `queryDataset`,
 * `generateSql`) ask it of the request as it arrived, and nothing past them
 * does. ⛔ Not in `explicitDateRangeWindow`, which also reads windows no caller
 * wrote the wrong way round:
 *
 *   - `{date-macro}` tokens are read as days before a face sees them, and a
 *     window written with them is empty on some days by nature: "the start of
 *     this month to yesterday" on the 1st. That period holds nothing, and its
 *     answer says so. [#47272] Two macros are refused only when they are the
 *     wrong way round on EVERY day, as "today to seven days ago" is. A macro
 *     beside a day somebody typed is not judged: it was, or will be, in order
 *     on other days.
 *   - The service composes windows of its own: the shifted window of a
 *     comparison, a balance's drill bound beside a far day.
 *
 * [#47078] The bounds of a balance's period in `runtimeFilter` are judged by the
 * same rule: `assertBalancePeriodInOrder`, `balance-measure.ts`.
 */

import { analyticsDateRangeUnrecognizedError, resolveFilterToken, utcInstantMs } from '@objectstack/core';
import { DATE_MACRO_WRAPPED_RE, isDateMacroToken } from '@objectstack/spec/data';

/** A bare day, as opposed to an instant. Asked only of a text `utcInstantMs` reads. */
const BARE_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A bare day starts at most this long before its UTC midnight (UTC+14), and after it (UTC-12). */
const EARLIEST_DAY_START_MS = 14 * 60 * 60 * 1000;
const LATEST_DAY_START_MS = 12 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether the window ends before it starts, so that no moment can lie in it.
 *
 * - Two bare days are compared as days.
 * - Two instants are compared as times: the same evening written with two
 *   offsets is not reversed, whatever the texts say.
 * - A bare day beside an instant is a whole day of a calendar this rule is not
 *   told: which zone reads it depends on the column. It is reversed only when
 *   it is so in every zone.
 * - A bound that names neither (a token, a text that is no date) is not judged.
 */
function isReversed(start: string, end: string): boolean {
  const from = utcInstantMs(start);
  const to = utcInstantMs(end);
  if (from === null || to === null) return false;
  const fromDay = BARE_DAY.test(start);
  const toDay = BARE_DAY.test(end);
  if (fromDay === toDay) return from > to;
  return fromDay ? from - EARLIEST_DAY_START_MS > to : from >= to + DAY_MS + LATEST_DAY_START_MS;
}

/** Every weekday has met every day of the year, leap days included, after this many days. */
const CALENDAR_CYCLE_DAYS = 28 * 365 + 7;

/** The name inside a `{date-macro}`, or `undefined` for any other text. */
function dateMacroOf(text: string): string | undefined {
  const name = DATE_MACRO_WRAPPED_RE.exec(text)?.[1];
  return name !== undefined && isDateMacroToken(name) ? name : undefined;
}

/** Whether two macros, read at `now`, are the wrong way round. */
function isReversedAt(start: string, end: string, now: Date): boolean {
  try {
    return isReversed(String(resolveFilterToken(start, { now })), String(resolveFilterToken(end, { now })));
  } catch {
    // An offset past every date there is: left to the refusal of the macro itself.
    return false;
  }
}

/** The pairs walked so far, by their text: the walk takes tens of milliseconds and a pair's answer does not change. */
const reversedEveryDay = new Map<string, boolean>();
/** A caller may write any number of pairs (`{1_days_ago}`, `{2_days_ago}`, ...). */
const REMEMBERED_PAIRS = 500;

/**
 * Whether two macros are the wrong way round today and on every day of the
 * calendar cycle that follows. A pair in order today is answered at once.
 *
 * An instant (`{now}`, `{2_hours_ago}`) moves through its day while a day
 * macro beside it stands still, so the first and the last moment of each day
 * are asked.
 */
function isReversedEveryDay(start: string, end: string): boolean {
  const now = new Date();
  if (!isReversedAt(start, end, now)) return false;
  const pair = `${start} ${end}`;
  const known = reversedEveryDay.get(pair);
  if (known !== undefined) return known;
  const today = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
  let always = true;
  for (let day = 0; always && day < CALENDAR_CYCLE_DAYS; day++) {
    const first = today + day * DAY_MS;
    always = isReversedAt(start, end, new Date(first)) && isReversedAt(start, end, new Date(first + DAY_MS - 1));
  }
  if (reversedEveryDay.size >= REMEMBERED_PAIRS) reversedEveryDay.clear();
  reversedEveryDay.set(pair, always);
  return always;
}

/**
 * Refuse the window from `start` to `end`, as the caller wrote them, when it is
 * the wrong way round. A bound that is no text is not judged.
 *
 * @throws `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED`, the envelope of every
 *   `dateRange` that is not a window.
 */
export function assertWindowInOrder(start: unknown, end: unknown): void {
  if (typeof start !== 'string' || typeof end !== 'string') return;
  const fromMacro = dateMacroOf(start);
  const toMacro = dateMacroOf(end);
  const reversed = fromMacro !== undefined && toMacro !== undefined
    ? isReversedEveryDay(fromMacro, toMacro)
    : isReversed(start, end);
  if (!reversed) return;
  const err = analyticsDateRangeUnrecognizedError([start, end]);
  err.message = `The date range is the wrong way round: it starts on ${start} and ends on ${end}. `
    + 'Put the earlier date first. For a single day, use that day as both the start and the end.';
  throw err;
}

/**
 * {@link assertWindowInOrder} for each explicit window of a request. An array
 * that is no pair is left to `explicitDateRangeWindow`.
 */
export function assertDateRangesInOrder(timeDimensions: readonly { dateRange?: unknown }[] | undefined): void {
  if (!Array.isArray(timeDimensions)) return;
  for (const entry of timeDimensions as readonly ({ dateRange?: unknown } | null | undefined)[]) {
    const range = entry?.dateRange;
    if (Array.isArray(range) && range.length === 2) assertWindowInOrder(range[0], range[1]);
  }
}
