/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The text a record form's date picker shows and reads (objectui#12622).
 *
 * The picker's text box is spelled in the DISPLAY locale (`useDisplayLocale()`,
 * the tag every date renderer formats with), not the machine's. The native
 * `<input type="date">` it replaces on the form path took its placeholder and
 * its digit order from the browser, so an English console showed a Chinese
 * machine's `年/月/日`.
 *
 * Both directions go through the native control's own value shapes, so the
 * value the form writes is unchanged:
 *
 *   - `date`: `YYYY-MM-DD` (what `toDateInputValue` hands in, and what
 *     `<input type="date">` emitted);
 *   - `datetime`: the display zone's wall clock `YYYY-MM-DDTHH:mm` (what
 *     `toDateTimeInputValue` hands in), which the caller turns back into an
 *     ISO instant with `fromDateTimeInputValue`, exactly as `DateTimeField`
 *     does for `datetime-local`.
 *
 * Formatting reads `Intl` with Latin digits (`numberingSystem: 'latn'`), so a
 * typed date is always read back by the digit groups it was shown with; the
 * ORDER of year, month and day, and the separators, are the locale's.
 */

import { isRealCalendarDate } from '@object-ui/core';

type DatePart = 'year' | 'month' | 'day';

/** A fixed day whose month, day and year are all distinct numbers. */
const PROBE = Date.UTC(2026, 10, 23, 13, 5);

const pad2 = (n: number) => String(n).padStart(2, '0');

function dateFormat(locale: string, withTime: boolean): Intl.DateTimeFormat {
  const options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'UTC',
    numberingSystem: 'latn',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : null),
  };
  // The display locale and nothing else (objectui#9909: no hard-coded tag on
  // a display path). A malformed tag is answered exactly as the read-only face
  // beside it answers it: `formatDate` hands `Intl` the same tag unguarded.
  return new Intl.DateTimeFormat(locale, options);
}

/** The order the locale writes year, month and day in. */
function dateOrder(locale: string): DatePart[] {
  return dateFormat(locale, false)
    .formatToParts(PROBE)
    .map((p) => p.type)
    .filter((t): t is DatePart => t === 'year' || t === 'month' || t === 'day');
}

function partsOf(text: string): { y: number; m: number; d: number; h: number; mi: number } | null {
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/);
  if (!m) return null;
  return { y: +m[1], m: +m[2], d: +m[3], h: m[4] ? +m[4] : 0, mi: m[5] ? +m[5] : 0 };
}

/**
 * The display text for a native-shaped value (`YYYY-MM-DD`, or
 * `YYYY-MM-DDTHH:mm` when `withTime`). `''` for an empty or unreadable value.
 */
export function formatLocaleDateText(value: string, locale: string, withTime: boolean): string {
  const p = partsOf(value);
  if (!p) return '';
  // The wall clock is formatted as a UTC instant in the UTC zone, so the text
  // is the value's own digits in every viewer's zone.
  return dateFormat(locale, withTime).format(Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi));
}

/**
 * The pattern the text box expects, for its placeholder: the locale's own
 * order and separators with `YYYY` / `MM` / `DD` (and `HH` / `mm`) in place of
 * the digits.
 */
export function localeDatePattern(locale: string, withTime: boolean): string {
  const tokens: Record<string, string> = { year: 'YYYY', month: 'MM', day: 'DD', hour: 'HH', minute: 'mm' };
  return dateFormat(locale, withTime)
    .formatToParts(PROBE)
    .map((part) => (part.type === 'dayPeriod' ? 'AM/PM' : tokens[part.type] ?? part.value))
    .join('');
}

/** The locale's own afternoon marker (`PM`, `下午`, …), lower-cased. */
function pmMarker(locale: string): string | undefined {
  const parts = new Intl.DateTimeFormat(dateFormat(locale, true).resolvedOptions().locale, {
    hour: 'numeric',
    hour12: true,
    timeZone: 'UTC',
  }).formatToParts(PROBE);
  return parts.find((p) => p.type === 'dayPeriod')?.value.toLowerCase();
}

/**
 * Reads what was typed into the text box.
 *
 * Returns `''` for blank text, the native-shaped value for a real day (and a
 * real clock time when `withTime`), and `null` for text that names no real
 * date. Accepted:
 *
 *   - the locale's own digit order, with any separators (`10/16/2026` in `en`,
 *     `2026/10/16` in `zh`, `16.10.2026` in `de`);
 *   - an ISO date `2026-10-16`, in every locale (a four-digit first group is
 *     read as the year);
 *   - a two-digit year, read in this century;
 *   - with `withTime`: an hour and minute after the date, 24-hour, or 12-hour
 *     with `AM` / `PM` or the locale's own afternoon marker. With no time, the
 *     time is midnight.
 */
export function parseLocaleDateText(text: string, locale: string, withTime: boolean): string | null {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const groups = trimmed.match(/\d+/g) ?? [];
  if (groups.length < 3) return null;

  const order: DatePart[] = (groups[0] ?? '').length === 4 ? ['year', 'month', 'day'] : dateOrder(locale);
  if (order.length !== 3) return null;
  const date: Record<DatePart, string> = { year: '', month: '', day: '' };
  order.forEach((part, i) => {
    date[part] = groups[i] ?? '';
  });
  if (date.year.length === 2) date.year = `20${date.year}`;
  if (date.year.length !== 4 || date.month.length > 2 || date.day.length > 2) return null;
  const day = `${date.year}-${pad2(Number(date.month))}-${pad2(Number(date.day))}`;
  if (!isRealCalendarDate(day)) return null;

  const rest = groups.slice(3);
  if (!withTime) return rest.length === 0 ? day : null;

  if (rest.length === 0) return `${day}T00:00`;
  const clock = readClock(rest, trimmed, locale);
  return clock ? `${day}T${pad2(clock.hour)}:${pad2(clock.minute)}` : null;
}

