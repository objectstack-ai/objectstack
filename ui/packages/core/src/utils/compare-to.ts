/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  bucketKeyToCalendarRange,
  canonicalAstOperator,
  DATE_RANGE_PRESET_MACRO_WINDOWS,
  isDateRangePresetName,
  previousWindow,
  windowBoundMs,
  windowDays,
  type BucketGranularity,
} from '@objectstack/spec/browser-safe';
import { getDisplayTimeZone } from './date-display.js';
import { resolveDateMacros, resolvePeriodKeyTokens } from './date-macros.js';

/**
 * Period-over-period comparison config for dashboard widgets.
 *
 * Converged (objectstack#5011) onto the contract the analytics executor
 * already implements — `DatasetSelection.compareTo`, i.e. `DatasetCompareTo`
 * in `@objectstack/spec` (`contracts/analytics-service.ts`). This type is that
 * contract's thin projection, so the same widget key means the same thing on
 * the ADR-0021 dataset path and on this legacy inline object-provider path.
 *
 * - `kind: 'previousPeriod'` — the window just before the current one, by
 *   `previousWindow` (`@objectstack/spec/browser-safe`), the one statement of the rule
 *   the executor reads too: a window of whole calendar months (a month, a
 *   quarter, a year) steps back by that many months, any other window by its
 *   number of days. On the inline path the window is the one the filter's date
 *   bounds resolve to, so a hand-picked range compares with the range before it.
 * - `kind: 'previousYear'` — the same window one calendar year earlier. Date
 *   macros are re-resolved against a `now` shifted back one year (same week /
 *   month / quarter); a hand-picked range moves its own dates back one year
 *   (objectstack#46032). 29 February goes to 28 February either way, so the month
 *   stays February (objectstack#30197).
 * - `dimension` — OPTIONAL, and deliberately never read on this path. It names
 *   the dataset time dimension whose `dateRange` the EXECUTOR shifts. That
 *   resolution lives at the producer of the comparison so that every caller
 *   gets the same answer or the same loud error; a renderer that guessed a
 *   dimension would trade "loud error" for "quietly wrong window" — precisely
 *   the failure class this convergence exists to end.
 *
 * **Design note — a plain strict object, NOT a union** (objectstack#5011,
 * framework#5014). The retired shape was a three-branch union
 * (`'previousPeriod' | 'previousYear' | { offset }`); zod collapses a failed
 * union into a bare `Invalid input`, so the prescriptions written inside each
 * arm never reached the author. One strict object keeps the rejection specific.
 * It also leaves this renderer with exactly one contract to read — no second
 * de-facto dialect to be tolerant about (AGENTS.md #0.1).
 *
 * The `{ offset: '7d' | '1M' | '1y' }` arm went with the union: `{ offset: '1y' }`
 * IS `kind: 'previousYear'` (rewritten deterministically upstream), while
 * `'7d'` / `'1M'` have no faithful target — an author restates that window on
 * the widget's own `filter` and asks for `kind: 'previousPeriod'` (registered
 * semantic migration `dashboard-widget-compareto-offset`).
 */
export interface CompareToConfig {
  kind: 'previousPeriod' | 'previousYear';
  dimension?: string;
}

/**
 * The fields of the object a filter runs on, as its schema lists them. Only the
 * type of a date field is read: `$gt` with a bare day starts on the next day on a
 * `date` field, and on that day's first moment on a `datetime` one
 * (objectstack#46033). A field that is not listed is read as a `date` one.
 */
