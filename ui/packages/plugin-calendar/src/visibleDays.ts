/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The days a calendar draws: the week arithmetic `CalendarView`'s three grids
 * lay themselves out with, and the visible range read off it.
 *
 * Its own module (objectui#12081) because two components read it: the grids,
 * and `ObjectCalendar`, which reports the visible range to a host that fetches
 * for it (`onVisibleRangeChange`). Keeping it out of `CalendarView.tsx` also
 * keeps that report alive under a test that replaces the `CalendarView`
 * module with a stub. Not re-exported from the package index.
 */

import {
  fromDisplayWallClock,
  isCalendarDay,
  toDisplayDate,
  toDisplayWallClock,
} from "@object-ui/core"
import type { WeekdayIndex } from "@object-ui/i18n"

/*
 * ── The two clocks of a calendar (objectstack#42896) ────────────────────────
 *
 * A GRID DAY is a `Date` at local midnight that names a calendar day: the cell
 * or column it draws, the date a calendar opens on, the day `onDateClick` and
 * `onNavigate` hand out. It is read with local getters and is never an instant.
 *
 * An EVENT's start or end is an instant, or a stored calendar day
 * (`isCalendarDay`). It is placed by what the page's clock reads for it, its
 * WALL CLOCK in the display zone, which is where the list cell and the detail
 * page show it too; the browser's own clock would put it on another row, and
 * near midnight in another day's cell.
 *
 * The helpers below meet the two on `toDisplayWallClock` readings: numbers in
 * which a day is always `DAY_MS` long, so nothing placed or moved with them is
 * bent by a daylight-saving change in either zone.
 */

/** One calendar day of a `toDisplayWallClock` reading. */
export const DAY_MS = 86_400_000

/** Midnight of the day a wall-clock reading falls on, as a reading. */
export function wallDay(wallClock: number): number {
  return Math.floor(wallClock / DAY_MS) * DAY_MS
}

/** Midnight of a grid day (see above), as a wall-clock reading. */
export function gridDayWall(day: Date): number {
  const wall = new Date(0)
  return wall.setUTCFullYear(day.getFullYear(), day.getMonth(), day.getDate())
}

/** `YYYY-MM-DD` of the day a wall-clock reading falls on: a `date` field's stored form. */
export function wallDayText(wallClock: number): string {
  return new Date(wallClock).toISOString().slice(0, 10)
}

/**
 * The instant a wall-clock reading placed on the grid is written as.
 *
 * `fromDisplayWallClock`, with one addition: it is never an instant of the day
 * before. Where the clocks go forward at midnight, that day has no 00:00 and
 * the platform's rule reads it an hour early, at 23:00 of the previous day; a
 * day clicked or dropped on is that day, so it is its first instant instead.
 */
export function instantOnGrid(wallClock: number, timeZone: string | undefined): Date {
  const at = fromDisplayWallClock(wallClock, timeZone)
  const missing = wallDay(wallClock) - toDisplayWallClock(at, timeZone)
  return missing > 0 ? new Date(at.getTime() + missing) : at
}

/**
 * An event's start or end moved by `days` calendar days, its time of day
 * untouched: a 10:00 event stays at 10:00 across a daylight-saving change, and
 * a stored calendar day stays one (objectui#11005).
 */
export function moveByCalendarDays(value: Date, days: number, timeZone: string | undefined): Date {
  const wall = toDisplayWallClock(value, timeZone) + days * DAY_MS
  if (isCalendarDay(value)) return toDisplayDate(wallDayText(wall))
  return days === 0 ? new Date(value) : instantOnGrid(wall, timeZone)
}

/**
 * How many days `date` lies after the start of its week, for a week that
 * starts on `weekStart` (objectui#11675): 0 on the first day, 6 on the last.
 */
function daysIntoWeek(date: Date, weekStart: WeekdayIndex): number {
  return (date.getDay() - weekStart + 7) % 7
}

/** `date` moved back, on the local calendar, to the first day of its week. */
export function getWeekStart(date: Date, weekStart: WeekdayIndex): Date {
  const d = new Date(date)
  d.setDate(d.getDate() - daysIntoWeek(d, weekStart))
  return d
}

export function getMonthDays(date: Date, weekStart: WeekdayIndex): Date[] {
  const year = date.getFullYear()
  const month = date.getMonth()
  const firstDay = new Date(year, month, 1)
  const lastDay = new Date(year, month + 1, 0)
  // The grid's first row opens on the week's first day, so the days of the
  // previous month before the 1st fill the row up to it.
  const leadingDays = daysIntoWeek(firstDay, weekStart)
  const days: Date[] = []

  // Add previous month days
  for (let i = leadingDays - 1; i >= 0; i--) {
    const prevDate = new Date(firstDay.getTime())
    prevDate.setDate(prevDate.getDate() - (i + 1))
    days.push(prevDate)
  }

  // Add current month days
  for (let i = 1; i <= lastDay.getDate(); i++) {
    days.push(new Date(year, month, i))
  }

  // Add next month days
  const remainingDays = 42 - days.length
  for (let i = 1; i <= remainingDays; i++) {
    const nextDate = new Date(lastDay.getTime())
    nextDate.setDate(nextDate.getDate() + i)
    days.push(nextDate)
  }

  return days
}

/** Local midnight of `date`'s day, moved by `days` calendar days (DST-safe). */
function localMidnight(date: Date, days = 0): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

/**
 * The days a calendar showing `date` in `view` draws, as a half-open range of
 * local midnights: `start` is the first day on screen and `end` the day after
 * the last (objectui#12081).
 *
 * Read off the SAME helpers the three grids draw with — `getMonthDays` for the
 * month grid (its leading and trailing days included), `getWeekStart` for the
 * week columns, the day itself for the day column — so the range a host fetches
 * for is the range drawn, under the locale's first day of the week.
 */
export function getVisibleDateRange(
  date: Date,
  view: "month" | "week" | "day",
  weekStart: WeekdayIndex,
): { start: Date; end: Date } {
  if (view === "month") {
    const days = getMonthDays(date, weekStart)
    return { start: localMidnight(days[0]), end: localMidnight(days[days.length - 1], 1) }
  }
  const start = localMidnight(view === "week" ? getWeekStart(date, weekStart) : date)
  return { start, end: localMidnight(start, view === "week" ? 7 : 1) }
}
