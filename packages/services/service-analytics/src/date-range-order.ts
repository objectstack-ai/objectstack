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
 *     answer says so. A pair with a token in it is not judged.
 *   - The service composes windows of its own: the shifted window of a
 *     comparison, a balance's drill bound beside a far day.
 */

import { analyticsDateRangeUnrecognizedError, utcInstantMs } from '@objectstack/core';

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

/**
 * Refuse a request one of whose explicit windows is the wrong way round. An
 * array that is no pair of texts is left to `explicitDateRangeWindow`.
 *
 * @throws `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED`, the envelope of every
 *   `dateRange` that is not a window.
 */
export function assertDateRangesInOrder(timeDimensions: readonly { dateRange?: unknown }[] | undefined): void {
  if (!Array.isArray(timeDimensions)) return;
  for (const entry of timeDimensions as readonly ({ dateRange?: unknown } | null | undefined)[]) {
    const range = entry?.dateRange;
    if (!Array.isArray(range) || range.length !== 2) continue;
    const [start, end] = range as unknown[];
    if (typeof start !== 'string' || typeof end !== 'string' || !isReversed(start, end)) continue;
    const err = analyticsDateRangeUnrecognizedError(range);
    err.message = `The date range is the wrong way round: it starts on ${start} and ends on ${end}. `
      + 'Put the earlier date first. For a single day, use that day as both the start and the end.';
    throw err;
  }
}
