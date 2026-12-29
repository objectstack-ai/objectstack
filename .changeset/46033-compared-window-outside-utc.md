---
'@objectstack/spec': minor
'@objectstack/service-analytics': patch
'@object-ui/core': patch
'@object-ui/plugin-charts': patch
'@object-ui/plugin-dashboard': patch
---

fix(service-analytics,ui): a comparison with an earlier period names the same days on the server and in the Console, outside UTC too

Clause-②: yes (widening)
Metadata-protocol: semantic
Skills-docs: updated here — ui/packages/plugin-dashboard/SKILL.md; no published skill says how a window written with times is read

<!-- adr-0087: not-required (no-migration-prescription) no spec key, stored value or metadata shape changes; a wrong comparison figure is corrected -->

A dashboard chart, tile or report that compares with the period before could compare with other days than the ones just before its own. Two spellings of a window were affected; the date words and plain dates most widgets use were not, when both ends are written that way.

- **A window written with times, in a workspace outside UTC.** In Shanghai, March written as `2026-02-28T16:00:00Z` to `2026-03-31T15:59:59.999Z` was compared with 27 January to 27 February on a dataset, and with nothing on an object. It is now compared with February, over a change of the clock too. A window that is whole days in UTC only is compared with the UTC days before it.
- **A window that starts partway through a day** is compared with the same length of time just before it on a dataset. It used to be compared with whole days, and still is when the answer is cut into days, weeks or longer, so that the parts add up to their total. With `previousPeriod` a tile or a chart on an object still draws no comparison for it; with `previousYear` a window of date words is compared with the same hours a year earlier, as before.
- **`$gt` with a bare day on a `datetime` field**, on a tile or a chart on an object: the window starts on that day, as the server counts it. One day was counted in both periods.
- **`previousYear` beside a hand-picked date that cannot move**, a bound on a date field with an open end or inside `$or`, with no closed window in the filter: no comparison is drawn on an object. The date stayed where it was, so records could be compared with themselves. `$ne`, and a date written in a text field, count as no such date.
- The comparison number of a dataset offers no drill-through where the earlier window ends at a time instead of on a day of the workspace: a window of UTC days in another zone, and one that starts partway through a day and is not cut into days or longer. No range of whole days names its records.
- In a workspace in UTC only the three points after the first change a figure.

**New in `@objectstack/spec`** (`shared` and `browser-safe`): `windowDays(start, end, timeZone?)` answers the days a window covers, and `windowBoundMs(bound, side, timeZone?)` the instant one bound names. The dataset executor and the Console read both. `shiftFilterByCompareTo`, `shiftRepeatedPeriod`, `comparedBucketPairing` and `compareToTrendLabelKey` of `@object-ui/core` take the fields of the object as a new last, optional argument (`CompareToFields`).
