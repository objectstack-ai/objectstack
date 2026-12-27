---
'@objectstack/spec': minor
'@object-ui/core': minor
'@object-ui/i18n': minor
'@object-ui/plugin-dashboard': minor
'@object-ui/plugin-charts': minor
'@object-ui/plugin-report': minor
---

feat(ui)!: a tile or chart on a hand-picked range compares with the days before it, and every comparison names the period it compares with

Clause-②: yes (widening)
Metadata-protocol: semantic
Skills-docs: follow-up owed — skills/objectstack-ui/rules/dashboards.md (the `previousPeriod` row of its comparison table)

<!-- adr-0087: not-required (no-migration-prescription) the return type of one Console helper changed; no spec key, metadata or stored row is touched, and the compiler reports the break at the caller -->

The `object-metric` tile and the `object-chart` page block, which count their own object's records, now read the same rule as a chart over a dataset: a window of whole calendar months steps back by that many months, any other window by its number of days.

- **A hand-picked range is compared.** 3 to 20 March used to be compared with itself and read "0%". It is now compared with 13 February to 2 March. Windows written with date words keep their answers for a day, a week, a month, a quarter, a year and the rolling ranges.
- **No window, no comparison.** A filter that dates nothing, leaves one end open or states two hand-picked windows on different fields draws its number alone. A filter with no date, or with two hand-picked windows, used to be compared with itself.
- **One set of words.** A tile, a chart legend, a table column and a report now read "vs previous month", "vs previous quarter", "vs previous year" or "vs previous period" over the same window, in every language of the console. A dataset chart over a month read "vs previous period", and an `object-chart` read "Previous month" in English in every language. "Previous" replaces "last" and "this": the window compared need not be the current one.
- **A value the earlier window does not have stays empty.** An average with no records before it is a gap in the chart and gives a tile no change figure. It was read as 0.

**BREAKING** for code that calls `shiftFilterByCompareTo` of `@object-ui/core`: it returns `T | undefined`, where it returned `T`. `undefined` means that a `previousPeriod` has no window to step back. TypeScript code that uses the result as a filter no longer compiles; plain JavaScript that passes it on queries every record. Fix: check for `undefined` and draw no comparison.

`previousYear` keeps its answers. `@object-ui/core` adds `COMPARE_PERIOD_LABELS`, `ComparePeriodLabelKey`, `comparePeriodLabelKey` and `shiftRepeatedPeriod`. The translation keys `dashboard.trend.vsPreviousMonth`, `vsPreviousQuarter` and `vsPreviousYear` are new; `vsThisMonth` and `vsThisQuarter`, which nothing reads any more, are gone.
