/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The business-time-zone shim `GanttView` renders through, in a module of its
 * own (objectui#10866).
 *
 * It moved out of `GanttView.tsx` unchanged, because `ObjectGantt` now asks it
 * too: a date-only day has to be handed to the view as the instant the shim
 * re-bases back onto that day (`readTaskDate` in `ObjectGantt.tsx`). The
 * `ObjectGantt` suites replace the `./GanttView` module with a probe
 * (`vi.mock('./GanttView', …)`), so an import of the shim from there is
 * undefined in each of them. `GanttView.tsx` re-exports `makeTzShift`, so its
 * existing import sites are unchanged.
 */

import { fromDisplayWallClock, toDisplayWallClock } from '@object-ui/core';

/**
 * The zone name that stands for the browser's own clock. `toDisplayWallClock`
 * and `fromDisplayWallClock` read an empty name as "no zone", the runtime's
 * local one; `undefined` would be their default parameter, the display zone.
 */
const BROWSER_CLOCK = '';

const DAY_MS = 86_400_000;

/** The canonical name of a zone; of the browser's own when none is given. Throws on a name that is no zone. */
const zoneName = (timeZone?: string): string =>
  new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;

/** A chart's calendar as the browser's clock can draw it; see {@link makeTzShift}. */
export interface TzShift {
  /** The chart's zone IS the browser's (or none was named): nothing is shifted. */
  readonly identity: boolean;
  /** A real instant, as the display `Date` whose LOCAL clock reads the chart zone's. */
  readonly to: (d: Date) => Date;
  /** A display `Date`, as the real instant at which the chart zone's clock reads it. */
  readonly from: (d: Date) => Date;
  /** `to` of the current instant. */
  readonly now: () => Date;
}

/**
 * "Shifted clock" for a chart drawn in a zone that is not the browser's:
 * translate real instants into a display space where the browser's local clock
 * reads the CHART zone's wall time. All existing local-clock logic — shift
 * bands, day columns, snapping, the today line, date labels — then renders
 * that zone correctly for every viewer. `from` translates an emitted date
 * back into the real instant, which is what a `datetime` field persists.
 *
 * Both go through the wall clock itself, `toDisplayWallClock` and
 * `fromDisplayWallClock` (`@object-ui/core`), the pair the forms and the
 * calendar write with, so a time dropped here and the same time typed in a
 * form are one instant (objectstack#43017). They used to add and subtract the
 * difference of the two zones' offsets read at the date they were handed,
 * which was an hour off for hours on either side of a clock change of either
 * zone: 10:00 dropped across one was stored as 9:00.
 *
 * They undo each other except where a clock has no single answer. An hour the
 * chart's zone repeats is one display time for two instants, and `from` names
 * one of them, by the platform's rule. An hour the BROWSER's zone skips cannot
 * be drawn on its clock, and is drawn an hour on. A display midnight the
 * chart's zone skips is that day's first instant, never an hour of the day
 * before.
 *
 * A date-only value is a calendar day, not an instant (objectui#10866), so
 * `ObjectGantt` does not round-trip it: it hands the view the instant
 * {@link invertTo} finds for the day's local midnight, and writes a dropped
 * `date` field as the day of the display date {@link invertFrom} recovers,
 * never as an instant (`readTaskDate`, `toStoredDateValue`).
 */
export function makeTzShift(timeZone?: string): TzShift {
  const identity: TzShift = { identity: true, to: (d) => d, from: (d) => d, now: () => new Date() };
  if (!timeZone) return identity;
  let named: string;
  try {
    named = zoneName(timeZone);
  } catch {
    console.warn(`[GanttView] invalid timeZone "${timeZone}" — falling back to the browser zone`);
    return identity;
  }
  // Judged by NAME, not by whether the two clocks agree today: London and UTC
  // do in December, and a July bar would be drawn an hour off.
  if (named === zoneName()) return identity;
  const to = (d: Date) => fromDisplayWallClock(toDisplayWallClock(d, timeZone), BROWSER_CLOCK);
  const from = (d: Date) => {
    const wall = toDisplayWallClock(d, BROWSER_CLOCK);
    const at = fromDisplayWallClock(wall, timeZone);
    const missing = Math.floor(wall / DAY_MS) * DAY_MS - toDisplayWallClock(at, timeZone);
    return missing > 0 ? new Date(at.getTime() + missing) : at;
  };
  return { identity: false, to, from, now: () => to(new Date()) };
}

/** Tasks as a chart in `shift`'s zone draws them: every date through `to`. */
export function shiftTasks<
  T extends { start: Date; end: Date; baselineStart?: Date; baselineEnd?: Date },
>(tasks: T[], shift: TzShift): T[] {
  if (shift.identity) return tasks;
  return tasks.map((tk) => ({
    ...tk,
    start: shift.to(tk.start),
    end: shift.to(tk.end),
    baselineStart: tk.baselineStart ? shift.to(tk.baselineStart) : tk.baselineStart,
    baselineEnd: tk.baselineEnd ? shift.to(tk.baselineEnd) : tk.baselineEnd,
  }));
}

/** The part of a shim the two inverses below read. */
type Shim = Pick<TzShift, 'identity' | 'to' | 'from'>;

const HALF_HOUR_MS = 30 * 60_000;

/**
 * Solve `f(x) = target` for one direction of a shim, exactly (objectui#10866).
 *
 * Each direction is `f(x) = x + offset(x)`, where `offset` is the difference
 * of the two zones' offsets read AT `x`, so it steps only at a DST change of
 * either zone. The first guess is the round trip's own step,
 * `target - offset(target)`: exact everywhere except near such a change,
 * where `offset(x)` differs from `offset(target)` and the guess misses by the
 * step, typically an hour. So every value `offset` takes within three hours of
 * the guess is tried, and each `x = target - value` is kept when `f` maps it
 * EXACTLY onto `target`.
 *
 * `f` can map two instants an hour apart onto one target (a step up), or none
 * (the target falls in the hour a step skips). `prefer` picks among two:
 * `'any'` takes the first guess when it is exact, `'earliest'` and `'latest'`
 * the one they name. With none, the candidate `f` maps soonest after `target` is taken: `target` moved
 * on by the step, where the target opens the skipped hour.
 */
function solveShim(f: (d: Date) => Date, target: Date, prefer: 'any' | 'earliest' | 'latest'): Date {
  const t = target.getTime();
  const seen = new Map<number, number>();
  const at = (x: number): number => {
    let y = seen.get(x);
    if (y === undefined) {
      y = f(new Date(x)).getTime();
      seen.set(x, y);
    }
    return y;
  };
  const guess = t - (at(t) - t);
  if (prefer === 'any' && at(guess) === t) return new Date(guess);
  const candidates = new Set<number>([guess]);
  for (let k = -6; k <= 6; k++) {
    const x = guess + k * HALF_HOUR_MS;
    candidates.add(t - (at(x) - x));
  }
  const exact = [...candidates].filter((x) => at(x) === t).sort((a, b) => a - b);
  if (exact.length > 0) return new Date(prefer === 'latest' ? exact[exact.length - 1] : exact[0]);
  const after = [...candidates].filter((x) => at(x) > t).sort((a, b) => at(a) - at(b));
  return new Date(after.length > 0 ? after[0] : guess);
}

/**
 * The instant a shim's `to` maps EXACTLY onto `display`: how `ObjectGantt`
 * hands `GanttView` a date-only day, so the bar is drawn from that day's local
 * midnight in the view's display space on a DST day too (objectui#10866). When
 * `to` maps no instant onto that midnight (for example, the chart zone's
 * clocks change at 00:00 that day), an instant it maps a step later, 01:00 of
 * that day for an hour's step. The identity shim hands `display` back.
 */
export function invertTo(shift: Shim, display: Date): Date {
  return shift.identity ? display : solveShim(shift.to, display, 'any');
}

/**
 * The display-space `Date` a shim's `from` was handed, recovered EXACTLY from
 * the instant it returned: how `ObjectGantt` reads the day a `date` field was
 * dropped on (objectui#10866). Where the chart zone's clocks skip a midnight,
 * `from` maps that midnight and the hour after it onto one instant, and `edge`
 * says which was meant: a START takes the later, still on the day that begins
 * there, and an END the earlier, the midnight the day before runs to.
 * The identity shim hands `instant` back.
 */
export function invertFrom(shift: Shim, instant: Date, edge: 'start' | 'end' = 'start'): Date {
  return shift.identity ? instant : solveShim(shift.from, instant, edge === 'end' ? 'earliest' : 'latest');
}
