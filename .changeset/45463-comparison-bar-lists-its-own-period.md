---
'@object-ui/data-objectstack': patch
'@object-ui/plugin-charts': patch
'@object-ui/plugin-dashboard': patch
'@objectstack/service-analytics': patch
'@objectstack/spec': minor
---

fix(plugin-charts,plugin-dashboard,service-analytics): a click on a bar of the comparison period lists that period's records, and a chart group with an alias reads the same on the axis

Clause-②: yes (widening): a dataset answer gains the optional member `compareDrillRanges`
Metadata-protocol: added

- On a chart that compares with the period before or the year before, a click on a bar of that earlier period lists the records the bar counts, and the heading names the period. A chart over an object listed the current period's records. A dataset chart on a dashboard opened nothing.
- `POST /analytics/dataset/query` answers `compareDrillRanges` for a selection with `compareTo`: per row, the date ranges its `<measure>__compare` numbers counted, shaped as `drillRanges`. A caller that does not read it sees no other change.
- A chart over an object with two empty groups (no value, and an empty text) matches each with its own group of the earlier period.
- A chart group with an `alias` shows the month name or the option's label on the axis, as the same group does without one. It showed the stored value.
