// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `timeDimensions[].dateRange` — the ONE lowering of the closed date-range
 * preset vocabulary into a concrete window, and the ONE refusal for a string
 * outside it (#16322, the driver half of #16041).
 *
 * ## Why this lives here and not in a driver
 *
 * #16041 closed the string arm of `AnalyticsQuery.timeDimensions[].dateRange`
 * to `DATE_RANGE_PRESETS`. The drivers were then asked to align to that closed
 * contract "rather than each guessing" — and there is more than one of them:
 * `driver-memory`'s cube face resolves a window itself, and the SQL analytics
 * path (`@objectstack/service-analytics`' ObjectQL and native-SQL strategies)
 * lowers the same field into filter bounds and into raw SQL. A second
 * implementation is how the two backends came to answer the SAME bad input
 * with OPPOSITE wrong answers in the first place — memory matched every
 * `Date`-typed row, SQL read a bare string as a single ISO day, neither an
 * error. So the lowering is written ONCE, in the package all of them already
 * depend on, exactly like {@link resolveFilterToken} one file over.
 *
 * ⛔ The preset LIST is never hand-copied. {@link PRESET_WINDOW_TOKENS} is a
 * `Record<DateRangePreset, …>`, so a name added to or removed from
 * `DATE_RANGE_PRESETS` fails this package's own type-check, and
 * `analytics-date-range.test.ts` pins the key set against that module at run
 * time as well. `date-range-presets.ts`'s header records that the vocabulary
 * once existed in three drifting copies; a fourth in a driver would repeat it.
 *
 * ## Every boundary is a `{date-macro}` token, resolved by the one resolver
 *
 * The windows below are not calendar arithmetic — they are pairs of tokens
 * from the platform's one date-macro vocabulary, handed to
 * {@link resolveFilterToken}. Three things follow, and each is a defect this
 * file therefore cannot have:
 *
 *   - **One calendar.** The resolver anchors on the reference timezone's
 *     calendar day and does its arithmetic on a UTC proxy (#15825's two
 *     defects, both of which were a driver doing this itself).
 *   - **One answer per question.** `dateRange: 'this_month'` and a
 *     `{month_start}` filter token select the same boundary, because they ARE
 *     the same call.
 *   - **One migration.** A month-length clamp or a Monday-based week start
 *     fixed there is fixed here.
 *
 * The START token of every preset is the one `DATE_RANGE_PRESET_MACRO_WINDOWS`
 * already prescribes for it (pinned in the test), so the window a driver
 * resolves and the window the refusal message tells an author to write open at
 * the same instant.
 *
 * ## ⭐ The END is stated as the day the window STOPS BEFORE
 *
 * Half-open, and deliberately: the macro vocabulary's own documented shape is
 * `>= {current_year_start} AND < {next_year_start}`. Two adjacent windows that
 * both claim the boundary instant double-count a row stamped on it — the
 * #16179 defect, measured on `'today'`, which counted the first instant of
 * tomorrow.
 *
 * ⚠️ {@link ResolvedAnalyticsDateRange.endExclusive} is the flag that carries
 * that reading to the comparison, and every preset this module resolves sets
 * it: each of them ends at a day boundary the window must not contain
 * ⇒ `endExclusive: true`. The three ROLLING `last_N_days` presets are no
 * exception — they stop before TOMORROW begins, exactly as `today` does,
 * because the spec's `DATE_RANGE_PRESET_MACRO_WINDOWS` closes them on
 * `{today}` and this module must select the same EXTENT. The forward rolling
 * `next_30_days` stops before the 31st day ahead begins, for the same reason:
 * the spec closes it on the whole of `{30_days_from_now}`. An end at NOW would
 * drop the rest of today's rows (a datetime later today) that the spec's
 * window, the console's lowering and an author's `$between` all count.
 *
 * ⛔ And it is never `true` for a window a CALLER wrote out as an explicit
 * `[a, b]` array — that arm never reaches this file. `$lte` on a caller's
 * bound is the reading published since the analytics face existed (#16179);
 * this module resolves only the string arm, so the separation is structural.
 *
 * ⛔ A bare `YYYY-MM-DD` is never emitted as a bound from here. Both bounds are
 * rendered as INSTANTS through {@link zonedDateStartToUtcMs}, i.e. that zone's
 * midnight. A bare day would be widened by `nextUtcCalendarDay` and cut at UTC
 * midnight, undoing #16042 for every non-UTC caller — measured on
 * `Asia/Shanghai`, eight hours late. The failure is silent, which is why the
 * road is closed here rather than left to each caller.
 */

import {
  isDateRangePresetName,
  analyticsDateRangeRefusalMessage,
  type DateRangePreset,
} from '@objectstack/spec/data';
import type { LoweredDateRangeWindow } from './analytics-date-range-conformance.js';
import { bucketDateKey, nextUtcCalendarDay, utcInstantMs, zonedDateStartToUtcMs } from './datetime.js';
import { resolveFilterToken } from './filter-tokens.js';

/**
 * A resolved `dateRange` window: two instants, plus what the upper one means.
 *
 * `start` and `end` are ISO instants (`toISOString()`), never bare calendar
 * days — see the module header for why that road is closed on this path.
 */
export interface ResolvedAnalyticsDateRange {
  /** The first instant the window contains, inclusive. */
  readonly start: string;
  /** The upper bound; {@link endExclusive} says whether the window contains it. */
  readonly end: string;
  /**
   * Is `end` the first instant AFTER the window rather than its last instant?
   * `true` for every preset this module resolves — the three rolling ones
   * included, which stop before tomorrow begins. A caller's explicit `[a, b]`
   * window never comes here and keeps its inclusive reading at each face.
   */
  readonly endExclusive: boolean;
}

/**
 * The `{date-macro}` token pair each preset resolves to — `[start, endBefore]`
 * in the UNWRAPPED spelling {@link resolveFilterToken} takes.
 *
 * ⚠️ The end token names the day the window STOPS BEFORE, not its last day —
 * `this_week` ends at `next_week_start`, not at `week_end`, and the rolling
 * `last_N_days` family ends at `tomorrow`, not at `today`. That is why this
 * table states the ends itself instead of reading the spec's prescription
 * pair: `DATE_RANGE_PRESET_MACRO_WINDOWS` is written for `$between`, whose
 * bare-day upper bound is INCLUSIVE of that whole day, so its end names one
 * CALENDAR day earlier than the token here — for EVERY preset, with no
 * remainder. ⛔ A uniform offset is still not a derivable one: every boundary
 * here is a macro token the one resolver answers, so shifting the spec's day
 * by one would be calendar arithmetic performed in this file — the second
 * implementation the module header exists to refuse. ⛔ And it is a CALENDAR
 * day, never 86_400_000 ms: `Pacific/Chatham` ends DST on a Sunday, so
 * `this_week`'s own prescribed last day is 25 hours long there.
 *
 * The STARTS agree exactly, and the test pins BOTH halves — iterating the spec
 * table rather than counting presets in this sentence, which is how the count
 * here came to read "the eight period presets" and stayed there after `today`
 * and `yesterday` were corrected to close on their own last day (#17341).
 */
/**
 * A window bound: a macro token, or [#30076] a macro token RE-ANCHORED on the
 * day another token names.
 *
 * Two ends have no token of their own. `next_month` stops before the month
 * after next begins, and `next_quarter` before the quarter after next; the
 * period grammar stops at `next_`. The re-anchored form names that day without
 * calendar arithmetic here and without widening the token vocabulary: resolve
 * {@link from} as usual, then resolve {@link token} AGAIN with the reference
 * day moved into that day in the same zone (to its noon; see
 * {@link boundDayStart}). `{ token:
 * 'next_month_start', from: 'next_month_start' }` is "next month's start, as
 * seen from next month's start", which is the month after next. Every day in
 * the answer is still one the one resolver computed, so its month and quarter
 * rules, its Monday week and its timezone handling hold unchanged.
 */
type PresetWindowBound = string | { readonly token: string; readonly from: string };

const PRESET_WINDOW_TOKENS: Readonly<
  Record<DateRangePreset, readonly [start: string, endBefore: PresetWindowBound]>
> = {
  today:        ['today', 'tomorrow'],
  yesterday:    ['yesterday', 'today'],
  this_week:    ['week_start', 'next_week_start'],
  last_week:    ['last_week_start', 'week_start'],
  this_month:   ['month_start', 'next_month_start'],
  last_month:   ['last_month_start', 'month_start'],
  this_quarter: ['quarter_start', 'next_quarter_start'],
  last_quarter: ['last_quarter_start', 'quarter_start'],
  this_year:    ['year_start', 'next_year_start'],
  last_year:    ['last_year_start', 'year_start'],
  last_7_days:  ['7_days_ago', 'tomorrow'],
  last_30_days: ['30_days_ago', 'tomorrow'],
  last_90_days: ['90_days_ago', 'tomorrow'],
  next_month:   ['next_month_start', { token: 'next_month_start', from: 'next_month_start' }],
  next_quarter: ['next_quarter_start', { token: 'next_quarter_start', from: 'next_quarter_start' }],
  next_30_days: ['today', '31_days_from_now'],
};

/** Options every `dateRange` resolution reads. */
export interface AnalyticsDateRangeResolutionOptions {
  /** Reference instant. Defaults to `new Date()` at call time. */
  readonly now?: Date;
  /**
   * IANA reference timezone the window is anchored on — which calendar day
   * "today" is, and where that day BEGINS as an instant. An unset, `'UTC'` or
   * unknown zone degrades to UTC rather than throwing, matching
   * `calendarPartsInTzOrUtc`.
   */
  readonly timezone?: string;
}

/** That macro token's calendar day, then the instant it BEGINS in `timezone`. */
function tokenDayStart(token: string, now: Date, timezone?: string): string {
  return new Date(tokenDayStartMs(token, now, timezone)).toISOString();
}

function tokenDayStartMs(token: string, now: Date, timezone?: string): number {
  const day = resolveFilterToken(token, { now, timezone });
  // Every token in the table above is a calendar-day macro, so the resolver
  // answers `YYYY-MM-DD`. A non-string answer would mean the vocabulary moved
  // under this table, which the pin test catches long before a caller does.
  return zonedDateStartToUtcMs(String(day), timezone);
}

/** Twelve hours: from a day's first instant, always inside that same local day (a day is 23 to 25 hours). */
const HALF_DAY_MS = 12 * 60 * 60 * 1000;

/**
 * One bound's instant. A re-anchored bound resolves its `from` token first and
 * then its `token` with the reference instant moved to about noon of that day
 * in `timezone`, so the resolver reads the anchor day as "today".
 *
 * Noon rather than the day's first instant, so that the resolver stands well
 * inside the anchor day whatever the zone's clock does at its midnight. Read
 * from an instant on the day BEFORE, "next month seen from there" is the same
 * month again and the window comes out empty. Twelve hours in is safe in any
 * zone. This is only where the resolver stands, never a bound: both bounds are
 * still days the resolver named, rendered at their own day start.
 */
function boundDayStart(bound: PresetWindowBound, now: Date, timezone?: string): string {
  if (typeof bound === 'string') return tokenDayStart(bound, now, timezone);
  const anchor = new Date(tokenDayStartMs(bound.from, now, timezone) + HALF_DAY_MS);
  return tokenDayStart(bound.token, anchor, timezone);
}

/**
 * Lower one preset name to its window.
 *
 * @param preset - A member of `DATE_RANGE_PRESETS`.
 * @param options - Reference instant and timezone; see
 *   {@link AnalyticsDateRangeResolutionOptions}.
 */
export function resolveAnalyticsDateRangePreset(
  preset: DateRangePreset,
  options: AnalyticsDateRangeResolutionOptions = {},
): ResolvedAnalyticsDateRange {
  const now = options.now ?? new Date();
  const [startToken, endToken] = PRESET_WINDOW_TOKENS[preset];
  return {
    start: tokenDayStart(startToken, now, options.timezone),
    end: boundDayStart(endToken, now, options.timezone),
    endExclusive: true,
  };
}

/**
 * The ADR-0112 refusal every analytics face raises for a `dateRange` string
 * outside the closed vocabulary — `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED`.
 *
 * ONE constructor, called by `driver-memory`'s cube face and by both
 * `service-analytics` strategies, because "memory and SQL refuse identically"
 * is a property a shared conformance fixture can only hold if there is one
 * refusal to hold. The wording is the spec's
 * {@link analyticsDateRangeRefusalMessage} (the #5240 convention: one
 * condition, one wording), quoted rather than restated — asked for the
 * `'runtime'` ORIGIN, which is the one this constructor has.
 *
 * ⚠️ That argument is not decoration (#17598 item ②). Every refusal whose
 * MESSAGE leaves here is raised PAST the schema door, so the sentence the spec
 * used to return unconditionally — "Refused at the schema" — was false for
 * every one of them, and sent an author to inspect a parse call that never
 * ran. The origin is a parameter precisely so this call site states the truth
 * it alone knows; ⛔ it is never omitted and there is no default to omit it to.
 * TWO of the four callers keep the `.code`/`.status` and supply their OWN
 * message: the REST dataset door (`rest/src/analytics-selection-door.ts`),
 * which serves the schema's own prescription because its refusal IS the
 * schema's, and `driver-memory`'s face-side array arm
 * (`driver-memory/src/memory-analytics.ts`), which names what its own face
 * would otherwise have guessed. ⚠️ `service-analytics`' array arm
 * (`service-analytics/src/date-range-array-arm.ts`) was a third until #18232:
 * it overwrote the message on two grounds — a sentence that judged a bare
 * STRING, and "Refused at the schema" — that this parameter and
 * `describeRefusedDateRange` removed, so it now raises the sentence built here
 * unchanged. That sentence therefore leaves through this package's own string
 * resolver below AND through that arm, which are the callers the `'runtime'`
 * origin describes.
 *
 * ⚠️ The code is registered under `@objectstack/runtime` (the door that names
 * the wire vocabulary) and this package carries a recorded provenance waiver
 * in `error-code-ledger.zod.ts` — the shared-constructor shape, the same one
 * `UPDATE_ID_MISMATCH` records.
 *
 * Reachability: on EVERY REST analytics route a schema door parses
 * `timeDimensions` ahead of the reader. `POST /analytics/query` and
 * `/analytics/sql` parse the whole body; `POST /analytics/dataset/query` has
 * parsed its selection's shared members — `timeDimensions` included — since
 * PR #17548, and parses the WHOLE selection against
 * `DatasetSelectionSchema` since #17551
 * (`rest/src/analytics-selection-door.ts`, wired ahead of the executor). So every `dateRange` the union CAN refuse is refused there, with
 * the schema's own sentence, and this constructor contributes only its
 * `.code`/`.status` to that answer.
 *
 * ⛔ Which is narrower than "this never fires". The array arm is
 * `z.tuple([z.string(), z.string()])` — it judges arity and bound TYPE, never a
 * bound's VALUE — so the residue it cannot refuse, a two-string tuple with an
 * empty bound such as `['', '']`, passes every door and reaches this
 * constructor at each face (`date-range-array-arm.ts`, `memory-analytics.ts`) —
 * `memory-analytics.ts` then replaces the message and, since #18232,
 * `date-range-array-arm.ts` does not. What does hold on a REST route is about
 * the SENTENCE: each of the three callers a route can reach answers with the
 * sentence chosen for its own door — the schema's own prescription at the REST
 * door, `driver-memory`'s at that face, and the one built here at
 * `service-analytics`' — and a string that passed the preset enum cannot reach
 * the resolver's throw below.
 * This is also the answer for the IN-PROCESS caller past those doors —
 * `AnalyticsService.query`, `queryDataset` and the dataset executor behind it,
 * and a driver's cube face called directly.
 */
export function analyticsDateRangeUnrecognizedError(input: unknown): Error {
  const err = new Error(analyticsDateRangeRefusalMessage(input, 'runtime')) as Error & {
    code?: string;
    status?: number;
  };
  err.code = 'ANALYTICS_DATE_RANGE_UNRECOGNIZED';
  err.status = 400;
  return err;
}

/** A bare day starts at most this long before its UTC midnight (UTC+14), and after it (UTC-12). */
const EARLIEST_DAY_START_MS = 14 * 60 * 60 * 1000;
const LATEST_DAY_START_MS = 12 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * [#47076] Whether an explicit `[start, end]` window ends before it starts, so
 * that no moment can lie in it.
 *
 * - Two bare days are compared as days.
 * - Two instants are compared as times: the same evening written with two
 *   offsets is not reversed, whatever the texts say.
 * - A bare day beside an instant is a whole day of a calendar this rule is not
 *   told: which zone reads it depends on the column. It is reversed only when
 *   it is so in every zone.
 * - A bound that names neither (a `{date-macro}` token not expanded yet, a text
 *   that is no date) is not judged here.
 */
function isReversedDateRange(start: string, end: string): boolean {
  const from = utcInstantMs(start);
  const to = utcInstantMs(end);
  if (from === null || to === null) return false;
  const fromDay = nextUtcCalendarDay(start) !== null;
  const toDay = nextUtcCalendarDay(end) !== null;
  if (fromDay === toDay) return from > to;
  return fromDay ? from - EARLIEST_DAY_START_MS > to : from >= to + DAY_MS + LATEST_DAY_START_MS;
}

/**
 * [#47076] Refuse a caller's explicit window whose first bound is after its last.
 *
 * Such a window used to be answered: no rows where rows are counted, which
 * reads as "nothing happened", and believable wrong numbers where a balance is
 * taken at each end. ONE check and ONE sentence for `driver-memory`'s cube face
 * and every `service-analytics` face. A report shows the sentence to the person
 * who picked the days, so it names both as they were asked and says what to do.
 *
 * @throws `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED`, the envelope of every
 *   `dateRange` that is not a window.
 */
export function assertDateRangeOrder(start: string, end: string): void {
  if (!isReversedDateRange(start, end)) return;
  const err = analyticsDateRangeUnrecognizedError([start, end]);
  err.message = `The date range is the wrong way round: it starts on ${start} and ends on ${end}. `
    + 'Put the earlier date first. For a single day, use that day as both the start and the end.';
  throw err;
}

/**
 * Resolve the STRING arm of `dateRange` — a preset name to its window, and
 * anything else to the refusal.
 *
 * ⛔ The array arm never comes here: an explicit `[a, b]` is the CALLER's
 * window and keeps its published inclusive-upper reading (#16179).
 *
 * @throws the {@link analyticsDateRangeUnrecognizedError} envelope for a
 *   string outside `DATE_RANGE_PRESETS` — never a silent widening, which is
 *   the defect #16041 abolished at the contract and this closes at the faces.
 */
export function resolveAnalyticsDateRangeString(
  range: string,
  options: AnalyticsDateRangeResolutionOptions = {},
): ResolvedAnalyticsDateRange {
  if (!isDateRangePresetName(range)) throw analyticsDateRangeUnrecognizedError(range);
  return resolveAnalyticsDateRangePreset(range, options);
}

/**
 * [#17973] The calendar days a resolved window covers in `timezone`, as the
 * INCLUSIVE `[first, last]` pair.
 *
 * ⚠️ `endExclusive` is load-bearing: every preset reports the first instant
 * AFTER the window (`this_month` ends at the next month's start), so the last
 * day it covers is the one holding the instant before that bound. Reading that
 * bound as inclusive makes every preset one day too long.
 *
 * [#18245] ⭐ `timezone` decides WHICH calendar. The bounds are INSTANTS, and
 * every preset opens and closes at the reference zone's midnight
 * ({@link tokenDayStart}), so reading them on the UTC calendar moves a boundary
 * in opposite directions either side of the meridian. ⛔ That is a day-boundary
 * projection, not an off-by-one: no constant makes both sides right.
 *
 * A bare `YYYY-MM-DD` bound is a calendar day already and is carried on the
 * UTC proxy {@link zonedDateStartToUtcMs} yields for an unset zone.
 *
 * [#27272] Here, beside the lowering, for the reason the lowering is: the
 * analytics faces of `driver-memory` and `@objectstack/service-analytics` both
 * filter by it and cannot import each other.
 */
export function inclusiveCalendarDayWindow(
  window: LoweredDateRangeWindow,
  timezone?: string,
): [string, string] {
  const endMs = windowBoundMs(window.end);
  return [
    calendarDayOf(windowBoundMs(window.start), timezone),
    calendarDayOf(window.endExclusive ? endMs - 1 : endMs, timezone),
  ];
}

/**
 * [#27172] The bound pair a lowered `dateRange` window filters one column by —
 * the ONE spelling every analytics face shares (#27272: `driver-memory`'s cube
 * face, and service-analytics' two strategies, drill and draft preview).
 *
 * ADR-0053's one rule: a `datetime` column compares INSTANTS and a `date`
 * column compares CALENDAR DAYS in the reference zone.
 *
 * - A resolved preset (`endExclusive`) on a `date` column is the calendar days
 *   it covers in `timezone` ({@link inclusiveCalendarDayWindow}), as the
 *   inclusive `{ $gte, $lte }` day pair. Q3 is 2026-07-01 through 2026-09-30
 *   in any zone.
 * - A resolved preset on any other column stays the instant pair it resolved
 *   to, stopping before its end: `{ $gte, $lt }`.
 * - A caller's explicit `[a, b]` is handed back bound for bound, with its
 *   inclusive upper reading (#16179); each face gives a bare-day end its
 *   whole-day reading where the column needs one.
 *
 * ⛔ The preset's instants used to reach a `date` column as they are. A SQL
 * `date` column reads an instant by its leading UTC day, so east of UTC the
 * window slid one day early (#27172); `driver-memory` compared the instant to
 * the stored bare day as TEXT, so from UTC westward it dropped the first day
 * and counted the day after the last (#27272).
 *
 * @param dateColumn - Is the window's column declared `date`? A column whose
 *   type the caller cannot name answers `false` and keeps the instants.
 */
export function dateRangeWindowBounds(
  window: LoweredDateRangeWindow,
  timezone: string | undefined,
  dateColumn: boolean,
): Record<string, string> {
  if (!window.endExclusive) return { $gte: window.start, $lte: window.end };
  if (!dateColumn) return { $gte: window.start, $lt: window.end };
  const [first, last] = inclusiveCalendarDayWindow(window, timezone);
  return { $gte: first, $lte: last };
}

/** The epoch ms one window bound denotes: a bare day on its UTC proxy, else the instant. */
function windowBoundMs(bound: string): number {
  const ms = bound.length === 10 ? zonedDateStartToUtcMs(bound) : Date.parse(bound);
  if (Number.isNaN(ms)) {
    throw new TypeError(`[analytics-date-range] invalid date in a dateRange window: "${bound}"`);
  }
  return ms;
}

/** The calendar day the instant at `ms` falls on in `timezone`: {@link bucketDateKey} at `'day'`. */
function calendarDayOf(ms: number, timezone?: string): string {
  // `ms` is always a finite epoch {@link windowBoundMs} just checked, so the
  // labeller answers a key; `String` only narrows its `null` arm away.
  return String(bucketDateKey(ms, 'day', timezone));
}
