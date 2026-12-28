---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): pick a report's reader filters from a list

Clause-②: yes (widening)
Metadata-protocol: none

The report panel (a report's **Edit** panel and the one in Studio) shows **Reader filters** under **Group by**. It is a list picked from the dimensions of the bound data source, and it offers only those that point to records, which are the ones a report accepts in `userFilters.dimensions`. Before, the names were typed by hand. Removing the last one removes the key. **Edit** opened a simple report with one metric in the report builder, which has no such setting; a report that has reader filters opens in the panel now. A simple report with one metric still opens in the builder, so its first `userFilters` is written in the report's source.

In Studio, the preview reads the data source's definition from the draft, as its numbers already do, so a dimension that is not published yet shows its filter too, once the field it reads is published.
