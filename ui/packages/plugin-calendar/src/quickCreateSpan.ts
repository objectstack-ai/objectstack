/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The span a quick-create writes, and the line its dialog names it with
 * (objectstack#44737). A range dragged on the time grid is its own span; a day
 * clicked in the month grid names no time, so it takes the default one here.
 */

import { fieldStaticallyReadOnlyByHand } from '@object-ui/core';
import { DAY_MS, gridDayWall, instantOnGrid } from './visibleDays';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** The hour a day clicked starts at, on the page's clock. */
const DEFAULT_START_HOUR = 9;

/** How long an event created without a chosen end lasts. */
export const DEFAULT_EVENT_MS = HOUR_MS;

export interface QuickCreateSpan {
  start: Date;
  end: Date;
  /** The whole day, with the calendar's `allDayField` set. */
  allDay?: boolean;
}

/**
 * The span of a day clicked (`day` is a grid day): the whole day when the
 * record can be flagged all-day, otherwise 09:00 to 10:00 in the display zone.
 *
 * The whole day ends at 23:59 and not at the next midnight: the month grid
 * draws an event on the day its end falls on, so midnight would put it in two
 * cells. A `date` field written from either span holds the day itself.
 */
export function daySpan(day: Date, allDay: boolean, timeZone: string | undefined): QuickCreateSpan {
  const midnight = gridDayWall(day);
  if (allDay) {
    return {
      start: instantOnGrid(midnight, timeZone),
      end: instantOnGrid(midnight + DAY_MS - MINUTE_MS, timeZone),
      allDay: true,
    };
  }
  const start = instantOnGrid(midnight + DEFAULT_START_HOUR * HOUR_MS, timeZone);
  return { start, end: new Date(start.getTime() + DEFAULT_EVENT_MS) };
}

/**
 * Can the calendar's all-day field hold a quick-create's flag? Only a
 * true/false field that is not read-only takes it. With no field definitions
 * served there is nothing to judge it by, and the calendar's own binding is the
 * answer. Whether this person may write it is the caller's question.
 */
export function canFlagAllDay(
  allDayField: string | undefined,
  fields: ReadonlyMap<string, { type?: unknown; readonly?: unknown; uiReadonly?: unknown } | undefined>,
): boolean {
  if (!allDayField) return false;
  if (fields.size === 0) return true;
  const def = fields.get(allDayField);
  const holdsFlag = def?.type === 'boolean' || def?.type === 'toggle' || def?.type === 'checkbox';
  return holdsFlag && !fieldStaticallyReadOnlyByHand(def);
}

/**
 * The end a span writes. Every quick-create gesture stays inside one day, but
 * its end may be the next midnight or, an hour from a late row, past it. A
 * field that keeps only a day (`endIsDay`) would hold that next day and make the
 * record two days long, so it holds the day of the gesture, which the start is on.
 */
export function quickCreateEnd(span: QuickCreateSpan, endIsDay: boolean): Date {
  return endIsDay ? span.start : span.end;
}

/** Which of the two date fields hold a day only; `end` is undefined when the calendar binds no end field. */
export interface QuickCreateDateFields {
  startIsDay: boolean;
  endIsDay: boolean | undefined;
}

/**
 * The dialog's date line: what the record will hold, never more. A field that
 * keeps only a day is named without a time, and with no end field bound no end
 * is named. An end on another day than the start names that day. `onDay` words a
 * line that is one day and nothing else.
 */
export function quickCreateDateLine(
  span: QuickCreateSpan,
  fields: QuickCreateDateFields,
  locale: string,
  timeZone: string | undefined,
  words: { allDay: string; onDay: (date: string) => string },
): string {
  const dayOf = (at: Date) => at.toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone });
  const timeOf = (at: Date) => at.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', timeZone });
  const named = (at: Date, isDay: boolean) => (isDay ? dayOf(at) : `${dayOf(at)} · ${timeOf(at)}`);

  const { startIsDay, endIsDay } = fields;
  if (span.allDay) return `${dayOf(span.start)} · ${words.allDay}`;
  if (endIsDay === undefined) {
    return startIsDay ? words.onDay(dayOf(span.start)) : named(span.start, false);
  }
  if (startIsDay && endIsDay) return words.onDay(dayOf(span.start));
  const end = quickCreateEnd(span, endIsDay);
  if (!startIsDay && !endIsDay && dayOf(span.start) === dayOf(end)) return `${named(span.start, false)} – ${timeOf(end)}`;
  // Two dates do not fit on one line of the dialog: it breaks between them, never inside one.
  const whole = (text: string) => text.replace(/\s/g, '\u00a0');
  return `${whole(named(span.start, startIsDay))}\u00a0– ${whole(named(end, endIsDay))}`;
}