export type CompareToFields = Readonly<Record<string, { readonly type?: unknown } | undefined>>;

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD`, optionally with a time part: the shape the dashboard filter layer holds date values to. */
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** The UTC day an instant falls on. */
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** A `YYYY-MM-DD` day moved by `n` days. */
const addDays = (day: string, n: number): string => dayOf(Date.parse(day) + n * DAY_MS);

const isoOf = (ms: number): string => new Date(ms).toISOString();

const isBareDay = (text: string): boolean => text.length === 10;

/**
 * A resolved date bound as text: a bare day, or an instant. `undefined` for
 * anything else. A `date` field holds days, so an instant on it is the day it is
 * written on, as the server reads it.
 */
function boundText(value: unknown, type?: unknown): string | undefined {
  const text = value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString() : value;
  if (typeof text !== 'string' || !ISO_DATE_RE.test(text) || Number.isNaN(Date.parse(text))) return undefined;
  return type === 'date' ? text.slice(0, 10) : text;
}

/**
 * Whether an instant is the first moment of a day, the workspace's or UTC's. The
 * days are the server's: `windowDays` is the one rule both sides read.
 */
const opensDay = (instant: string): boolean => windowDays(instant, instant, getDisplayTimeZone()) !== undefined;

/** Read or rewrite the comparand of one comparison; `operator` is the canonical infix spelling (`>=`, `between`). */
type BoundVisitor = (field: string, operator: string, value: unknown) => unknown;

/** A plain object: a `Date` comparand, or any other instance, is a value. */
function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const infix = (operator: string): string => canonicalAstOperator(operator.replace(/^\$/, ''));

/**
 * Hand every comparison the WHOLE filter runs under to `visit`, and put back
 * what it answers. The three shapes a filter arrives in are walked: the
 * `$filter` object, the `{ field, operator, value }` rule list and the
 * `[field, operator, value]` array. Only conjunctive positions are read: a
 * window inside `$or` / `$not` is not the window the query runs in, so it stays
 * as written.
 */
function mapBounds(node: unknown, visit: BoundVisitor, path = ''): unknown {
  if (Array.isArray(node)) {
    const [head, operator] = node;
    if (typeof head !== 'string') return node.map((member) => mapRule(member, visit));
    if (/^and$/i.test(head)) return [head, ...node.slice(1).map((member) => mapBounds(member, visit))];
    if (typeof operator !== 'string' || node.length !== 3) return node;
    return [head, operator, visit(head, infix(operator), node[2])];
  }
  if (!isRecord(node)) return node;
  return Object.fromEntries(Object.entries(node).map(([key, value]) => {
    if (key === '$and' && Array.isArray(value)) return [key, value.map((member) => mapBounds(member, visit, path))];
    if (key.startsWith('$')) return [key, path ? visit(path, infix(key), value) : value];
    const field = path ? `${path}.${key}` : key;
    return [key, isRecord(value) ? mapBounds(value, visit, field) : visit(field, '=', value)];
  }));
}

/** One member of a filter list: a rule, or a filter of its own. */
function mapRule(member: unknown, visit: BoundVisitor): unknown {
  if (isRecord(member) && typeof member.field === 'string' && typeof member.operator === 'string') {
    return 'value' in member
      ? { ...member, value: visit(member.field, infix(member.operator), member.value) }
      : member;
  }
  return mapBounds(member, visit);
}

/** Both ends inclusive `YYYY-MM-DD` days, of the workspace unless they are said to be UTC's (`WindowDays`). */
interface DayWindow {
  start: string;
  end: string;
  utc?: true;
}

/** The window a comparison moves, and how its bounds are written: one can be a date word and the other a date. */
interface Period extends DayWindow {
  /** At least one bound is a date word. */
  words: boolean;
  /** At least one bound is a literal date. */
  dates: boolean;
}

/** The types of a field that holds a text: a date written in one (a code, a file name) is no window. */
const TEXT_TYPES: ReadonlySet<unknown> = new Set(['text', 'textarea', 'select', 'autonumber']);

/** The two ends a comparison can state, and whether the day it names is outside the window. */
const BOUND_OPERATORS: Record<string, { ends: ReadonlyArray<'start' | 'end'>; outside?: true }> = {
  '=': { ends: ['start', 'end'] },
  '>=': { ends: ['start'] },
  '>': { ends: ['start'], outside: true },
  '<=': { ends: ['end'] },
  '<': { ends: ['end'], outside: true },
  between: { ends: ['start', 'end'] },
};

const WHOLE_TOKEN_RE = /^\$?\{([a-zA-Z0-9_]+)\}$/;

/** The bare token a string is made of, or undefined when it is anything else. */
function wholeToken(value: unknown): string | undefined {
  return typeof value === 'string' ? value.match(WHOLE_TOKEN_RE)?.[1] : undefined;
}

/** Whether a comparand is a token, or a pair with one in it. */
const holdsToken = (value: unknown): boolean => (Array.isArray(value) ? value : [value]).some((bound) => wholeToken(bound) !== undefined);

/** A bound with its date word resolved. `{now}` is read as today. */
const resolveBound = (raw: unknown, now: Date): unknown => resolveDateMacros(wholeToken(raw) === 'now' ? '{today}' : raw, now);

/**
 * One bound as the first or last thing its window holds: a bare day, or an
 * instant. `undefined` when it names no date.
 */
function inclusiveBound(raw: unknown, end: 'start' | 'end', outside: boolean | undefined, type: unknown, now: Date): string | undefined {
  const text = boundText(resolveBound(raw, now), type);
  if (text === undefined || !outside) return text;
  if (isBareDay(text)) {
    if (end === 'end') return addDays(text, -1);
    return type === 'datetime' ? text : addDays(text, 1);
  }
  const ms = windowBoundMs(text, 'start');
  if (end === 'end') return isoOf(ms - 1);
  return opensDay(text) ? text : isoOf(ms + 1);
}

/** The inverse of {@link inclusiveBound}: `day` of a moved window, spelled the way `raw` spells its own bound. */
function spellBound(raw: unknown, end: 'start' | 'end', outside: boolean | undefined, day: string, utc: true | undefined, type: unknown, now: Date): string {
  const text = boundText(resolveBound(raw, now), type) ?? '';
  const zone = utc ? undefined : getDisplayTimeZone();
  // A bare day is read in the workspace's zone, so days of the UTC calendar are sent as instants.
  if (end === 'end') {
    const last = outside ? addDays(day, 1) : day;
    return utc ? isoOf(windowBoundMs(last, outside ? 'start' : 'end')) : last;
  }
  if (!outside) return utc ? isoOf(windowBoundMs(day, 'start')) : day;
  if (isBareDay(text) && !utc) return type === 'datetime' ? day : addDays(day, -1);
  return isoOf(windowBoundMs(day, 'start', zone) - (opensDay(text) ? 0 : 1));
}

/**
 * The windows a filter closes on both sides, by field; two on one field are
 * their intersection.
 *
 * `{current_iso_week}` is a period KEY, not a day: its field is listed with this
 * week's days and rewritten as the key of the week before.
 *
 * A window that opens partway through a day (`{24_hours_ago}`) has no number of
 * days to step back by, and is not listed.
 */
function closedWindows(filter: unknown, now: Date, fields?: CompareToFields): Map<string, Period> {
  const at = (bound: string, end: 'start' | 'end') => windowBoundMs(bound, end, getDisplayTimeZone());
  const found = new Map<string, { start?: string; end?: string; words: boolean; dates: boolean; whole: boolean }>();
  mapBounds(filter, (field, operator, value) => {
    const bound = BOUND_OPERATORS[operator];
    const type = fields?.[field]?.type;
    if (!bound || (TEXT_TYPES.has(type) && !holdsToken(value))) return value;
    const window = found.get(field) ?? { words: false, dates: false, whole: true };
    found.set(field, window);
    bound.ends.forEach((end, i) => {
      const pair = Array.isArray(value) && value.length === 2 ? value : [];
      const raw = operator === 'between' ? pair[i] : value;
      const token = wholeToken(raw);
      const text = token === 'current_iso_week'
        ? resolveDateMacros(`{current_week_${end}}`, now)
        : inclusiveBound(raw, end, bound.outside, type, now);
      if (text === undefined) {
        window.whole = false;
        return;
      }
      if (token) window.words = true;
      else window.dates = true;
      const other = window[end];
      if (other === undefined || (end === 'start' ? at(text, end) > at(other, end) : at(text, end) < at(other, end))) window[end] = text;
    });
    return value;
  });
  return new Map([...found].flatMap(([field, { start, end, words, dates, whole }]) => {
    const days = whole && start && end ? windowDays(start, end, getDisplayTimeZone()) : undefined;
    return days && days.start <= days.end ? [[field, { ...days, words, dates }] as const] : [];
  }));
}

/**
 * The windows a comparison moves, by field. Windows written with date words are
 * the period the widget shows, and a literal date beside them is a plain
 * condition. With no date word, one hand-picked window is the period; two on
 * different fields leave no way to tell which, so there is none.
 */
function comparedPeriods(filter: unknown, now: Date, fields?: CompareToFields): Map<string, Period> {
  const windows = closedWindows(filter, now, fields);
  const worded = new Map([...windows].filter(([, { words }]) => words));
  if (worded.size > 0) return worded;
  return windows.size === 1 ? windows : new Map();
}

/** `filter` with the window of every field in `periods` moved to its `earlier` one, and every date word resolved. */
function stepBack<T>(
  filter: T,
  periods: Map<string, DayWindow>,
  now: Date,
  fields?: CompareToFields,
  earlier: (window: DayWindow) => DayWindow | undefined = ({ start, end }) => previousWindow(start, end),
): T {
  const moved = mapBounds(filter, (field, operator, value) => {
    const period = periods.get(field);
    const bound = BOUND_OPERATORS[operator];
    const previous = period && earlier(period);
    if (!bound || !previous) return value;
    if (wholeToken(value) === 'current_iso_week') {
      // Thursday noon UTC is inside that ISO week on every zone's calendar.
      return resolvePeriodKeyTokens(value, new Date(Date.parse(previous.start) + 3.5 * DAY_MS));
    }
    const spell = (end: 'start' | 'end', raw: unknown) =>
      spellBound(raw, end, bound.outside, previous[end], period.utc, fields?.[field]?.type, now);
    if (operator === 'between') return [spell('start', undefined), spell('end', undefined)];
    return spell(bound.ends[0], value);
  });
  return resolveDateMacros(moved, now) as T;
}

/** `now` one calendar year earlier, its day clamped to the shifted month's length (29 February → 28). */
function yearBefore(now: Date): Date {
  // `new Date(2027, 1, 29)` is 1 March 2027, which would compare a February
  // window with March; the day is clamped to the shifted month's last day.
  const lastDayOfShiftedMonth = new Date(now.getFullYear() - 1, now.getMonth() + 1, 0).getDate();
  return new Date(
    now.getFullYear() - 1,
    now.getMonth(),
    Math.min(now.getDate(), lastDayOfShiftedMonth),
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
  );
}

/** The same day one calendar year earlier; 29 February, which that year does not have, is its 28th. */
const dayYearBefore = (day: string): string =>
  `${String(Number(day.slice(0, 4)) - 1).padStart(4, '0')}${day.slice(4).replace('-02-29', '-02-28')}`;

/** The same day one calendar year later; 29 February becomes 28. */
const dayYearAfter = (day: string): string =>
  `${String(Number(day.slice(0, 4)) + 1).padStart(4, '0')}${day.slice(4).replace('-02-29', '-02-28')}`;

const windowYearBefore = ({ start, end }: DayWindow): DayWindow =>
  ({ start: dayYearBefore(start), end: dayYearBefore(end) });

/**
 * `filter` one calendar year earlier: `periods` are its own windows, `compared`
 * those of the filter the comparison counts with (the same one, or the chart's).
 *
 * Date words are read a year earlier ({@link yearBefore}). A window with a
 * literal date in it holds still under that, so it is moved by its days. When
 * the compared period is hand-picked, a date word beside it is a plain
 * condition, and stays where `previousPeriod` leaves it: at `now`.
 */
function stepBackYear<T>(filter: T, periods: Map<string, Period>, compared: Map<string, Period>, now: Date, fields?: CompareToFields): T {
  const handPicked = compared.size > 0 && ![...compared.values()].some(({ words }) => words);
  const at = handPicked ? now : yearBefore(now);
  const byDays = new Map([...periods].filter(([, { dates }]) => dates || handPicked));
  // The period key too: the same ISO week of the shifted day, not this one.
  return resolvePeriodKeyTokens(stepBack(filter, byDays, at, fields, windowYearBefore), at);
}

/**
 * Whether a filter bounds a date field by a date a person picked, in any position:
 * inside `$or` and `$not` too. `$ne` bounds nothing, and a date written in a text
 * field is a text.
 */
function boundsPickedDate(node: unknown, fields?: CompareToFields, path = ''): boolean {
  const picks = (field: string, operator: string, value: unknown): boolean =>
    operator in BOUND_OPERATORS && !TEXT_TYPES.has(fields?.[field]?.type)
      && (Array.isArray(value) ? value : [value]).some((bound) => boundText(bound) !== undefined);
  if (Array.isArray(node)) {
    const [head, operator, value] = node;
    return typeof head === 'string' && typeof operator === 'string' && node.length === 3 && !/^(?:and|or)$/i.test(head)
      ? picks(head, infix(operator), value)
      : node.some((member) => typeof member === 'object' && boundsPickedDate(member, fields, path));
  }
  if (!isRecord(node)) return false;
  if (typeof node.field === 'string' && typeof node.operator === 'string') return picks(node.field, infix(node.operator), node.value);
  return Object.entries(node).some(([key, value]) => {
    if (/^\$(?:and|or|nor|not)$/.test(key)) return boundsPickedDate(value, fields, path);
    if (key.startsWith('$')) return path !== '' && picks(path, infix(key), value);
    const field = path ? `${path}.${key}` : key;
    return isRecord(value) ? boundsPickedDate(value, fields, field) : picks(field, '=', value);
  });
}

/** Whether two filters written from one source state the same conditions. */
const sameFilter = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Resolve a filter for a period-over-period comparison query. Dispatches on
 * `compareTo.kind` — the only discriminator the converged shape has:
 *
 * - `previousYear` — the same window one calendar year earlier
 *   ({@link stepBackYear}).
 * - `previousPeriod` — the window the filter states ({@link comparedPeriods}),
 *   replaced by the one `previousWindow` answers for it. Every other condition
 *   is kept.
 *
 * `undefined` when there is nothing to compare with. A `previousPeriod` has no
 * window to step back when the filter dates nothing, leaves one end open, opens
 * partway through a day, or states two hand-picked windows. A `previousYear` has
 * none when no condition of the filter moves with the year, or when the filter
 * closes no one window and bounds a date field by a hand-picked date: two such
 * windows, one with an open end, one inside `$or`. That date would stay where it
 * is, and records could be compared with themselves and read as "no change", so
 * the caller draws no comparison.
 *
 * `fields` are the fields of the object the filter runs on.
 */
export function shiftFilterByCompareTo<T = any>(
  filter: T,
  compareTo: CompareToConfig,
  now: Date = new Date(),
  fields?: CompareToFields,
): T | undefined {
  const periods = comparedPeriods(filter, now, fields);
  if (compareTo.kind === 'previousYear') {
    if (periods.size === 0 && boundsPickedDate(filter, fields)) return undefined;
    const shifted = stepBackYear(filter, periods, periods, now, fields);
    return sameFilter(shifted, resolvePeriodKeyTokens(resolveDateMacros(filter, now), now)) ? undefined : shifted;
  }
  return periods.size > 0 ? stepBack(filter, periods, now, fields) : undefined;
}

/**
 * A second filter read beside a compared one (an authored drill filter), for
 * the earlier period: a window in it that repeats the compared filter's own
 * period moves with it, every other condition stays. A date word is read as the
 * comparison read the filter's own.
 */
export function shiftRepeatedPeriod<T = any>(
  filter: T,
  comparedFilter: unknown,
  compareTo: CompareToConfig,
  now: Date = new Date(),
  fields?: CompareToFields,
): T {
  const compared = comparedPeriods(comparedFilter, now, fields);
  const repeated = new Map([...comparedPeriods(filter, now, fields)].filter(([field, { start, end, utc }]) => {
    const own = compared.get(field);
    return own?.start === start && own.end === end && own.utc === utc;
  }));
  return compareTo.kind === 'previousYear'
    ? stepBackYear(filter, repeated, compared, now, fields)
    : stepBack(filter, repeated, now, fields);
}

/** The calendar position of the bucket a day falls in: one more for each next bucket, whether or not it holds records. */
function bucketOrdinal(day: string, granularity: BucketGranularity): number {
  const days = Date.parse(day) / DAY_MS;
  if (granularity === 'day') return days;
  // 1970-01-01 was a Thursday, and an ISO week starts on Monday.
  if (granularity === 'week') return Math.floor((days + 3) / 7);
  const months = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
  return Math.floor(months / MONTHS_PER_BUCKET[granularity]);
}

/** The workspace's days the first and last moment of a window of UTC days fall on. */
function workspaceDays({ start, end }: DayWindow): DayWindow {
  const dayAt = (ms: number): string => resolveDateMacros('{today}', new Date(ms));
  return { start: dayAt(windowBoundMs(start, 'start')), end: dayAt(windowBoundMs(end, 'end')) };
}

const MONTHS_PER_BUCKET = { month: 1, quarter: 3, year: 12 } as const;

/** The key of the bucket at a position, as the server spells it: the inverse of {@link bucketOrdinal}. */
function bucketKeyAtOrdinal(ordinal: number, granularity: BucketGranularity): string {
  if (granularity === 'day') return dayOf(ordinal * DAY_MS);
  // Thursday noon UTC is inside that ISO week on every zone's calendar.
  if (granularity === 'week') return resolvePeriodKeyTokens('{current_iso_week}', new Date((ordinal * 7 + 0.5) * DAY_MS));
  const months = ordinal * MONTHS_PER_BUCKET[granularity];
  const year = String(Math.floor(months / 12)).padStart(4, '0');
  if (granularity === 'year') return year;
  return granularity === 'quarter' ? `${year}-Q${Math.floor((months % 12) / 3) + 1}`
    : `${year}-${String((months % 12) + 1).padStart(2, '0')}`;
}

/**
 * Which date group of the current period each group of the earlier one is drawn
 * beside, for a chart grouped by the date it compares by. Its groups are keyed by
 * their own days (`2026-02`), so one matched by its key would stand after the
 * current ones, as further months on the axis (objectstack#46033).
 *
 * The rule is the one the dataset executor lines a dataset chart up by
 * (`alignedCompareBucketKey` in `dataset-executor.ts`): the n-th bucket of the
 * earlier window goes with the n-th of the current one, counted on the calendar,
 * and a year before with the bucket of the same date a year on.
 *
 * Date words are read a year earlier, and a window of theirs can start on another
 * date there: this week, Monday 9 March 2026, was Monday 10 March 2025, and seven
 * days ago is a day off once a 29 February lies between. Its days and weeks go
 * n-th with n-th too, or days the comparison counted would have no place. A month
 * and longer go with the same month a year on in every case.
 *
 * The answer reads one earlier key: the key it goes with; `undefined` when the
 * current window has no such bucket (29 January beside February), and the group is
 * not drawn; `null` for a value that is no date bucket (the group without a date),
 * which keeps its own. The whole answer is `undefined` when `filter` closes no
 * compared window on `field`: its groups are the same in both periods.
 */
export function comparedBucketPairing(
  filter: unknown,
  compareTo: CompareToConfig,
  field: string,
  granularity: BucketGranularity,
  now: Date = new Date(),
  fields?: CompareToFields,
): ((earlierKey: unknown) => string | null | undefined) | undefined {
  const period = comparedPeriods(filter, now, fields).get(field);
  if (!period) return undefined;
  // A year earlier, the window the comparison is counted in is the one its query states.
  const shifted = compareTo.kind === 'previousYear'
    ? closedWindows(shiftFilterByCompareTo(filter, compareTo, now, fields), now, fields).get(field)
    : undefined;
  const moved = compareTo.kind === 'previousYear' ? windowYearBefore(period) : previousWindow(period.start, period.end);
  const before = shifted ?? (moved && { ...moved, utc: period.utc });
  if (!before) return undefined;
  // The groups are the days of the workspace, whatever calendar the window is written in.
  const window = period.utc ? workspaceDays(period) : period;
  const sameDates = compareTo.kind === 'previousYear'
    && (before.start === dayYearBefore(period.start) || (granularity !== 'day' && granularity !== 'week'));
  const first = bucketOrdinal(window.start, granularity);
  const last = bucketOrdinal(window.end, granularity);
  // Counted on the calendar the windows are written in: a UTC month can open in the
  // last hours of the workspace's month before.
  const steps = bucketOrdinal(period.start, granularity) - bucketOrdinal(before.start, granularity);
  return (earlierKey) => {
    const day = typeof earlierKey === 'string' ? bucketKeyToCalendarRange(earlierKey, granularity)?.start : undefined;
    if (day === undefined) return null;
    // The year after a leap year has no 29 February.
    if (sameDates && granularity === 'day' && day.endsWith('-02-29')) return undefined;
    const ordinal = sameDates
      ? bucketOrdinal(dayYearAfter(day), granularity)
      : bucketOrdinal(day, granularity) + steps;
    return ordinal < first || ordinal > last ? undefined : bucketKeyAtOrdinal(ordinal, granularity);
  };
}

/**
 * The `dashboard.trend.*` keys a comparison is named by, with their English
 * text, on every surface that draws one: a tile, a chart legend, a table column,
 * a report. "Previous", not "last": the window a person picked need not be the
 * current one.
 */
export const COMPARE_PERIOD_LABELS = {
  vsPreviousMonth: 'vs previous month',
  vsPreviousQuarter: 'vs previous quarter',
  vsPreviousYear: 'vs previous year',
  vsPreviousPeriod: 'vs previous period',
} as const;

export type ComparePeriodLabelKey = keyof typeof COMPARE_PERIOD_LABELS;

/**
 * The key naming what a comparison compares with. `dateRange` is the CURRENT
 * window as the wire carries it (`timeDimensions[].dateRange`): a preset name, or
 * two bounds, read by the rule the executor reads them by (`windowDays`).
 *
 * A `previousPeriod` is named by the calendar unit it stepped back by, and only
 * when the window is that unit: three months are a quarter from January, April,
 * July or October, twelve a year from January. Every other window reads
 * "previous period".
 */
export function comparePeriodLabelKey(
  compareTo: CompareToConfig,
  dateRange?: string | readonly [string, string],
  now: Date = new Date(),
): ComparePeriodLabelKey {
  if (compareTo.kind === 'previousYear') return 'vsPreviousYear';
  const range = isDateRangePresetName(dateRange)
    ? resolveDateMacros(DATE_RANGE_PRESET_MACRO_WINDOWS[dateRange], now)
    : dateRange;
  const [start, end] = Array.isArray(range) ? range.map((bound) => boundText(bound)) : [];
  const days = start && end ? windowDays(start, end, getDisplayTimeZone()) : undefined;
  if (!days) return 'vsPreviousPeriod';
  const months = previousWindow(days.start, days.end)?.months;
  const startMonth = Number(days.start.slice(5, 7)) - 1;
  if (months === 1) return 'vsPreviousMonth';
  if (months === 3 && startMonth % 3 === 0) return 'vsPreviousQuarter';
  if (months === 12 && startMonth === 0) return 'vsPreviousYear';
  return 'vsPreviousPeriod';
}

/**
 * {@link comparePeriodLabelKey} for the window {@link shiftFilterByCompareTo}
 * steps `filter` back from. A filter whose windows are different units reads
 * "previous period".
 */
export function compareToTrendLabelKey(
  compareTo: CompareToConfig,
  filter?: unknown,
  now: Date = new Date(),
  fields?: CompareToFields,
): ComparePeriodLabelKey {
  if (compareTo.kind === 'previousYear') return comparePeriodLabelKey(compareTo);
  const keys = new Set([...comparedPeriods(filter, now, fields).values()]
    .map(({ start, end }) => comparePeriodLabelKey(compareTo, [start, end])));
  return keys.size === 1 ? [...keys][0] : 'vsPreviousPeriod';
}
