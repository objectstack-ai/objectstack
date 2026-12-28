---
'@object-ui/plugin-report': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(report-builder): pick what a report's reader may filter by

Clause-②: yes (widening)
Metadata-protocol: none

The report builder has a **Reader filters** section, so a simple report with one metric gets its first `userFilters` on the screen and not in the report's source. It offers the dimensions the report panel offers, those that point to records, and removing the last one removes the key.

A report that has reader filters no longer leaves the builder for the panel: **Edit** opens a report in the same editor before and after it gets them. Reports the builder cannot hold (several metrics, columns across, joined blocks, a filter it does not offer) stay in the panel, which lists reader filters too.

Picking another data source removes the reader filters, as before, and a line under the picker now says so.

`ReportBuilder` takes two new optional props, `readerFilterDimensions` and `readerFilterDimensionsLoading`. A host that does not pass the first sees no new section.
