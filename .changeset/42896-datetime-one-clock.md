---
'@object-ui/core': patch
'@object-ui/fields': patch
'@object-ui/plugin-calendar': patch
---

fix(ui): a datetime is typed, edited and placed on the calendar in the zone it is shown in

Clause-②: yes (widening)
Metadata-protocol: none

The detail page and the list show a datetime in the workspace's time zone, but the create and edit forms, the inline and bulk editors, action dialogs and the calendar read the browser's. For a viewer outside the workspace's zone one stored time was two different times, and near midnight two different days. They now all use the one display zone (`setDisplayTimeZone`): the workspace's, or the viewer's own where the host declares that.

- **Forms and inline editors.** The time typed is the time every other surface shows. Today and tomorrow in a date picker are the display zone's days. When the zone arrives after a form is drawn, a time already typed stays as typed.
- **Calendar.** Events sit at their display-zone time, "today" is marked on that zone's day, and moving, resizing, clicking a day and dragging over rows write times on the same clock. A date-only field is still a calendar day and takes no zone.
- **Daylight saving.** A time the clocks skip or repeat resolves by the platform's one rule, the one bulk import uses (`zonedWallClockToUtcMs`).

Stored values do not change and nothing needs migrating. Values typed earlier by someone outside the workspace's zone were stored as the instant their browser named, and the forms and the calendar now show that instant as the detail page always has. A viewer whose browser is in the workspace's zone sees no change, except that a time skipped by a daylight-saving change can resolve to the other side of the gap.

`toDateTimeInputValue` and `fromDateTimeInputValue` read the display zone when one is declared. New on `@object-ui/core`: `toDisplayWallClock`, `fromDisplayWallClock`, `toDisplayDay` and `isCalendarDay`. No prop changed. `CalendarView`'s `currentDate`, `onDateClick` and `onNavigate` still carry a day as a `Date` at local midnight; the "Today" button now hands `onNavigate` that midnight rather than the current time.
