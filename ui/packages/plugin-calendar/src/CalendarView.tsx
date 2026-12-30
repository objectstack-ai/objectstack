/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

"use client"

import * as React from "react"
import { ChevronLeftIcon, ChevronRightIcon, CalendarIcon, PlusIcon } from "lucide-react"
import { 
  cn, 
  Button, 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue,
  Calendar,
  Popover,
  PopoverContent,
  PopoverTrigger
} from "@object-ui/components"
import {
  getDisplayTimeZone,
  isCalendarDay,
  subscribeDisplayTimeZone,
  toDisplayDay,
  toDisplayWallClock,
} from "@object-ui/core"
import { createSafeTranslation, firstDayOfWeek, useDisplayLocale, type WeekdayIndex } from "@object-ui/i18n"
import { DAY_MS, getMonthDays, getWeekStart, gridDayWall, instantOnGrid, moveByCalendarDays, wallDay } from "./visibleDays"
import { DEFAULT_EVENT_MS } from "./quickCreateSpan"
import { isTailwindColorToken } from "./eventColorToken"
import { eventTextClass } from "./eventTextColor"

const DEFAULT_EVENT_COLOR = "bg-blue-100 text-blue-900 border border-blue-200"
const STABLE_DEFAULT_DATE = new Date()

/**
 * The display zone, drawing again when the host declares another one. Events
 * are placed, dragged and labelled on its clock, the one the list cell and the
 * detail page show the same values on (objectstack#42896); `undefined` is the
 * viewer's own zone.
 */
function useDisplayTimeZone(): string | undefined {
  return React.useSyncExternalStore(subscribeDisplayTimeZone, getDisplayTimeZone, getDisplayTimeZone)
}

// The tint of each palette family an author can declare on an option
// (`SelectOption.color`, the families `getBadgeColorClasses` in
// `@object-ui/fields` knows). Soft tinted backgrounds (`bg-*-100`) with
// darker readable text (`text-*-900`) keep the calendar visually quiet.
const FAMILY_EVENT_COLORS: Readonly<Record<string, string>> = {
  gray: "bg-gray-100 text-gray-900 border border-gray-200",
  red: "bg-red-100 text-red-900 border border-red-200",
  orange: "bg-orange-100 text-orange-900 border border-orange-200",
  yellow: "bg-yellow-100 text-yellow-900 border border-yellow-200",
  green: "bg-green-100 text-green-900 border border-green-200",
  blue: DEFAULT_EVENT_COLOR,
  indigo: "bg-indigo-100 text-indigo-900 border border-indigo-200",
  purple: "bg-purple-100 text-purple-900 border border-purple-200",
  pink: "bg-pink-100 text-pink-900 border border-pink-200",
}

// Colour literals painted as direct values via inline style: hex (#abc,
// #abcd, #aabbcc, #aabbccdd) and the rgb() / hsl() functions (with their `a` forms),
// the literals `colorField`'s ladder hands on (objectstack#36882, S5).
const HEX_COLOR_RE = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const COLOR_FUNCTION_RE = /^(rgb|hsl)a?\(.*\)$/i

/**
 * Resolve a raw `event.color` value into a Tailwind class string.
 *
 * - `#aabbcc`, `#abc`, `rgb(…)` and `hsl(…)` are returned as-is (rendered via
 *   inline style), with the text class that can be read on them.
 * - Strings that already look like Tailwind utilities (e.g. `bg-blue-500
 *   text-white`) pass through unchanged.
 * - A palette family name (`green`, `red`, …) — the colour an author declares
 *   on an option — paints that family's tint.
 * - Anything else (e.g. a category label like `"email"` that no option
 *   colours) and `undefined` / `null` / empty → `DEFAULT_EVENT_COLOR`.
 *
 * No colour is derived from a value: an event is coloured if and only if a
 * colour was declared for it (objectstack#36882, ruled option A).
 */
function resolveEventColor(raw: string | undefined | null): { className: string; inlineColor?: string } {
  if (!raw) return { className: DEFAULT_EVENT_COLOR }
  if (HEX_COLOR_RE.test(raw) || COLOR_FUNCTION_RE.test(raw)) return { className: eventTextClass(raw), inlineColor: raw }
  if (isTailwindColorToken(raw)) return { className: raw }
  const family = Object.prototype.hasOwnProperty.call(FAMILY_EVENT_COLORS, raw)
    ? FAMILY_EVENT_COLORS[raw]
    : undefined
  return { className: family ?? DEFAULT_EVENT_COLOR }
}

// Default English translations for fallback when I18nProvider is not available
const DEFAULT_TRANSLATIONS: Record<string, string> = {
  'calendar.today': 'Today',
  'calendar.month': 'Month',
  'calendar.week': 'Week',
  'calendar.day': 'Day',
  'calendar.newEvent': 'New event',
  'calendar.moreEvents': '+{{count}} more',
  'calendar.allDay': 'All Day',
  // Accessible names. These are the ONLY names the two landmarks below have,
  // so a pack that cannot reach them leaves a screen-reader user on a
  // translated console hearing English (objectui#10104).
  'calendar.a11y.region': 'Calendar',
  'calendar.a11y.grid': 'Calendar grid',
  'calendar.a11y.goToToday': 'Go to today',
  'calendar.a11y.previousPeriod': 'Previous period',
  'calendar.a11y.nextPeriod': 'Next period',
  'calendar.a11y.currentDate': 'Current date: {{date}}',
  'calendar.a11y.dayCell': '{{date}}, {{count}} events',
  'calendar.a11y.resizeEventEnd': 'Resize event end',
  'calendar.a11y.resizeEventEndHint': 'Drag to change end date',
  'calendar.a11y.resizeStart': 'Resize start',
  'calendar.a11y.resizeEnd': 'Resize end',
}

/**
 * Safe wrapper for useObjectTranslation that falls back to English defaults
 * when I18nProvider is not available (e.g., standalone usage outside console).
 *
 * Delegates to `@object-ui/i18n`'s `createSafeTranslation`; the local copy this
 * replaced wrapped the hook in try/catch (rules-of-hooks, objectui#2879).
 */
const useCalendarTranslation = createSafeTranslation(DEFAULT_TRANSLATIONS, 'calendar.today')

/**
 * The `CalendarView` component's RUNTIME event: what the React component
 * receives on its `events` prop, already parsed — `start` / `end` are real
 * `Date` objects, and `id` may be the numeric key a data source returned.
 *
 * Renamed from `CalendarEvent` in objectui#5044, following the objectui#4650
 * precedent (`ObjectCalendarProps` -> `ObjectCalendarComponentProps`).
 * `@object-ui/types` owns `CalendarEvent`, where it is the AUTHORING event —
 * `id: string`, `start` / `end` accepting ISO strings with `end` REQUIRED, plus
 * a `description` this one does not have. The two are structurally
 * incompatible in BOTH directions (`id` and `start` each conflict), so picking
 * the wrong one out of IDE auto-import failed as a remote `TS2322` about
 * `Date`, never as "you imported from the wrong package" — measured on
 * `README.md`'s own example, which stayed uncompilable through objectui#5010's
 * import-path fix because both names were real exports.
 *
 * `index.tsx` keeps a `@deprecated` `CalendarEvent` alias for this type, so
 * existing importers keep compiling; the rename is what stops the collision,
 * not a removal.
 */
export interface CalendarViewEvent {
  id: string | number
  title: string
  start: Date
  end?: Date
  allDay?: boolean
  color?: string
  data?: any
}

