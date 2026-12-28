---
'@objectstack/spec': minor
'@objectstack/service-analytics': patch
---

feat(service-analytics): "previous period" compares a month with the month before, a quarter with the quarter before and a year with the year before

Clause-②: yes (widening)
Metadata-protocol: semantic
Skills-docs: follow-up owed — skills/objectstack-ui/rules/dashboards.md (the `previousPeriod` row of its comparison table)

**Comparison figures of month, quarter and year windows change at the upgrade**, on dashboard charts, number tiles, tables and reports that compare with the previous period. No stored record changes, and nothing needs to be rewritten.

- **What changes.** March used to be compared with the 31 days before it, 29 January to 28 February. It is now compared with February, 1 to 28. A window of whole calendar months (it starts on the first day of a month and ends on the last day of a month) steps back by its number of months; the second quarter is compared with the first, 2025 with the whole of 2024.
- **What does not.** Any other window (a week, the last 30 days, hand-picked dates) is still compared with the same number of days just before it. On the days the last 30 or 90 days are exactly whole months, they are compared as whole months. `previousYear` is unchanged.
- **On a chart cut by month**, December is compared with the whole of November. It was compared with 31 October alone, and November was left out.
- **On a chart cut by day**, day 1 is compared with day 1. When the month before is shorter, the last days have no day to compare with, and the comparison is empty there (29 to 31 March against February): the line stops, it does not fall to 0. When it is longer, its last days are not drawn.
- **A day, week or month the earlier window does not have answers no comparison**, `null` in `MEASURE__compare`, for every measure and for `previousYear` too (29 February). A count or a sum used to answer 0 there, which read as "nothing was sold that day". A day the earlier window does have, with no records in it, still answers 0.
- **An explicit window written with times** (`2026-03-10T00:00:00Z` to `2026-03-12T23:59:59.999Z`) is read as the days it covers, three here. It was compared with four.
- **There is no switch back.** A whole month can no longer be compared with the 31 days before it; an author who titled a widget "vs last month" now gets last month.

New in `@objectstack/spec/shared` and `@objectstack/spec/browser-safe`: `previousWindow(start, end)`, the one statement of the rule. It takes two inclusive `YYYY-MM-DD` days and answers the window before them, with `months` when it stepped back by whole months.

Not in this change: the `object-metric` and `object-chart` page blocks work out their earlier window in the Console and still compare a hand-picked range with itself.
