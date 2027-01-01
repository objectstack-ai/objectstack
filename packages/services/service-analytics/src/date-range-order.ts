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

/** Every day of the year has passed after this many days, a leap day included. */
const LEAP_CYCLE_DAYS = 4 * 365 + 1;
/** The start or the end of a week, and the macros that follow the months. Together they repeat only after 28 years. */
const WEEK_BOUND = /(?:^|_)week_(?:start|end)$/;
const BY_MONTH = /month|quarter|year/;
/** The macros that are a moment and not a day. */
const INSTANT = /^now$|hour|minute/;
/** What another weekday moves the bound of a week by, at most. */
const WEEKDAY_SHIFT_DAYS = 6;

/** A longer name is not judged. The longest without a number is `current_quarter_start`, 21 characters. */
const LONGEST_MACRO = 32;

/** The name inside a `{date-macro}`, or `undefined` for any other text and for a longer name. */
function dateMacroOf(text: string): string | undefined {
  if (text.length > LONGEST_MACRO + '${}'.length) return undefined;
  const name = DATE_MACRO_WRAPPED_RE.exec(text)?.[1];
  return name !== undefined && name.length <= LONGEST_MACRO && isDateMacroToken(name) ? name : undefined;
}

/** Whether two macros, read at `now`, are the wrong way round, and by more than `margin` days. */
function isReversedAt(start: string, end: string, now: Date, margin = 0): boolean {
  try {
    const to = String(resolveFilterToken(end, { now }));
    const far = margin === 0 ? to : new Date(Date.parse(to) + margin * DAY_MS).toISOString().slice(0, to.length === 10 ? 10 : undefined);
    return isReversed(String(resolveFilterToken(start, { now })), far);
  } catch {
    // An offset past every date there is: left to the refusal of the macro itself.
    return false;
  }
}

/** The pairs walked so far, by their text: a pair's answer does not change. */
const reversedEveryDay = new Map<string, boolean>();
const REMEMBERED_PAIRS = 100;
/** How many different pairs of macros are judged in one list of windows, in order or not; later ones are answered. */
const JUDGED_PAIRS = 4;

/**
 * Whether two macros that are the wrong way round today are so on every day.
 * Asked are the days on which the distance between two macros can be at its
 * smallest, out of the leap cycle that starts today:
 *
 * - Without a macro that follows the months it depends on the weekday alone:
 *   seven days.
 * - With one: the 1st, the 28th and the days after it, of every month of the
 *   four years. From the 1st to the 28th the start or end of a month, a quarter
 *   or a year is one fixed date, so today moves away from it or towards it by a
 *   day a day, and `{1_month_ago}` keeps its distance, as every month has those
 *   days. So the distance between two macros is at its smallest on the 1st or on
 *   the 28th. Any other change falls on the days asked: a period ends on the
 *   last day of a month and the next starts on a 1st, and a shorter month cuts
 *   `{1_month_ago}` or `{1_year_ago}` down only from the 29th to the 31st.
 * - The bound of a week beside a macro that follows the months needs every date
 *   on every weekday, 28 years. Such a pair must be reversed by more than a
 *   weekday can move it; one that is closer is not refused.
 * - An instant (`{now}`, `{2_hours_ago}`) moves through its day while a day
 *   macro beside it stands still, so the last moment of each day is asked too.
 */
function isReversedEveryDay(start: string, end: string, now: Date): boolean {
  const pair = `${start} ${end}`;
  const known = reversedEveryDay.get(pair);
  if (known !== undefined) return known;
  const macros = [start, end];
  const byMonth = macros.some((macro) => BY_MONTH.test(macro));
  const margin = byMonth && macros.some((macro) => WEEK_BOUND.test(macro)) ? WEEKDAY_SHIFT_DAYS : 0;
  const moments = macros.some((macro) => INSTANT.test(macro)) ? [0, DAY_MS - 1] : [0];
  const today = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
  let always = true;
  for (let day = 0; always && day < (byMonth ? LEAP_CYCLE_DAYS : 7); day++) {
    const first = today + day * DAY_MS;
    const date = new Date(first).getUTCDate();
    if (day >= 7 && date > 1 && date < 28) continue;
    always = moments.every((moment) => isReversedAt(start, end, new Date(first + moment), margin));
  }
  if (reversedEveryDay.size >= REMEMBERED_PAIRS) reversedEveryDay.clear();
  reversedEveryDay.set(pair, always);
  return always;
}

/**
 * Refuse the window from `start` to `end`, as the caller wrote them, when it is
 * the wrong way round. A bound that is no text is not judged.
 *
 * @param judged - The pairs of macros judged so far. One set for all windows of
 *   a list: a request's `timeDimensions`, or the filter of a balance.
 * @throws `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED`, the envelope of every
 *   `dateRange` that is not a window.
 */
export function assertWindowInOrder(start: unknown, end: unknown, judged: Set<string>): void {
  if (typeof start !== 'string' || typeof end !== 'string') return;
  const fromMacro = dateMacroOf(start);
  const toMacro = dateMacroOf(end);
  if (fromMacro !== undefined && toMacro !== undefined) {
    const pair = `${fromMacro} ${toMacro}`;
    if (judged.size >= JUDGED_PAIRS && !judged.has(pair)) return;
    judged.add(pair);
    const now = new Date();
    if (!isReversedAt(fromMacro, toMacro, now) || !isReversedEveryDay(fromMacro, toMacro, now)) return;
  } else if (!isReversed(start, end)) return;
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
  const judged = new Set<string>();
  for (const entry of timeDimensions as readonly ({ dateRange?: unknown } | null | undefined)[]) {
    const range = entry?.dateRange;
    if (Array.isArray(range) && range.length === 2) assertWindowInOrder(range[0], range[1], judged);
  }
}
