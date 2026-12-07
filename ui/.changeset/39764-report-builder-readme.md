---
"@object-ui/plugin-report": patch
---

Clause-②: no
Metadata-protocol: none

The package README documented `ReportBuilder` as removed in the 9.0 cutover while the package exports it. It now documents the exported builder and its props, including the `emptySource` slot (a host block under the data source picker, handed `pickSource`), and keeps the removal note for the pre-9.0 authoring parts that are really gone (`ScheduleConfig`, `ChartConfig`, the column and grouping editors, the drill-handler helpers).