export interface CalendarViewProps {
  events?: CalendarViewEvent[]
  view?: "month" | "week" | "day"
  /**
   * The day the calendar shows, read with local getters: a calendar day, not
   * an instant. Absent, it is today in the display zone. `onDateClick` and
   * `onNavigate` hand out days in the same form.
   */
  currentDate?: Date
  locale?: string
  onEventClick?: (event: CalendarViewEvent) => void
  onDateClick?: (date: Date) => void
  onViewChange?: (view: "month" | "week" | "day") => void
  onNavigate?: (date: Date) => void
  onAddClick?: () => void
  onEventDrop?: (event: CalendarViewEvent, newStart: Date, newEnd?: Date) => void
  /**
   * Fired in WeekView/DayView when the user drags across an empty area of
   * the time grid to select a time range. The default ObjectCalendar
   * handler opens a quick-create dialog pre-filled with `start` and `end`.
   */
  onTimeRangeSelect?: (start: Date, end: Date) => void
  /** Granularity in minutes used by WeekView/DayView for snapping
   * drag-to-move, drag-to-resize, and drag-to-create. Defaults to 30. */
  slotMinutes?: number
  /**
   * Whether the events have a stored end, so that a gesture may change one
   * edge and keep the other: the month view's right-edge "Resize event end"
   * handle and the week/day views' top and bottom resize handles. Defaults to
   * `true`. A host whose events have no stored end passes `false`
   * (`ObjectCalendar` does when the view declares no `endDateField`): an event
   * is then a point in time, which a resize has nothing to change on, so no
   * resize handle is drawn in any view. Moving an event is unaffected.
   */
  endEditable?: boolean
  className?: string
}

function CalendarView({
  events = [],
  view = "month",
  currentDate: hostDate,
  locale = "default",
  onEventClick,
  onDateClick,
  onViewChange,
  onNavigate,
  onAddClick,
  onEventDrop,
  onTimeRangeSelect,
  slotMinutes = 30,
  endEditable = true,
  className,
}: CalendarViewProps) {
  const timeZone = useDisplayTimeZone()
  // Keyed on the day, so one day is one `Date` identity across renders.
  const defaultDayMs = toDisplayDay(STABLE_DEFAULT_DATE, timeZone).getTime()
  const currentDate = React.useMemo(() => hostDate ?? new Date(defaultDayMs), [hostDate, defaultDayMs])
  const [selectedView, setSelectedView] = React.useState(view)
  const [selectedDate, setSelectedDate] = React.useState(currentDate)
  const { t } = useCalendarTranslation()
  // An explicit `locale` prop is the host's choice and still wins. Only the
  // `"default"` branch reads the session, and it reads the DISPLAY locale,
  // never the UI language (objectui#10442).
  const displayLocale = useDisplayLocale()
  const effectiveLocale = locale !== "default" ? locale : displayLocale
  // The first day of the week is the locale's, read from the tag every date
  // here formats with (objectui#11675): `en-US` starts on Sunday, `en-GB` and
  // `zh-CN` on Monday. The month grid and its weekday heads, the week view's
  // columns, the header's week range and the date popover all take this one
  // answer, so no two of them start the week on different days.
  const weekStart = firstDayOfWeek(effectiveLocale)

  // Sync state if props change
  React.useEffect(() => {
    setSelectedDate(currentDate)
  }, [currentDate])

  React.useEffect(() => {
    setSelectedView(view)
  }, [view])

  // Auto-switch to day view on mobile
  const onViewChangeRef = React.useRef(onViewChange)
  onViewChangeRef.current = onViewChange

  React.useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)")
    const handleChange = (e: MediaQueryListEvent | MediaQueryList) => {
      if (e.matches) {
        setSelectedView("day")
        onViewChangeRef.current?.("day")
      }
    }
    handleChange(mq)
    mq.addEventListener("change", handleChange)
    return () => mq.removeEventListener("change", handleChange)
  }, [])

  const handlePrevious = () => {
    const newDate = new Date(selectedDate)
    if (selectedView === "month") {
      newDate.setMonth(newDate.getMonth() - 1)
    } else if (selectedView === "week") {
      newDate.setDate(newDate.getDate() - 7)
    } else {
      newDate.setDate(newDate.getDate() - 1)
    }
    setSelectedDate(newDate)
    onNavigate?.(newDate)
  }

  const handleNext = () => {
    const newDate = new Date(selectedDate)
    if (selectedView === "month") {
      newDate.setMonth(newDate.getMonth() + 1)
    } else if (selectedView === "week") {
      newDate.setDate(newDate.getDate() + 7)
    } else {
      newDate.setDate(newDate.getDate() + 1)
    }
    setSelectedDate(newDate)
    onNavigate?.(newDate)
  }

  const handleToday = () => {
    const today = toDisplayDay(new Date(), timeZone)
    setSelectedDate(today)
    onNavigate?.(today)
  }

  const handleViewChange = (newView: "month" | "week" | "day") => {
    setSelectedView(newView)
    onViewChange?.(newView)
  }

  // The header names the period twice: in full, and in a short form for
  // phone widths, where the full day label ("Tuesday, October 20, 2026")
  // does not fit beside the navigation buttons. Both come from the same
  // locale-aware formatter; the short form drops the year and spells the
  // weekday and month short ("Tue, Oct 20"), or the month short in the month
  // view ("Oct 2026"). The full form is the accessible name and the tooltip.
  const getDateLabel = (form: "full" | "short" = "full") => {
    const short = form === "short"
    if (selectedView === "month") {
      return selectedDate.toLocaleDateString(effectiveLocale, {
        month: short ? "short" : "long",
        year: "numeric",
      })
    } else if (selectedView === "week") {
      const firstDay = getWeekStart(selectedDate, weekStart)
      const weekEnd = new Date(firstDay)
      weekEnd.setDate(weekEnd.getDate() + 6)
      return `${firstDay.toLocaleDateString(effectiveLocale, {
        month: "short",
        day: "numeric",
      })} - ${weekEnd.toLocaleDateString(effectiveLocale, short ? {
        month: "short",
        day: "numeric",
      } : {
        month: "short",
        day: "numeric",
        year: "numeric",
      })}`
    } else {
      return selectedDate.toLocaleDateString(effectiveLocale, short ? {
        weekday: "short",
        month: "short",
        day: "numeric",
      } : {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
      })
    }
  }

  // Swipe navigation for mobile
  const touchStart = React.useRef<number>(0)
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStart.current = e.touches[0].clientX
  }
  const handleTouchEnd = (e: React.TouchEvent) => {
    // A swipe toward the start brings the next page: to the left, or to the right in a right-to-left page.
    const onward = e.currentTarget.closest('[dir]')?.getAttribute('dir') === 'rtl' ? -1 : 1
    const diff = onward * (touchStart.current - e.changedTouches[0].clientX)
    if (Math.abs(diff) > 50) {
      const newDate = new Date(selectedDate)
      if (selectedView === "day") newDate.setDate(newDate.getDate() + (diff > 0 ? 1 : -1))
      else if (selectedView === "week") newDate.setDate(newDate.getDate() + (diff > 0 ? 7 : -7))
      else newDate.setMonth(newDate.getMonth() + (diff > 0 ? 1 : -1))
      setSelectedDate(newDate)
      onNavigate?.(newDate)
    }
  }

  const handleDateSelect = (date: Date | undefined) => {
    if (date) {
      setSelectedDate(date)
      onNavigate?.(date)
    }
  }

  return (
    <div role="region" aria-label={t('calendar.a11y.region')} className={cn("flex flex-col h-full bg-background min-w-0 overflow-hidden", className)}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2 sm:p-4 border-b min-w-0">
        {/*
          The left group may shrink below its content (`min-w-0`) so the date
          title truncates with an ellipsis instead of being clipped by the
          region's `overflow-hidden` at phone widths; the button group keeps
          its size.
        */}
        <div className="flex items-center gap-4 min-w-0 max-w-full">
          <div className="flex shrink-0 items-center bg-muted/50 rounded-lg p-1 gap-1">
             <Button variant="ghost" size="sm" onClick={handleToday} className="h-8" aria-label={t('calendar.a11y.goToToday')}>
               {t('calendar.today')}
             </Button>
             <div className="h-4 w-px bg-border mx-1" />
             <Button
               variant="ghost"
               size="icon"
               aria-label={t('calendar.a11y.previousPeriod')}
               onClick={handlePrevious}
               className="h-8 w-8"
             >
               <ChevronLeftIcon className="h-4 w-4" />
             </Button>
             <Button
               variant="ghost"
               size="icon"
               aria-label={t('calendar.a11y.nextPeriod')}
               onClick={handleNext}
               className="h-8 w-8"
             >
               <ChevronRightIcon className="h-4 w-4" />
             </Button>
          </div>
          
          <Popover>
            <PopoverTrigger asChild>
              <Button 
                variant="ghost" 
                aria-label={t('calendar.a11y.currentDate', { date: getDateLabel() })}
                title={getDateLabel()}
                className={cn(
                  "text-base sm:text-xl font-semibold h-auto px-2 sm:px-3 py-1 hover:bg-muted/50 transition-colors",
                  "flex items-center gap-2 min-w-0 max-w-full"
                )}
              >
                <CalendarIcon className="h-5 w-5 shrink-0 text-muted-foreground" />
                <span data-date-label="full" className="hidden min-w-0 truncate sm:block">{getDateLabel()}</span>
                <span data-date-label="short" className="min-w-0 truncate sm:hidden">{getDateLabel("short")}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              {/*
                The popover reads the grids' locale, not the session's: an
                authored `locale` reaches its caption and weekday heads too
                (objectui#10747). `Calendar` resolves the tag through the one
                date-fns resolver in `@object-ui/components`.

                It opens on the month the header names (objectui#10799):
                react-day-picker opens on `month`, else `defaultMonth`, else
                today, and `selected` does not move it. The content unmounts
                when the popover closes, so every open reads the current date.
                A host may hand an invalid `Date` (the view renderer passes a
                `Date` instance through untouched): that names no month, and
                react-day-picker throws on an invalid `defaultMonth`, so it
                opens on today instead, as it always did.

                Its weeks start on the grids' first day (objectui#11675).
                react-day-picker would otherwise read the date-fns locale's
                own `weekStartsOn`, which is not CLDR's for every tag (date-fns
                has no `es-MX`, so that tag reads `es`, a Monday start, where
                CLDR starts Mexico's week on Sunday), and which reads `enUS`,
                a Sunday start, until the locale has loaded.
              */}
              <Calendar
                localeTag={effectiveLocale}
                weekStartsOn={weekStart}
                mode="single"
                defaultMonth={Number.isNaN(selectedDate.getTime()) ? undefined : selectedDate}
                selected={selectedDate}
                today={toDisplayDay(new Date(), timeZone)}
                onSelect={handleDateSelect}
                autoFocus
                startMonth={new Date(2000, 0)}
                endMonth={new Date(2050, 11)}
              />
            </PopoverContent>
          </Popover>
        </div>

        <div className="flex items-center gap-2">
          <Select value={selectedView} onValueChange={handleViewChange}>
            <SelectTrigger className="w-32 bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="day">{t('calendar.day')}</SelectItem>
              <SelectItem value="week">{t('calendar.week')}</SelectItem>
              <SelectItem value="month">{t('calendar.month')}</SelectItem>
            </SelectContent>
          </Select>
          
          {onAddClick && (
            <Button onClick={onAddClick} size="sm" className="gap-1">
              <PlusIcon className="h-4 w-4" />
              {t('calendar.newEvent')}
            </Button>
          )}
        </div>
      </div>

      {/* Calendar Grid */}
      <div className="flex-1 overflow-auto" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
        {selectedView === "month" && (
          <MonthView
            date={selectedDate}
            events={events}
            locale={effectiveLocale}
            weekStart={weekStart}
            onEventClick={onEventClick}
            onDateClick={onDateClick}
            onEventDrop={onEventDrop}
            endEditable={endEditable}
          />
        )}
        {selectedView === "week" && (
          <TimeGridView
            mode="week"
            date={selectedDate}
            events={events}
            locale={effectiveLocale}
            weekStart={weekStart}
            slotMinutes={slotMinutes}
            onEventClick={onEventClick}
            onEventDrop={onEventDrop}
            onTimeRangeSelect={onTimeRangeSelect}
            endEditable={endEditable}
          />
        )}
        {selectedView === "day" && (
          <TimeGridView
            mode="day"
            date={selectedDate}
            events={events}
            locale={effectiveLocale}
            weekStart={weekStart}
            slotMinutes={slotMinutes}
            onEventClick={onEventClick}
            onEventDrop={onEventDrop}
            onTimeRangeSelect={onTimeRangeSelect}
            endEditable={endEditable}
          />
        )}
      </div>
    </div>
  )
}

