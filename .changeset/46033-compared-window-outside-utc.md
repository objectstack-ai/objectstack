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

A dashboard chart, tile or report that compares with the period before could compare with other days than the ones just before its own. Two spellings of a window were affected, and the date words and plain dates most widgets use were not.

- **A window written with times, in a workspace outside UTC.** In Shanghai, March written as `2026-02-28T16:00:00Z` to `2026-03-31T15:59:59.999Z` was compared with 27 January to 27 February on a dataset, and with nothing on an object. It is now compared with February, over a change of the clock too. A window that is whole days in UTC only is compared with the UTC days before it.
- **A window that starts partway through a day** is compared with the same length of time just before it on a dataset. It used to be compared with whole days. A tile or a chart on an object still draws no comparison for it.
- **`$gt` with a bare day on a `datetime` field**, on a tile or a chart on an object: the window starts on that day, as the server counts it. One day was counted in both periods.
- **`previousYear` beside a hand-picked date that cannot move**, one with an open end or inside `$or`, with no closed window in the filter: no comparison is drawn. The date stayed where it was, so most of the records were compared with themselves.
- In a workspace in UTC only the last three change a figure.

**New in `@objectstack/spec`** (`shared` and `browser-safe`): `windowDays(start, end, timeZone?)` answers the days a window covers, and `windowBoundMs(bound, side, timeZone?)` the instant one bound names. The dataset executor and the Console read both. `shiftFilterByCompareTo`, `shiftRepeatedPeriod`, `comparedBucketPairing` and `compareToTrendLabelKey` of `@object-ui/core` take the fields of the object as a new last, optional argument (`CompareToFields`).
