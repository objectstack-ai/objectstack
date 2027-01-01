/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { PeriodKeyToken } from '@objectstack/spec/data';
import { getDisplayTimeZone } from './date-display.js';

export { withEmptyMacroPeriodsAsWritten } from './macro-periods.js';

/**
 * Resolve well-known relative-date placeholders inside a filter object so
 * both server-side aggregation and client-side `find()` calls see a real
 * ISO date string instead of a literal `{current_quarter_start}`.
 *
 * Supported tokens (case-sensitive, both `{token}` and `${token}` forms):
 *   - today / yesterday / tomorrow
 *   - now                        → current timestamp       (full ISO)
 *   - current_week_start / current_week_end
 *   - current_month_start / current_month_end
 *   - current_quarter_start / current_quarter_end
 *   - current_year_start / current_year_end
 *   - week_start / week_end / month_start / month_end /
 *     quarter_start / quarter_end / year_start / year_end
 *       (aliases for the matching `current_*` tokens)
 *   - last_week_start / last_week_end
 *   - last_month_start / last_month_end
 *   - last_quarter_start / last_quarter_end
 *   - last_year_start / last_year_end
 *   - next_week_start / next_week_end
 *   - next_month_start / next_month_end
 *   - next_quarter_start / next_quarter_end
 *   - next_year_start / next_year_end
 *
 * Parameterised tokens (match `N` as any positive integer):
 *   - {N_minutes_ago} / {N_minutes_from_now}       (returns full ISO timestamp)
 *   - {N_hours_ago}   / {N_hours_from_now}         (returns full ISO timestamp)
 *   - {N_days_ago}    / {N_days_from_now}
 *   - {N_weeks_ago}   / {N_weeks_from_now}
 *   - {N_months_ago}  / {N_months_from_now}
 *   - {N_years_ago}   / {N_years_from_now}
 *
 * The canonical grammar is also published as part of the platform contract at
 * `@objectstack/spec` → `DATE_MACRO_TOKENS` / `DATE_MACRO_PARAM_RE`. Every
 * fixed token there must resolve here; `date-macros.specTokens-30134.test.ts`
 * reads the spec list and fails on any token this resolver leaves unresolved.
 *
 * Walks any plain-object / array structure recursively. Non-string values
 * (and unknown tokens) are passed through untouched.
 *
 * Only a value that is ENTIRELY one placeholder resolves. A value that merely
 * contains one (`'from {today} on'`, `'range: {a}..{b}'`) is a literal and is
 * returned as written: that is the reading the spec declares
 * (`FILTER_TOKEN_WRAPPED_RE` in `@objectstack/spec/data`) and the server's
 * resolver applies, so a filter matches the same rows whichever side
 * resolves it.
 *
 * ## Which clock decides "today"
 *
 * The calendar tokens (`today`, the period bounds, `N_days` / `N_weeks` /
 * `N_months` / `N_years`) name a DAY, and the day is the one the workspace
 * zone is on: the display zone the host declared through
 * `setDisplayTimeZone` (`./date-display.ts`), which `LocalizationProvider`
 * fills from the served `localization.timezone`. That is the zone the server
 * resolves the same tokens in when a filter reaches it unresolved, so a view's
 * authored `{today}` and a reader's panel `{today}` name one day. One host
 * differs: a control plane that declares `viewerTimeZone` (objectstack#42495)
 * shows the viewer's zone, and the tokens resolved here follow it. With no zone
 * declared, the viewer's own clock decides.
 *
 * The instant tokens (`now`, `N_minutes`, `N_hours`) are not days: they stay
 * on `now` itself, in every zone.
 */
