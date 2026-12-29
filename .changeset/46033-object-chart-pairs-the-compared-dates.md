---
'@object-ui/core': patch
'@object-ui/plugin-charts': patch
'@object-ui/plugin-dashboard': patch
---

fix(plugin-charts): an object chart grouped by the date it compares by draws both periods side by side

Clause-②: yes (widening)
Metadata-protocol: none

A chart over an object, grouped by day, week, month, quarter or year and compared with the period before, drew the earlier groups after the current ones: February stood after March, and six weeks ran in a row where two lines over one month were asked for. Each earlier group is now drawn beside its counterpart, by the rule a dataset chart already follows. The n-th group of the earlier period goes with the n-th of the current one, and with `previousYear` the day, week or month that holds the same date one year on. A window of date words can start on another date a year earlier (this week, or the last 7 days past a 29 February); its days and weeks go n-th with n-th too. A group with no counterpart (29 to 31 January beside February) is not drawn. A click on the comparison still lists the records of the earlier group, and `${event.category}` in an authored drill filter still reads that group. The heading of that list names the group the comparison is drawn beside: "Jan 2026 × vs previous month" now reads "Feb 2026 × vs previous month" and lists January.

Drawn as before: a chart grouped by any other field, one grouped by the compared date itself without day, week, month, quarter or year, and one whose filter leaves an end open (`{ $gte: '{current_year_start}' }`), which still draws the earlier groups after the current ones.

New in `@object-ui/core`: `comparedBucketPairing(filter, compareTo, field, granularity, now?)` answers which current date group an earlier one goes with.

The guide of `@object-ui/plugin-dashboard` said in one place that a widget whose filter dates nothing shows an error. It shows its number without a comparison, and the guide now says so in both places.