function isSameDay(date1: Date, date2: Date): boolean {
  return (
    date1.getFullYear() === date2.getFullYear() &&
    date1.getMonth() === date2.getMonth() &&
    date1.getDate() === date2.getDate()
  )
}

interface MonthViewProps {
  date: Date
  events: CalendarViewEvent[]
  locale?: string
  /** The first day of each row and of the weekday heads (objectui#11675). */
  weekStart: WeekdayIndex
  onEventClick?: (event: CalendarViewEvent) => void
  onDateClick?: (date: Date) => void
  onEventDrop?: (event: CalendarViewEvent, newStart: Date, newEnd?: Date) => void
  /** {@link CalendarViewProps.endEditable}: `false` draws no resize-end handle. */
  endEditable: boolean
}

function MonthView({ date, events, locale = "default", weekStart, onEventClick, onDateClick, onEventDrop, endEditable }: MonthViewProps) {
  const days = React.useMemo(() => getMonthDays(date, weekStart), [date.getFullYear(), date.getMonth(), weekStart])
  const timeZone = useDisplayTimeZone()
  const today = React.useMemo(() => toDisplayDay(new Date(), timeZone), [timeZone])
  const { t } = useCalendarTranslation()
  const weekDays = React.useMemo(() => {
    // 7 January 2024 is a Sunday, so `weekStart` days after it is the week's
    // first day, and the heads run from there in the grid's column order.
    const refSunday = new Date(2024, 0, 7)
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(refSunday)
      d.setDate(d.getDate() + weekStart + i)
      return d.toLocaleDateString(locale, { weekday: "short" })
    })
  }, [locale, weekStart])
  const [draggedEventId, setDraggedEventId] = React.useState<string | number | null>(null)
  // The event as it was grabbed: a newer one may have been read since.
  const draggedEventRef = React.useRef<CalendarViewEvent | null>(null)
  const [dropTargetIndex, setDropTargetIndex] = React.useState<number | null>(null)

  // Pre-build event index by date key for O(1) lookup per cell instead of O(N).
  // Each entry carries `isTitleDay` so the renderer can show the event title
  // only at the start of the span (or at the start of each week for spans
  // that wrap into a new row) and a slim continuation bar on subsequent
  // days — same as Google/Outlook calendars. Without this, a multi-month
  // event would repeat its title in every single day cell.
  const eventsByDate = React.useMemo(() => {
    // Keyed by the day's wall-clock midnight (`gridDayWall`).
    const map = new Map<number, Array<{ event: CalendarViewEvent; isTitleDay: boolean; isSpanStart: boolean; isSpanEnd: boolean }>>()
    for (const event of events) {
      const startDay = wallDay(toDisplayWallClock(event.start, timeZone))
      const endDay = event.end ? wallDay(toDisplayWallClock(event.end, timeZone)) : startDay
      for (let day = startDay; day <= endDay; day += DAY_MS) {
        const isSpanStart = day === startDay
        const isSpanEnd = day === endDay
        // Show the title on:
        //   - the event's start day
        //   - the first day of each new week the span enters (the
        //     locale's first day, the one each grid row opens on)
        //   - the event's end day (so the user sees where it ends, and so
        //     the right-edge resize handle gets full hit area)
        // Single-day events naturally satisfy isSpanStart && isSpanEnd.
        const isTitleDay = isSpanStart || isSpanEnd || new Date(day).getUTCDay() === weekStart
        const arr = map.get(day)
        const entry = { event, isTitleDay, isSpanStart, isSpanEnd }
        if (arr) {
          arr.push(entry)
        } else {
          map.set(day, [entry])
        }
      }
    }
    return map
  }, [events, weekStart, timeZone])

  // Drag mode: "move" shifts the entire event so the day cell the user
  // grabbed lands on the drop-target day. "resize-end" only adjusts the
  // event's end date — used by the right-edge resize handle on multi-day
  // spans. Both move a value by calendar days and keep its time of day
  // (`moveByCalendarDays`, objectui#11005). The mode and the source cell
  // are encoded in the dataTransfer
  // payload so the drop target doesn't need any DOM state to interpret the
  // gesture, and so dragging from a *continuation* day of a multi-day
  // event still results in a sensible delta.
  type DragPayload = {
    id: string | number
    mode: "move" | "resize-end"
    sourceDay?: string // ISO date (yyyy-mm-dd) of the cell drag started from
  }

  const handleDragStart = (
    e: React.DragEvent,
    event: CalendarViewEvent,
    mode: "move" | "resize-end" = "move",
    sourceDay?: Date,
  ) => {
    setDraggedEventId(event.id)
    draggedEventRef.current = event
    e.dataTransfer.effectAllowed = "move"
    const payload: DragPayload = {
      id: event.id,
      mode,
      ...(sourceDay
        ? { sourceDay: `${sourceDay.getFullYear()}-${sourceDay.getMonth()}-${sourceDay.getDate()}` }
        : {}),
    }
    e.dataTransfer.setData("text/plain", JSON.stringify(payload))
    // Prevent the parent move-drag from firing when grabbing the resize
    // handle, otherwise both gestures would fight over the same event.
    if (mode === "resize-end") {
      e.stopPropagation()
    }
  }

  const handleDragEnd = () => {
    setDraggedEventId(null)
    setDropTargetIndex(null)
  }

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = "move"
    setDropTargetIndex(index)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    // Only clear when actually leaving the cell, not when moving over child elements
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setDropTargetIndex(null)
    }
  }

  const handleDrop = (e: React.DragEvent, targetDay: Date) => {
    e.preventDefault()
    setDropTargetIndex(null)
    setDraggedEventId(null)

    if (!onEventDrop) return

    const raw = e.dataTransfer.getData("text/plain")
    let payload: DragPayload
    try {
      payload = JSON.parse(raw) as DragPayload
    } catch {
      // Backwards-compat: older payloads were just the bare id string.
      payload = { id: raw, mode: "move" }
    }
    const grabbed = draggedEventRef.current
    const draggedEvent = grabbed && String(grabbed.id) === String(payload.id)
      ? grabbed
      : events.find((ev) => String(ev.id) === String(payload.id))
    if (!draggedEvent) return

    const targetWall = gridDayWall(targetDay)

    if (payload.mode === "resize-end") {
      // An end that is not editable has no handle; a payload naming the mode
      // anyway writes nothing.
      if (!endEditable) return
      // Resize: move the end to the drop-target day, keep start fixed. The
      // handle sits on the span's end cell, so the grabbed cell is the end's
      // own day, and the end moves by the calendar days from it to the drop
      // cell with its time of day untouched (objectui#11005).
      const oldEnd = draggedEvent.end ?? draggedEvent.start
      const days = (targetWall - wallDay(toDisplayWallClock(oldEnd, timeZone))) / DAY_MS
      if (days === 0) return
      // Guard: new end can't precede start day.
      if (targetWall < wallDay(toDisplayWallClock(draggedEvent.start, timeZone))) return
      onEventDrop(
        draggedEvent,
        moveByCalendarDays(draggedEvent.start, 0, timeZone),
        moveByCalendarDays(oldEnd, days, timeZone),
      )
      return
    }

    // Move: translate both start and end by the same number of calendar
    // days, each keeping its time of day (objectui#11005). When sourceDay
    // is present (drag started from a specific cell of the span), the
    // days are counted from sourceDay to targetDay so the grabbed cell
    // lands on the drop target. Without sourceDay we fall back to the
    // event's start day (legacy behavior).
    //
    // ⛔ Not the milliseconds between the two cells' local midnights added
    // to each instant: across a DST change that span is 23 or 25 hours, so a
    // 10:00 event landed at 09:00 or 11:00, and a span starting at local
    // midnight, grabbed on a later cell, started at 23:00 of the day before
    // the one it was dropped on.
    let anchorWall: number
    if (payload.sourceDay) {
      const [y, m, d] = payload.sourceDay.split("-").map((v) => parseInt(v, 10))
      anchorWall = gridDayWall(new Date(y, m, d))
    } else {
      anchorWall = wallDay(toDisplayWallClock(draggedEvent.start, timeZone))
    }
    const days = (targetWall - anchorWall) / DAY_MS
    if (days === 0) return
    const newStart = moveByCalendarDays(draggedEvent.start, days, timeZone)
    const newEnd = draggedEvent.end ? moveByCalendarDays(draggedEvent.end, days, timeZone) : undefined
    onEventDrop(draggedEvent, newStart, newEnd)
  }

  return (
    <div className="flex flex-col h-full">
      {/* Week day headers */}
      <div role="row" className="grid grid-cols-7 border-b">
        {weekDays.map((day) => (
          <div
            key={day}
            role="columnheader"
            className="p-2 text-center text-sm font-medium text-muted-foreground border-e last:border-e-0"
          >
            {day}
          </div>
        ))}
      </div>

      {/* Calendar days */}
      <div role="grid" aria-label={t('calendar.a11y.grid')} className="grid grid-cols-7 flex-1 auto-rows-fr">
        {days.map((day, index) => {
          const dayEvents = eventsByDate.get(gridDayWall(day)) || []
          const isCurrentMonth = day.getMonth() === date.getMonth()
          const isToday = isSameDay(day, today)
          // The gridcell's accessible name is the ONLY name a screen reader has
          // for this day, so it is formatted with the SAME resolved locale the
          // weekday column headers above already use — `locale`, which
          // `CalendarView` fills from `effectiveLocale`. Handing `Intl` the
          // literal `"default"` here meant the MACHINE's locale, so a `de-DE`
          // session heard German column headers beside dates spoken in whatever
          // the runtime happened to be set to (objectui#10144).
          const dayLabel = day.toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric", year: "numeric" })

          return (
            <div
              key={index}
              role="gridcell"
              aria-label={
                dayEvents.length > 0
                  ? t('calendar.a11y.dayCell', { date: dayLabel, count: dayEvents.length })
                  : dayLabel
              }
              className={cn(
                "border-b border-e last:border-e-0 p-2 min-h-[100px] cursor-pointer hover:bg-accent/50",
                !isCurrentMonth && "bg-muted/50 text-muted-foreground opacity-50",
                dropTargetIndex === index && "ring-2 ring-primary"
              )}
              onClick={() => onDateClick?.(day)}
              onDragOver={(e) => handleDragOver(e, index)}
              onDragLeave={handleDragLeave}
              onDrop={(e) => handleDrop(e, day)}
            >
              <div
                className={cn(
                  "text-sm font-medium mb-2",
                  isToday &&
                    "inline-flex items-center justify-center rounded-full bg-primary text-primary-foreground h-6 w-6"
                )}
                {...(isToday ? { "aria-current": "date" as const } : {})}
              >
                {day.getDate()}
              </div>
              <div className="space-y-0.5">
                {dayEvents.slice(0, 4).map(({ event, isTitleDay, isSpanStart, isSpanEnd }, slotIdx) => {
                  const isContinuation = !isTitleDay
                  const { className: colorCls, inlineColor } = resolveEventColor(event.color)
                  // No handle where the end is not editable: dragging it would
                  // hand back the unchanged start and nothing else.
                  const showResizeHandle = !!onEventDrop && endEditable && isSpanEnd
                  return (
                    <div
                      key={`${event.id}-${slotIdx}`}
                      role="button"
                      title={event.title}
                      aria-label={event.title}
                      draggable={!!onEventDrop}
                      onDragStart={(e) => handleDragStart(e, event, "move", day)}
                      onDragEnd={handleDragEnd}
                      className={cn(
                        "relative text-xs hover:opacity-80 truncate",
                        onEventDrop ? "cursor-move" : "cursor-pointer",
                        isContinuation
                          ? "h-1.5"
                          : "px-2 py-0.5",
                        isSpanStart ? "rounded-s" : "rounded-s-none",
                        isSpanEnd ? "rounded-e" : "rounded-e-none",
                        !isSpanEnd && "-me-2",
                        colorCls,
                        draggedEventId === event.id && "opacity-50"
                      )}
                      style={inlineColor ? { backgroundColor: inlineColor } : undefined}
                      onClick={(e) => {
                        e.stopPropagation()
                        onEventClick?.(event)
                      }}
                    >
                      {isContinuation ? "" : event.title}
                      {showResizeHandle && (
                        <span
                          role="separator"
                          aria-label={t('calendar.a11y.resizeEventEnd')}
                          title={t('calendar.a11y.resizeEventEndHint')}
                          draggable
                          onDragStart={(e) => handleDragStart(e, event, "resize-end", day)}
                          onDragEnd={handleDragEnd}
                          onClick={(e) => e.stopPropagation()}
                          className="absolute inset-y-0 end-0 w-2 cursor-ew-resize bg-black/25 hover:bg-black/50 rounded-e"
                        />
                      )}
                    </div>
                  )
                })}
                {dayEvents.length > 4 && (
                  <div className="text-xs text-muted-foreground px-2">
                    {t('calendar.moreEvents', { count: dayEvents.length - 4 })}
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}


/* ---------------------------------------------------------------------- */
/*  TimeGridView — Day / Week classic time grid                            */
/*                                                                        */
/*  Classic Google-Calendar / Outlook-style vertical time grid:            */
/*  - Drag an event body to move it (snaps to slotMinutes).                */
/*  - Drag the top or bottom edge to resize the start/end time.            */
/*  - Click-drag on empty grid background to create a new event in that    */
/*    time range (commits via `onTimeRangeSelect`).                        */
/*                                                                        */
/*  Implementation uses pointer events (not HTML5 drag) for a uniform      */
/*  move / resize / drag-create gesture model.                             */
/* ---------------------------------------------------------------------- */

interface TimeGridViewProps {
  mode: "week" | "day"
  date: Date
  events: CalendarViewEvent[]
  locale?: string
  /** The week view's first column (objectui#11675); the day view ignores it. */
  weekStart: WeekdayIndex
  slotMinutes?: number
  onEventClick?: (event: CalendarViewEvent) => void
  onEventDrop?: (event: CalendarViewEvent, newStart: Date, newEnd?: Date) => void
  onTimeRangeSelect?: (start: Date, end: Date) => void
  /** {@link CalendarViewProps.endEditable}: `false` draws no resize handle, top or bottom. */
  endEditable: boolean
}

/**
 * A move carries the EVENT, not the piece that was grabbed (objectui#11037).
 * An event that crosses midnight is drawn as one clipped piece per day, and a
 * short one as a piece at least 15 minutes tall, so a piece's length is not
 * the event's.
 *
 * `durationMs` is the event's own `end - start` and `grabOffsetMs` the grabbed
 * point's distance from the event's own start, both ELAPSED time between
 * instants, so a `datetime` event keeps its real length (objectui#10866: a
 * `datetime` keeps its instant). On the night a DST change falls in, the wall
 * clock shows that length an hour longer or shorter: a 4-hour event placed at
 * 22:00 on a fall-back night reads 22:00 to 01:00, still 4 elapsed hours.
 */
type TimeGridMoveDrag = {
  kind: "move"
  eventId: string | number
  /** The event as it was grabbed: a newer one may have been read since. */
  event: CalendarViewEvent
  grabOffsetMs: number
  durationMs: number
  /** The event is drawn wholly inside one day, so a move keeps it inside the drop day. */
  withinOneDay: boolean
  dayIndex: number
  minutes: number
}

/**
 * A resize moves ONE edge of the EVENT and keeps the other where the event
 * truly has it (objectui#11060), not at the grabbed piece's clipped bound. The
 * top handle sits on the event's first piece and moves only its start; the
 * bottom handle sits on its last piece and moves only its end. For an event
 * that crosses midnight, or one drawn taller than it is, the piece's other
 * bound is midnight or the drawn height, never the event's edge.
 *
 * `keptMs` is that other edge, the event's own instant (its end for the top
 * handle, its start for the bottom), handed back to `onEventDrop` unchanged.
 */
type TimeGridResizeDrag = {
  kind: "resize-top" | "resize-bottom"
  eventId: string | number
  /** The event as it was grabbed: a newer one may have been read since. */
  event: CalendarViewEvent
  keptMs: number
  dayIndex: number
  minutes: number
}

type TimeGridDrag =
  | TimeGridMoveDrag
  | TimeGridResizeDrag
  | { kind: "select"; dayIndex: number; anchorMinutes: number; headMinutes: number }

const PX_PER_HOUR = 48

function startOfDay(d: Date): Date {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

/** Whole minutes from midnight of `dayWall`, a day's wall-clock midnight, to `wallClock`. */
function minutesFrom(dayWall: number, wallClock: number): number {
  return Math.floor((wallClock - dayWall) / 60_000)
}

/** Does a wall-clock reading read midnight, to the second? */
function readsMidnight(wallClock: number): boolean {
  return wallClock - wallDay(wallClock) < 1000
}

/** The instant the grid draws `minutes` into `day`'s column, on the display zone's clock. */
function atGridMinutes(day: Date, minutes: number, timeZone: string | undefined): Date {
  return instantOnGrid(gridDayWall(day) + minutes * 60_000, timeZone)
}

/**
 * The instant an event's start or end is on the time grid. A stored calendar
 * day has none of its own: beside a timed other end it stands at midnight of
 * its day on the grid's clock, the row it is drawn at.
 */
function gridInstant(value: Date, timeZone: string | undefined): Date {
  return isCalendarDay(value) ? instantOnGrid(toDisplayWallClock(value, timeZone), timeZone) : new Date(value)
}

/** A timed event's own start and end; one with no end is drawn an hour long. */
function timedEventInstants(ev: CalendarViewEvent, timeZone: string | undefined): { start: Date; end: Date } {
  const start = gridInstant(ev.start, timeZone)
  const end = ev.end ? gridInstant(ev.end, timeZone) : new Date(start.getTime() + 60 * 60 * 1000)
  return { start, end }
}

/**
 * Where a move puts the event's start, in minutes from the drop day's
 * midnight on the grid's clock: the drop row minus the grabbed point's offset
 * into the event, snapped to the slot. An event drawn inside one day stays
 * inside the drop day, as it always has. One that crosses midnight lands where
 * it is dropped, so its start may fall on the day before (below 0) or after.
 */
function movedStartMinutes(drag: TimeGridMoveDrag, slotMinutes: number): number {
  const head = drag.minutes - drag.grabOffsetMs / 60_000
  const snapped = Math.round(head / slotMinutes) * slotMinutes
  if (!drag.withinOneDay) return snapped
  return Math.max(0, Math.min(1440 - drag.durationMs / 60_000, snapped))
}

/**
 * `instant`'s row on `day`'s column, in minutes from that day's midnight on
 * the grid's clock: below 0 on the day before, past 1440 on the day after.
 */
function gridMinutesOn(day: Date, instant: Date, timeZone: string | undefined): number {
  return minutesFrom(gridDayWall(day), toDisplayWallClock(instant, timeZone))
}

/**
 * What a resize writes (objectui#11060): the dragged edge at the pointer's row
 * on the grabbed piece's day, snapped as before and held one slot away from
 * the kept edge wherever that edge falls, and the kept edge exactly as the
 * event has it. `startMin` and `endMin` are both edges' rows on that day's
 * column, so either may fall outside it.
 */
function resizedEvent(
  drag: TimeGridResizeDrag,
  day: Date,
  slotMinutes: number,
  timeZone: string | undefined
): { start: Date; end: Date; startMin: number; endMin: number } {
  const kept = new Date(drag.keptMs)
  const keptMin = gridMinutesOn(day, kept, timeZone)
  if (drag.kind === "resize-top") {
    const startMin = Math.min(keptMin - slotMinutes, Math.max(0, drag.minutes))
    return { start: atGridMinutes(day, startMin, timeZone), end: kept, startMin, endMin: keptMin }
  }
  const endMin = Math.max(keptMin + slotMinutes, Math.min(1440, drag.minutes))
  return { start: kept, end: atGridMinutes(day, endMin, timeZone), startMin: keptMin, endMin }
}

function TimeGridView({
  mode,
  date,
  events,
  locale = "default",
  weekStart,
  slotMinutes = 30,
  onEventClick,
  onEventDrop,
  onTimeRangeSelect,
  endEditable,
}: TimeGridViewProps) {
  const { t } = useCalendarTranslation()
  const slotPx = (PX_PER_HOUR * slotMinutes) / 60
  const totalHeight = PX_PER_HOUR * 24

  // Day columns
  const days = React.useMemo<Date[]>(() => {
    if (mode === "day") return [startOfDay(date)]
    const firstDay = getWeekStart(date, weekStart)
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(firstDay)
      d.setDate(firstDay.getDate() + i)
      return startOfDay(d)
    })
  }, [mode, date.getFullYear(), date.getMonth(), date.getDate(), weekStart])

  const timeZone = useDisplayTimeZone()
  const today = React.useMemo(() => toDisplayDay(new Date(), timeZone), [timeZone])

  // Per-day event entries with absolute positioning info. Multi-day events
  // are clipped into each day they touch so they show as a bar from their
  // start time on the first day to midnight, full-day on intermediate days,
  // and midnight to end time on their last day.
  type Entry = {
    event: CalendarViewEvent
    startMin: number
    endMin: number
    isStart: boolean // is this the event's first day
    isEnd: boolean // is this the event's last day
  }

  // Classify an event as "all-day" if it explicitly says so, or if its
  // start/end land on midnight boundaries (date-only data), or if it spans
  // 24h or more. These render in the all-day row above the time grid
  // instead of filling the whole vertical column.
  const isAllDayEvent = React.useCallback((ev: CalendarViewEvent): boolean => {
    if (ev.allDay) return true
    const s = gridInstant(ev.start, timeZone)
    const e = ev.end ? gridInstant(ev.end, timeZone) : s
    const durationMs = e.getTime() - s.getTime()
    if (readsMidnight(toDisplayWallClock(s, timeZone)) && readsMidnight(toDisplayWallClock(e, timeZone))) return true
    if (durationMs >= 24 * 60 * 60 * 1000) return true
    return false
  }, [timeZone])

  const { allDayEvents, timedEvents } = React.useMemo(() => {
    const allDay: CalendarViewEvent[] = []
    const timed: CalendarViewEvent[] = []
    for (const ev of events) {
      if (isAllDayEvent(ev)) allDay.push(ev)
      else timed.push(ev)
    }
    return { allDayEvents: allDay, timedEvents: timed }
  }, [events, isAllDayEvent])

  // All-day events grouped per visible day (for the all-day row).
  const allDayByDay = React.useMemo(() => {
    const map = new Map<number, Array<{ event: CalendarViewEvent; isStart: boolean; isEnd: boolean }>>()
    for (const d of days) map.set(gridDayWall(d), [])
    for (const ev of allDayEvents) {
      const startWall = wallDay(toDisplayWallClock(ev.start, timeZone))
      const eRaw = toDisplayWallClock(ev.end ?? ev.start, timeZone)
      // For all-day, end is inclusive of the last day; if end is exactly
      // midnight of next day (typical date-range storage), step back one day.
      const endWall = readsMidnight(eRaw) && eRaw > startWall ? wallDay(eRaw) - DAY_MS : wallDay(eRaw)
      for (const d of days) {
        const dayWall = gridDayWall(d)
        if (dayWall < startWall || dayWall > endWall) continue
        map.get(dayWall)!.push({
          event: ev,
          isStart: dayWall === startWall,
          isEnd: dayWall === endWall,
        })
      }
    }
    return map
  }, [days, allDayEvents, timeZone])

  const entriesByDay = React.useMemo(() => {
    const map = new Map<number, Entry[]>()
    for (const d of days) map.set(gridDayWall(d), [])
    for (const ev of timedEvents) {
      const { start, end } = timedEventInstants(ev, timeZone)
      const s = toDisplayWallClock(start, timeZone)
      const e = toDisplayWallClock(end, timeZone)
      // Iterate per-day in this view's range
      for (const d of days) {
        const dayStart = gridDayWall(d)
        const dayEnd = dayStart + DAY_MS
        if (e <= dayStart || s >= dayEnd) continue
        const clippedStart = Math.max(s, dayStart)
        const clippedEnd = Math.min(e, dayEnd)
        const startMin = minutesFrom(dayStart, clippedStart)
        const endMin = minutesFrom(dayStart, clippedEnd)
        map.get(dayStart)!.push({
          event: ev,
          startMin,
          endMin: Math.max(endMin, startMin + 15),
          isStart: clippedStart === s,
          isEnd: clippedEnd === e,
        })
      }
    }
    return map
  }, [days, timedEvents, timeZone])

  // Overlap layout: for each day, sort by startMin and assign column / cols
  // so concurrent events tile side-by-side.
  type Laid = Entry & { col: number; cols: number }
  const laidByDay = React.useMemo(() => {
    const out = new Map<number, Laid[]>()
    for (const [key, list] of entriesByDay) {
      const sorted = [...list].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin)
      // Greedy column packing
      type ColRun = { endMin: number }
      const cols: ColRun[] = []
      const assigned: Array<{ entry: Entry; col: number }> = []
      const activeGroupStart = 0
      const flushGroup = (until: number) => {
        const groupCols = cols.length
        for (let i = activeGroupStart; i < assigned.length; i++) {
          assigned[i] = { ...assigned[i], col: assigned[i].col }
          ;(assigned[i] as any).cols = groupCols
          ;(assigned[i] as any).until = until
        }
      }
      const _ = flushGroup // silence unused
      void _
      const laid: Laid[] = []
      // Simpler 2-pass: assign column index greedily, then walk through and
      // set `cols` = max overlapping column count at that interval.
      for (const ent of sorted) {
        let col = 0
        while (cols[col] && cols[col].endMin > ent.startMin) col++
        cols[col] = { endMin: ent.endMin }
        assigned.push({ entry: ent, col })
      }
      // Compute cols (number of concurrent columns) for each event
      for (let i = 0; i < assigned.length; i++) {
        const a = assigned[i]
        let maxCol = a.col
        for (let j = 0; j < assigned.length; j++) {
          if (j === i) continue
          const b = assigned[j]
          // overlap?
          if (b.entry.startMin < a.entry.endMin && b.entry.endMin > a.entry.startMin) {
            if (b.col > maxCol) maxCol = b.col
          }
        }
        laid.push({ ...a.entry, col: a.col, cols: maxCol + 1 })
      }
      out.set(key, laid)
    }
    return out
  }, [entriesByDay])

  const gridRef = React.useRef<HTMLDivElement | null>(null)
  const columnRefs = React.useRef<Array<HTMLDivElement | null>>([])
  const [drag, setDrag] = React.useState<TimeGridDrag | null>(null)
  const dragRef = React.useRef<TimeGridDrag | null>(null)
  dragRef.current = drag
  // Suppress click immediately after a drag/select gesture
  const suppressNextClickRef = React.useRef(false)

  // Convert clientY into minutes-of-day, snapped to slotMinutes
  const yToMinutes = React.useCallback(
    (clientY: number, dayIndex: number): number => {
      const node = columnRefs.current[dayIndex]
      if (!node) return 0
      const rect = node.getBoundingClientRect()
      const offset = clientY - rect.top + node.scrollTop
      const minutes = (offset / PX_PER_HOUR) * 60
      const snapped = Math.round(minutes / slotMinutes) * slotMinutes
      return Math.max(0, Math.min(1440, snapped))
    },
    [slotMinutes]
  )

  const xToDayIndex = React.useCallback((clientX: number): number => {
    for (let i = 0; i < columnRefs.current.length; i++) {
      const n = columnRefs.current[i]
      if (!n) continue
      const r = n.getBoundingClientRect()
      if (clientX >= r.left && clientX <= r.right) return i
    }
    return -1
  }, [])

  // Window-level pointer move/up handlers
  React.useEffect(() => {
    if (!drag) return
    const onMove = (e: PointerEvent) => {
      const dayIdx = drag.kind === "select" || drag.kind === "move"
        ? xToDayIndex(e.clientX)
        : (drag as any).dayIndex
      const idx = dayIdx < 0 ? (drag as any).dayIndex ?? 0 : dayIdx
      const minutes = yToMinutes(e.clientY, idx)
      setDrag((prev) => {
        if (!prev) return prev
        if (prev.kind === "select") {
          return { ...prev, dayIndex: idx >= 0 ? idx : prev.dayIndex, headMinutes: minutes }
        }
        if (prev.kind === "move") {
          return { ...prev, dayIndex: idx, minutes }
        }
        // resize-top / resize-bottom stay on same day
        return { ...prev, minutes }
      })
    }
    const onUp = (e: PointerEvent) => {
      const current = dragRef.current
      if (!current) {
        setDrag(null)
        return
      }
      try {
        if (current.kind === "select" && onTimeRangeSelect) {
          const a = Math.min(current.anchorMinutes, current.headMinutes)
          const b = Math.max(current.anchorMinutes, current.headMinutes)
          const d = days[current.dayIndex] ?? days[0]
          // A click drags over nothing: it names a start only, a row of this
          // day, and the event gets the default length from there. That length
          // is elapsed time, so a daylight-saving change never makes it zero.
          const clicked = a === b
          const start = atGridMinutes(d, Math.round(clicked ? Math.min(a, 1440 - slotMinutes) : a), timeZone)
          const end = clicked
            ? new Date(start.getTime() + Math.max(DEFAULT_EVENT_MS, slotMinutes * 60_000))
            : atGridMinutes(d, Math.round(b), timeZone)
          suppressNextClickRef.current = true
          onTimeRangeSelect(start, end)
        } else if (current.kind === "move" && onEventDrop) {
          const ev = current.event
          const targetDayIdx = current.dayIndex < 0 ? 0 : current.dayIndex
          const dayDate = days[targetDayIdx] ?? days[0]
          const newStart = atGridMinutes(dayDate, movedStartMinutes(current, slotMinutes), timeZone)
          const newEnd = new Date(newStart.getTime() + current.durationMs)
          suppressNextClickRef.current = true
          onEventDrop(ev, newStart, newEnd)
        } else if ((current.kind === "resize-top" || current.kind === "resize-bottom") && onEventDrop) {
          const ev = current.event
          const dayDate = days[current.dayIndex] ?? days[0]
          const { start: newStart, end: newEnd } = resizedEvent(current, dayDate, slotMinutes, timeZone)
          suppressNextClickRef.current = true
          onEventDrop(ev, newStart, newEnd)
        }
      } finally {
        setDrag(null)
        // Reset the click suppression on next tick
        setTimeout(() => {
          suppressNextClickRef.current = false
        }, 50)
      }
      void e
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    return () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
    }
  }, [drag, days, slotMinutes, onEventDrop, onTimeRangeSelect, xToDayIndex, yToMinutes, timeZone])

  const weekdayLabels = React.useMemo(() => {
    return days.map((d) => ({
      weekday: d.toLocaleDateString(locale, { weekday: "short" }),
      day: d.getDate(),
      month: d.toLocaleDateString(locale, { month: "short" }),
      isToday: isSameDay(d, today),
    }))
  }, [days, locale, today])

  // Hour labels (12 AM .. 11 PM)
  const hourLabels = React.useMemo(() => {
    return Array.from({ length: 24 }, (_, h) => {
      const d = new Date(2024, 0, 1, h, 0)
      return d.toLocaleTimeString(locale, { hour: "numeric" })
    })
  }, [locale])

  const handleEventPointerDown = (
    e: React.PointerEvent,
    entry: Laid,
    dayIndex: number,
    zone: "body" | "top" | "bottom"
  ) => {
    if (!onEventDrop) return
    if (e.button !== 0) return
    // An event with no stored end has no edge to resize; only its body moves.
    if (zone !== "body" && !endEditable) return
    e.stopPropagation()
    e.preventDefault()
    const minutes = yToMinutes(e.clientY, dayIndex)
    if (zone === "body") {
      // Measured on the event, never on the grabbed piece (objectui#11037).
      const { start, end } = timedEventInstants(entry.event, timeZone)
      const durationMs = end.getTime() - start.getTime()
      const grabbedAt = atGridMinutes(days[dayIndex], minutes, timeZone)
      setDrag({
        kind: "move",
        eventId: entry.event.id,
        event: entry.event,
        grabOffsetMs: Math.max(0, Math.min(durationMs, grabbedAt.getTime() - start.getTime())),
        durationMs,
        withinOneDay: entry.isStart && entry.isEnd,
        dayIndex,
        minutes,
      })
    } else {
      // The edge this handle does not move is the event's own, never the
      // grabbed piece's clipped bound (objectui#11060).
      const { start, end } = timedEventInstants(entry.event, timeZone)
      setDrag({
        kind: zone === "top" ? "resize-top" : "resize-bottom",
        eventId: entry.event.id,
        event: entry.event,
        keptMs: (zone === "top" ? end : start).getTime(),
        dayIndex,
        minutes,
      })
    }
  }

  const handleGridPointerDown = (e: React.PointerEvent, dayIndex: number) => {
    if (!onTimeRangeSelect) return
    if (e.button !== 0) return
    e.preventDefault()
    const minutes = yToMinutes(e.clientY, dayIndex)
    setDrag({
      kind: "select",
      dayIndex,
      anchorMinutes: minutes,
      headMinutes: minutes,
    })
  }

  // Helper: render the live preview overlay for the current drag.
  const renderDragGhost = (dayIndex: number): React.ReactNode => {
    if (!drag) return null
    if (drag.kind === "select" && drag.dayIndex === dayIndex) {
      const a = Math.min(drag.anchorMinutes, drag.headMinutes)
      const b = Math.max(drag.anchorMinutes, drag.headMinutes)
      const top = (a / 60) * PX_PER_HOUR
      const height = Math.max(slotPx, ((b - a) / 60) * PX_PER_HOUR)
      return (
        <div
          className="absolute left-1 right-1 rounded bg-primary/30 border border-primary pointer-events-none z-10"
          style={{ top, height }}
          aria-hidden
        >
          <div className="px-2 py-0.5 text-xs font-medium text-primary">
            {formatTimeRange(days[dayIndex], a, b, locale, timeZone)}
          </div>
        </div>
      )
    }
    if (drag.kind === "move" && drag.dayIndex === dayIndex) {
      // The preview is what the drop writes: the whole event, drawn over the
      // part of it that falls on this day (at least 15 minutes tall, as a
      // piece is), labelled with its own times.
      const startMin = movedStartMinutes(drag, slotMinutes)
      const newStart = atGridMinutes(days[dayIndex], startMin, timeZone)
      const newEnd = new Date(newStart.getTime() + drag.durationMs)
      const topMin = Math.max(0, startMin)
      const bottomMin = Math.min(1440, startMin + Math.max(15, drag.durationMs / 60_000))
      const top = (topMin / 60) * PX_PER_HOUR
      const height = Math.max(0, ((bottomMin - topMin) / 60) * PX_PER_HOUR)
      return (
        <div
          className="absolute left-1 right-1 rounded border-2 border-dashed border-primary bg-primary/10 pointer-events-none z-10"
          style={{ top, height }}
          aria-hidden
        >
          <div className="px-2 py-0.5 text-xs font-medium text-primary">
            {formatInstantRange(newStart, newEnd, locale, timeZone)}
          </div>
        </div>
      )
    }
    if ((drag.kind === "resize-top" || drag.kind === "resize-bottom") && drag.dayIndex === dayIndex) {
      // As the move preview is: what the drop writes, drawn over the part of
      // it on this day and labelled with the whole event's times.
      const { start, end, startMin, endMin } = resizedEvent(drag, days[dayIndex], slotMinutes, timeZone)
      const topMin = Math.max(0, startMin)
      const bottomMin = Math.min(1440, endMin)
      const top = (topMin / 60) * PX_PER_HOUR
      const height = Math.max(0, ((bottomMin - topMin) / 60) * PX_PER_HOUR)
      return (
        <div
          className="absolute left-1 right-1 rounded border-2 border-dashed border-primary bg-primary/10 pointer-events-none z-10"
          style={{ top, height }}
          aria-hidden
        >
          <div className="px-2 py-0.5 text-xs font-medium text-primary">
            {formatInstantRange(start, end, locale, timeZone)}
          </div>
        </div>
      )
    }
    return null
  }

  return (
    <div className="flex flex-col h-full" ref={gridRef}>
      {/* Day headers */}
      <div className="flex border-b sticky top-0 bg-background z-20">
        <div className="w-14 shrink-0 border-e" aria-hidden />
        {weekdayLabels.map((lbl, i) => (
          <div
            key={i}
            role="columnheader"
            className={cn(
              "flex-1 p-2 text-center text-sm border-e last:border-e-0",
              lbl.isToday && "bg-primary/5"
            )}
          >
            <div className="text-xs text-muted-foreground">{lbl.weekday}</div>
            <div
              className={cn(
                "font-medium",
                lbl.isToday && "inline-flex items-center justify-center rounded-full bg-primary text-primary-foreground h-6 w-6 mx-auto"
              )}
            >
              {lbl.day}
            </div>
          </div>
        ))}
      </div>

      {/* All-day row: events that span entire days (or have no time
          component) render here as horizontal bars instead of filling
          the entire vertical column below. Caps at ~5 rows with internal
          scroll so a busy day doesn't push the time grid off-screen. */}
      {allDayEvents.length > 0 && (
        <div className="flex border-b bg-muted/20 max-h-[140px] overflow-y-auto">
          <div className="w-14 shrink-0 border-e flex items-start justify-end pe-1 pt-1 text-[10px] text-muted-foreground sticky start-0 bg-muted/20">
            {t('calendar.allDay')}
          </div>
          {days.map((day) => {
            const key = gridDayWall(day)
            const list = allDayByDay.get(key) ?? []
            return (
              <div
                key={key}
                className="flex-1 border-e last:border-e-0 min-h-[28px] p-0.5 space-y-0.5"
              >
                {list.map(({ event, isStart, isEnd }, idx) => {
                  const { className: colorCls, inlineColor } = resolveEventColor(event.color)
                  return (
                    <div
                      key={`${event.id}-${idx}`}
                      role="button"
                      title={event.title}
                      onClick={(e) => {
                        e.stopPropagation()
                        onEventClick?.(event)
                      }}
                      className={cn(
                        "text-[11px] px-2 py-0.5 truncate cursor-pointer hover:opacity-80",
                        isStart ? "rounded-s" : "rounded-s-none -ms-0.5",
                        isEnd ? "rounded-e" : "rounded-e-none -me-0.5",
                        colorCls
                      )}
                      style={inlineColor ? { backgroundColor: inlineColor } : undefined}
                    >
                      {isStart ? event.title : "\u00A0"}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      )}

      {/* Scrollable time grid */}
      <div className="flex-1 overflow-auto">
        <div className="flex" style={{ height: totalHeight }}>
          {/* Hour rail */}
          <div className="w-14 shrink-0 border-e relative">
            {hourLabels.map((label, h) => (
              <div
                key={h}
                className="absolute end-1 text-[10px] text-muted-foreground -translate-y-1/2"
                style={{ top: h * PX_PER_HOUR }}
              >
                {h === 0 ? "" : label}
              </div>
            ))}
          </div>

          {/* Day columns */}
          {days.map((day, dayIndex) => {
            const key = gridDayWall(day)
            const laid = laidByDay.get(key) ?? []
            return (
              <div
                key={key}
                ref={(node) => {
                  columnRefs.current[dayIndex] = node
                }}
                className="flex-1 border-e last:border-e-0 relative select-none"
                style={{ height: totalHeight }}
                onPointerDown={(e) => handleGridPointerDown(e, dayIndex)}
                aria-label={day.toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
              >
                {/* Hour gridlines */}
                {Array.from({ length: 24 }, (_, h) => (
                  <div
                    key={h}
                    className="absolute left-0 right-0 border-t border-muted/60 pointer-events-none"
                    style={{ top: h * PX_PER_HOUR }}
                  />
                ))}
                {/* Half-hour (or slot) lines */}
                {slotMinutes < 60 &&
                  Array.from({ length: Math.floor((24 * 60) / slotMinutes) }, (_, s) => {
                    const min = s * slotMinutes
                    if (min % 60 === 0) return null
                    return (
                      <div
                        key={s}
                        className="absolute left-0 right-0 border-t border-dashed border-muted/30 pointer-events-none"
                        style={{ top: (min / 60) * PX_PER_HOUR }}
                      />
                    )
                  })}

                {/* Events */}
                {laid.map((entry) => {
                  const top = (entry.startMin / 60) * PX_PER_HOUR
                  const height = Math.max(slotPx, ((entry.endMin - entry.startMin) / 60) * PX_PER_HOUR)
                  const widthPct = 100 / entry.cols
                  const startPct = entry.col * widthPct
                  const { className: colorCls, inlineColor } = resolveEventColor(entry.event.color)
                  const isBeingDragged = drag && (drag as any).eventId === entry.event.id
                  return (
                    <div
                      key={`${entry.event.id}-${entry.startMin}`}
                      role="button"
                      tabIndex={0}
                      title={entry.event.title}
                      aria-label={entry.event.title}
                      onPointerDown={(e) => handleEventPointerDown(e, entry, dayIndex, "body")}
                      onClick={(e) => {
                        if (suppressNextClickRef.current) {
                          e.stopPropagation()
                          return
                        }
                        e.stopPropagation()
                        onEventClick?.(entry.event)
                      }}
                      className={cn(
                        "absolute rounded text-xs px-2 py-1 overflow-hidden shadow-sm",
                        onEventDrop ? "cursor-move" : "cursor-pointer",
                        colorCls,
                        isBeingDragged && "opacity-40"
                      )}
                      style={{
                        top,
                        height,
                        insetInlineStart: `calc(${startPct}% + 2px)`,
                        width: `calc(${widthPct}% - 4px)`,
                        ...(inlineColor ? { backgroundColor: inlineColor } : {}),
                      }}
                    >
                      <div className="font-medium truncate">{entry.event.title}</div>
                      {/* Softened on a tint only: a declared colour may leave no contrast to spare. */}
                      <div className={cn("text-[10px] truncate", !inlineColor && "opacity-80")}>
                        {formatTimeRange(day, entry.startMin, entry.endMin, locale, timeZone)}
                      </div>
                      {/* Resize handles: only on the original days, and only
                          where the events have a stored end. */}
                      {onEventDrop && endEditable && entry.isStart && (
                        <div
                          onPointerDown={(e) => handleEventPointerDown(e, entry, dayIndex, "top")}
                          className="absolute top-0 left-0 right-0 h-1.5 cursor-ns-resize"
                          aria-label={t('calendar.a11y.resizeStart')}
                        />
                      )}
                      {onEventDrop && endEditable && entry.isEnd && (
                        <div
                          onPointerDown={(e) => handleEventPointerDown(e, entry, dayIndex, "bottom")}
                          className="absolute bottom-0 left-0 right-0 h-1.5 cursor-ns-resize"
                          aria-label={t('calendar.a11y.resizeEnd')}
                        />
                      )}
                    </div>
                  )
                })}

                {/* Drag preview */}
                {renderDragGhost(dayIndex)}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function formatTimeRange(day: Date, startMin: number, endMin: number, locale: string, timeZone: string | undefined): string {
  return formatInstantRange(
    atGridMinutes(day, Math.round(startMin), timeZone),
    atGridMinutes(day, Math.round(endMin), timeZone),
    locale,
    timeZone,
  )
}

/** Two instants as the page's clock reads them, the rows the grid draws them at. */
function formatInstantRange(s: Date, e: Date, locale: string, timeZone: string | undefined): string {
  const fmt = (d: Date) =>
    d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) })
  return `${fmt(s)} – ${fmt(e)}`
}

export { CalendarView }
export { resolveEventColor as __resolveEventColorForTest }
