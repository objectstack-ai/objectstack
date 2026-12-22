---
'@object-ui/plugin-gantt': minor
'@object-ui/plugin-timeline': minor
'@object-ui/app-shell': patch
'@object-ui/types': patch
'@objectstack/spec': minor
---

fix(ui): the gantt, the timeline and the permission-set adjustment log read date-times in the workspace's time zone, not the browser's

Clause-②: no
Metadata-protocol: semantic

A date-time is an instant, and the console shows it in the workspace's time zone (`timezone` from `GET /api/v1/auth/me/localization`). Three places still used the browser's zone, so a person in Los Angeles working in a Shanghai workspace saw a task start on one day in the gantt and on the next day on its record page. No stored value changes, and a date-only value stays on its own day in every zone.

- **Gantt.** A gantt view that sets no `timeZone` now runs its calendar (day columns, bars, the today line, labels, the resource view) in the workspace's zone. Before, it ran in each viewer's browser zone. Dragging or resizing a bar writes the moment that calendar shows. A view that sets `timeZone` keeps its own zone, and the resource view now follows it too. A bar whose date falls near a daylight-saving change of either zone is now placed and written at the right hour; it could be an hour off.
- **Timeline.** Entries are printed and bucketed (Today, Tomorrow, This week, …) by the workspace's day, and the gantt variant's axis and its default "today" follow it. `dateFormat: 'iso'` now prints that same day; it printed the UTC day.
- **Permission-set adjustment log.** The time of each adjustment is printed in the workspace's zone.

For a host that renders the gantt itself:

- `ObjectGantt` now hands `onBeforeTaskUpdate` dates in the chart's zone also on a chart with no `timeZone`, wherever the page declares a workspace zone. Read with local getters, they give the day and hour the chart shows, as they already did on a chart that sets `timeZone`. They were real instants, so a guard that stores them, or compares them with an instant, is now off by the difference between the two zones.
- `makeTzShift`, which the package does not export from its entry point, now returns `identity: boolean` in place of `delta: number`, and its result has the type `TzShift`. Code that read `delta === 0` reads `identity`.

A renderer mounted without a localization provider keeps the browser's zone. To keep a gantt view on another calendar, set its `timeZone`.