/**
 * The hour, minute and second named by the digit groups of a typed clock time
 * (`[hour, minute?, second?]`), 24-hour, or 12-hour with `AM` / `PM` or the
 * locale's own afternoon marker anywhere in `text`. `null` when they name no
 * clock time.
 */
function readClock(
  groups: string[],
  text: string,
  locale: string,
): { hour: number; minute: number; second?: number } | null {
  const [hourText = '', minuteText = '0', secondText] = groups;
  if (groups.length > 3 || hourText.length > 2 || minuteText.length > 2) return null;
  if (secondText !== undefined && secondText.length > 2) return null;
  let hour = Number(hourText);
  const minute = Number(minuteText);
  const second = secondText === undefined ? undefined : Number(secondText);
  const lower = text.toLowerCase();
  const marker = pmMarker(locale);
  const pm = /\bp\.?\s?m\.?/.test(lower) || (!!marker && lower.includes(marker));
  const am = /\ba\.?\s?m\.?/.test(lower);
  if (pm || am) {
    if (hour < 1 || hour > 12) return null;
    if (pm && hour < 12) hour += 12;
    if (am && hour === 12) hour = 0;
  }
  if (hour > 23 || minute > 59 || (second !== undefined && second > 59)) return null;
  return { hour, minute, second };
}

/** Arabic-Indic and extended Arabic-Indic digits, read as Latin ones. */
function latinDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) & 0xf));
}

/**
 * Reads what was typed into the `time` picker's text box (objectstack#40010).
 *
 * Returns `''` for blank text, `{ hour, minute, second? }` for a clock time,
 * and `null` for text that names none. Accepted, in every locale:
 *
 *   - the face the box shows (`2:30 pm`, `下午2:30`), digits in any script the
 *     locale writes them in;
 *   - an hour and minute with any separator, 24-hour or 12-hour with `AM` /
 *     `PM` or the locale's afternoon marker (`9:5` is `09:05`, `14.30` is
 *     `14:30`), with seconds after the minute;
 *   - an hour alone (`9`, `9 pm`), or three or four digits with no separator
 *     (`930`, `1430`).
 */
export function parseLocaleTimeText(
  text: string,
  locale: string,
): { hour: number; minute: number; second?: number } | '' | null {
  const trimmed = latinDigits(text).trim();
  if (!trimmed) return '';
  let groups = trimmed.match(/\d+/g) ?? [];
  if (groups.length === 0) return null;
  if (groups.length === 1 && (groups[0].length === 3 || groups[0].length === 4)) {
    const run = groups[0];
    groups = [run.slice(0, run.length - 2), run.slice(-2)];
  }
  return readClock(groups, trimmed, locale);
}

/**
 * The pattern the `time` picker's text box expects, for its placeholder and
 * its refusal: the locale's own clock with `h` / `mm` for the digits and its
 * own morning / afternoon markers (`h:mm am/pm` in `en`, `上午/下午h:mm` in
 * `zh`), the 12-hour clock the time face is written on.
 */
export function localeTimePattern(locale: string): string {
  const clock = (h: number) =>
    new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC', numberingSystem: 'latn' })
      .formatToParts(Date.UTC(2026, 0, 1, h, 5));
  const markers = [clock(9), clock(21)]
    .map((parts) => parts.find((p) => p.type === 'dayPeriod')?.value.toLowerCase())
    .filter((m): m is string => !!m);
  const tokens: Record<string, string> = { hour: 'h', minute: 'mm' };
  return clock(9)
    .map((part) => (part.type === 'dayPeriod' ? markers.join('/') : tokens[part.type] ?? part.value))
    .join('')
    // ICU writes a narrow no-break space before `AM`; the face is typed with a space.
    .replace(/[\u00a0\u202f]/g, ' ');
}

/**
 * The label of one hour (`0`-`23`) in the date-time picker's hour control:
 * the locale's own two-digit hour, on the same clock the text box shows
 * (`02 PM` in `en`, `14时` in `zh`, `14 Uhr` in `de`), with Latin digits.
 */
export function localeHourLabel(hour: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    timeZone: 'UTC',
    numberingSystem: 'latn',
  }).format(Date.UTC(2026, 0, 1, hour));
}

/**
 * The minutes the date-time picker's minute control offers: every `step`
 * minutes from `00`, plus `current` (a value's own minute, `00`-`59`) when it
 * is off that grid, so a stored `09:17` is shown and kept as it is. Two-digit
 * strings, ascending.
 */
export function minuteOptions(step: number, current?: string): string[] {
  const options: string[] = [];
  for (let m = 0; m < 60; m += step) options.push(pad2(m));
  if (current && /^\d{2}$/.test(current) && Number(current) < 60 && !options.includes(current)) {
    options.push(current);
    options.sort();
  }
  return options;
}

/** The local calendar day of `d` as `YYYY-MM-DD`. */
export function toLocalDay(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Local midnight of a `YYYY-MM-DD` day, for the calendar to select. */
export function fromLocalDay(day: string): Date | undefined {
  const p = partsOf(day.slice(0, 10));
  return p ? new Date(p.y, p.m - 1, p.d) : undefined;
}