export function resolveDateMacros<T = any>(filter: T, now: Date = new Date()): T {
  if (filter == null) return filter;

  // Every calendar token below reads `today`, never `now`: a local Date on the
  // display zone's calendar day, at noon so no DST gap moves it off that day.
  const today = calendarDayIn(now, getDisplayTimeZone());

  const startOfDay = (d: Date) => {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x;
  };
  const isoDate = (d: Date) => {
    const x = startOfDay(d);
    const yyyy = x.getFullYear();
    const mm = String(x.getMonth() + 1).padStart(2, '0');
    const dd = String(x.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  };
  const startOfWeek = (d: Date) => {
    const x = startOfDay(d);
    const day = x.getDay(); // 0=Sun, 1=Mon, ...
    const diff = (day + 6) % 7; // distance back to Monday
    x.setDate(x.getDate() - diff);
    return x;
  };
  const startOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
  const startOfQuarter = (d: Date) => {
    const q = Math.floor(d.getMonth() / 3);
    return new Date(d.getFullYear(), q * 3, 1);
  };
  const startOfYear = (d: Date) => new Date(d.getFullYear(), 0, 1);
  const addMonths = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth() + n, 1);
  const addDays = (d: Date, n: number) => {
    const x = startOfDay(d);
    x.setDate(x.getDate() + n);
    return x;
  };
  const endOfMonth = (d: Date) => addDays(addMonths(startOfMonth(d), 1), -1);
  const endOfWeek = (d: Date) => addDays(startOfWeek(d), 6);
  const endOfQuarter = (d: Date) => addDays(addMonths(startOfQuarter(d), 3), -1);
  const endOfYear = (d: Date) => new Date(d.getFullYear(), 11, 31);

  const macros: Record<string, () => string> = {
    today: () => isoDate(today),
    yesterday: () => isoDate(addDays(today, -1)),
    tomorrow: () => isoDate(addDays(today, 1)),
    now: () => now.toISOString(),

    current_week_start: () => isoDate(startOfWeek(today)),
    current_week_end: () => isoDate(endOfWeek(today)),
    current_month_start: () => isoDate(startOfMonth(today)),
    current_month_end: () => isoDate(endOfMonth(today)),
    current_quarter_start: () => isoDate(startOfQuarter(today)),
    current_quarter_end: () => isoDate(endOfQuarter(today)),
    current_year_start: () => isoDate(startOfYear(today)),
    current_year_end: () => isoDate(endOfYear(today)),

    last_week_start: () => isoDate(addDays(startOfWeek(today), -7)),
    last_week_end: () => isoDate(addDays(startOfWeek(today), -1)),
    last_month_start: () => isoDate(addMonths(startOfMonth(today), -1)),
    last_month_end: () => isoDate(addDays(startOfMonth(today), -1)),
    last_quarter_start: () => isoDate(addMonths(startOfQuarter(today), -3)),
    last_quarter_end: () => isoDate(addDays(startOfQuarter(today), -1)),
    last_year_start: () => isoDate(new Date(today.getFullYear() - 1, 0, 1)),
    last_year_end: () => isoDate(new Date(today.getFullYear() - 1, 11, 31)),

    next_week_start: () => isoDate(addDays(startOfWeek(today), 7)),
    next_week_end: () => isoDate(addDays(startOfWeek(today), 13)),
    next_month_start: () => isoDate(addMonths(startOfMonth(today), 1)),
    next_month_end: () => isoDate(endOfMonth(addMonths(startOfMonth(today), 1))),
    next_quarter_start: () => isoDate(addMonths(startOfQuarter(today), 3)),
    next_quarter_end: () => isoDate(endOfQuarter(addMonths(startOfQuarter(today), 3))),
    next_year_start: () => isoDate(new Date(today.getFullYear() + 1, 0, 1)),
    next_year_end: () => isoDate(new Date(today.getFullYear() + 1, 11, 31)),
  };

  // Aliases: bare {week_start} etc. mean the current period.
  const aliases: Record<string, string> = {
    week_start: 'current_week_start',
    week_end: 'current_week_end',
    month_start: 'current_month_start',
    month_end: 'current_month_end',
    quarter_start: 'current_quarter_start',
    quarter_end: 'current_quarter_end',
    year_start: 'current_year_start',
    year_end: 'current_year_end',
  };
  for (const [from, to] of Object.entries(aliases)) {
    macros[from] = macros[to];
  }

  // Parameterised tokens: {N_days_ago}, {N_weeks_from_now}, {N_hours_ago}, ...
  const paramRe = /^(\d+)_(minutes?|hours?|days?|weeks?|months?|years?)_(ago|from_now)$/;
  const resolveParam = (tok: string): string | null => {
    const m = tok.match(paramRe);
    if (!m) return null;
    const n = parseInt(m[1], 10);
    if (!Number.isFinite(n)) return null;
    const sign = m[3] === 'ago' ? -1 : 1;
    const unit = m[2].replace(/s$/, '');
    if (unit === 'minute') {
      return new Date(now.getTime() + sign * n * 60 * 1000).toISOString();
    }
    if (unit === 'hour') {
      return new Date(now.getTime() + sign * n * 60 * 60 * 1000).toISOString();
    }
    if (unit === 'day') return isoDate(addDays(today, sign * n));
    if (unit === 'week') return isoDate(addDays(today, sign * n * 7));
    if (unit === 'month') {
      const x = new Date(today.getFullYear(), today.getMonth() + sign * n, today.getDate());
      return isoDate(x);
    }
    if (unit === 'year') {
      const x = new Date(today.getFullYear() + sign * n, today.getMonth(), today.getDate());
      return isoDate(x);
    }
    return null;
  };

  const walk = (value: any): any => {
    if (value == null) return value;
    if (typeof value === 'string') {
      // Only a WHOLE-string placeholder is a macro, as on the server
      // (`resolveFilterTokens` in `@objectstack/core`): a value that merely
      // contains one (`'from {today} on'`) is a literal and is left as
      // written, so one filter selects one row set on either side of the wire.
      const wholeMatch = value.match(/^\$?\{([a-zA-Z0-9_]+)\}$/);
      if (!wholeMatch) return value;
      const tok = wholeMatch[1];
      if (macros[tok]) return macros[tok]();
      return resolveParam(tok) ?? value;
    }
    if (Array.isArray(value)) return value.map(walk);
    // Only a PLAIN object (prototype `Object.prototype` or `null`) is walked;
    // any other object — a `Date` comparand above all — is returned as the
    // same instance rather than rebuilt from its own keys into `{}`
    // (objectui#10506).
    if (typeof value === 'object') {
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) return value;
      const out: Record<string, any> = {};
      for (const k of Object.keys(value)) out[k] = walk((value as any)[k]);
      return out;
    }
    return value;
  };

  return walk(filter) as T;
}

