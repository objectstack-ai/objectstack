// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Timezone-aware calendar utilities (ADR-0053 Phase 2).
 *
 * The one primitive everything else builds on is `calendarPartsInTz`: the
 * year/month/day an instant falls on *as seen in a reference timezone*. It uses
 * `Intl.DateTimeFormat().formatToParts()` so DST transitions are handled by the
 * platform's tz database — never hand-rolled offset math, which is the classic
 * source of off-by-one-hour bucket errors.
 *
 * Everything here lives in `@objectstack/spec/data` and is re-exported below: the
 * bucket keys and their ranges, which the ObjectQL aggregation engine, the
 * analytics service and the Console read, and the primitives under them.
 */

/**
 * [ADR-0157 D11, open point 3] The wall-clock → instant pair and its parts
 * type live in `@objectstack/spec/data` (`wall-clock.ts`) — the platform's one
 * daylight-saving rule, moved below `@objectstack/formula` so the working-day
 * formula functions read the same rule as everything here, as
 * `nextUtcCalendarDay` moved before it. Re-exported so this package's
 * published surface and every import site are unchanged.
 */
export { wallClockToUtcMs, zonedWallClockToUtcMs } from '@objectstack/spec/data';
export type { WallClockParts } from '@objectstack/spec/data';

/**
 * [ADR-0053 D-D1 item 17] Which calendar day an instant falls on in a zone, and
 * the instant a day starts at there, live in `@objectstack/spec/data`
 * (`day-start.ts`), beside the shared filter lowering that anchors a bare day
 * with them. Re-exported so this package's published surface is unchanged.
 */
export { calendarPartsInTz, calendarPartsInTzOrUtc, zonedDateStartToUtcMs } from '@objectstack/spec/data';
export type { CalendarParts } from '@objectstack/spec/data';

/**
 * Calendar-day bound semantics (ADR-0053 D-D) now live in `@objectstack/spec`,
 * beside the date-macro vocabulary they give meaning to — the fifth consumer
 * (`@objectstack/formula`'s RLS write-side `check` evaluator) cannot depend on
 * this package, and a second copy of the rule is exactly the divergence #3777
 * catalogued.
 *
 * Re-exported here so the published `@objectstack/core` surface is unchanged
 * for the drivers and analytics strategies that already import it from here.
 * [#20600] `UNBOUNDED_ABOVE`, its type `UnboundedAbove` and the guard
 * `isUnboundedAbove` travel with the helper: the constant is the helper's answer
 * for `9999-12-31`, and every caller of one narrows it with the guard.
 */
export { nextUtcCalendarDay, utcInstantMs, UNBOUNDED_ABOVE, isUnboundedAbove } from '@objectstack/spec/data';
export type { UnboundedAbove } from '@objectstack/spec/data';

/**
 * The canonical date-bucket keys and their calendar spans live in
 * `@objectstack/spec/data` (`date-bucket.ts`), where the Console can read them
 * too. Re-exported so this package's published surface is unchanged.
 */
export {
  BUCKET_GRANULARITIES,
  bucketDateKey,
  bucketKeyToCalendarRange,
  isBucketGranularity,
} from '@objectstack/spec/data';
export type { BucketGranularity } from '@objectstack/spec/data';