/**
 * Resolve the period-key placeholders inside a filter: the sibling vocabulary
 * of the date macros whose value is a KEY, not a day (`PERIOD_KEY_TOKENS` in
 * `@objectstack/spec/data`).
 *
 *   - `{current_iso_week}` → `2026-W47`, the ISO-8601 week of today
 *
 * "Today" is the workspace zone's calendar day, read exactly as the date
 * macros read it (see "Which clock decides today" above), so the key is the
 * one the server's resolver answers for the same instant in the same zone.
 *
 * Kept apart from {@link resolveDateMacros} on purpose: a caller of that
 * function treats whatever it resolved as a date (a date filter's
 * `isUsableDateString`, a calendar's `initialDate`), and a week key is not
 * one. Only a WHOLE-string placeholder (`{token}` or `${token}`) is resolved,
 * as on the server: a key embedded in a longer string is left as written.
 * Any other value, an unknown token included, passes through untouched.
 */
export function resolvePeriodKeyTokens<T = any>(filter: T, now: Date = new Date()): T {
  if (filter == null) return filter;
  const today = calendarDayIn(now, getDisplayTimeZone());
  // `satisfies` keeps the table exhaustive: a token added to the spec's list
  // without a resolver here fails to compile instead of passing through.
  const keys: Record<string, () => string> = {
    current_iso_week: () => isoWeekKey(today.getFullYear(), today.getMonth() + 1, today.getDate()),
  } satisfies Record<PeriodKeyToken, () => string>;

  const walk = (value: any): any => {
    if (value == null) return value;
    if (typeof value === 'string') {
      const m = value.match(/^\$?\{([a-zA-Z0-9_]+)\}$/);
      if (!m || !Object.prototype.hasOwnProperty.call(keys, m[1])) return value;
      return keys[m[1]]();
    }
    if (Array.isArray(value)) return value.map(walk);
    // Only a PLAIN object is walked; a `Date` or any other instance is a leaf.
    if (typeof value === 'object') {
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) return value;
      const out: Record<string, any> = {};
      for (const k of Object.keys(value)) out[k] = walk((value as any)[k]);
      return out;
    }
    return value;
  };

  return walk(filter) as T;
}

/**
 * The ISO-8601 week key (`YYYY-Www`) of a calendar day, `month` 1-12: weeks
 * start on Monday, week 1 is the week holding the year's first Thursday, and
 * the year is the ISO week-numbering year, the calendar year of that week's
 * Thursday (Friday 2027-01-01 is `2026-W53`). The year is spelled with four
 * digits.
 *
 * The same rule as `@objectstack/core`'s `bucketDateKey(value, 'week')`, the
 * label an analytics `week` bucket groups by. That package is not a
 * dependency here, so the rule is written twice, and one table of year-edge
 * days pins both copies: the `resolvePeriodKeyTokens` block of
 * `date-macros.test.ts` here, and the period-key block of
 * `filter-tokens.test.ts` in `@objectstack/core`.
 */
function isoWeekKey(year: number, month: number, day: number): string {
  // A UTC day built with `setUTCFullYear`, which keeps a year below 100 as
  // written (`Date.UTC` would read it as 19xx).
  const thursday = new Date(0);
  thursday.setUTCFullYear(year, month - 1, day);
  thursday.setUTCDate(thursday.getUTCDate() - ((thursday.getUTCDay() + 6) % 7) + 3);
  const isoYear = thursday.getUTCFullYear();
  const jan1 = new Date(0);
  jan1.setUTCFullYear(isoYear, 0, 1);
  const week = Math.floor((thursday.getTime() - jan1.getTime()) / 86_400_000 / 7) + 1;
  return `${String(isoYear).padStart(4, '0')}-W${String(week).padStart(2, '0')}`;
}

const dayPartsFormats = new Map<string, Intl.DateTimeFormat>();

/**
 * The calendar day `now` falls on in `timeZone`, as a local `Date` at noon of
 * that day, so the local getters the macros read answer that zone's year,
 * month and day. No zone: `now` itself, the viewer's own clock.
 */
function calendarDayIn(now: Date, timeZone: string | undefined): Date {
  if (!timeZone) return now;
  let format = dayPartsFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' });
    dayPartsFormats.set(timeZone, format);
  }
  const parts = format.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  return new Date(part('year'), part('month') - 1, part('day'), 12);
}
