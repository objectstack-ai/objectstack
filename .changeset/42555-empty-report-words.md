---
'@object-ui/plugin-report': patch
'@object-ui/i18n': patch
---

fix(plugin-report): a report without rows says "No data", in the reader's language

Clause-②: yes (widening) — five new message keys under `report`: `noMeasures`, `chartTypeUnsupported`, `sourceUnsupported`, `nothingToDisplay` and `dateRange.dimensionWithoutField`
Metadata-protocol: none

- A summary, matrix or joined report whose query found no rows showed "The dataset returned no rows for this report's scope.", in English in every language, and readers took it for a failure. It now says "No data" in the reader's language. In a joined report each empty block says it under its own title.
- While a report or its chart loads, "Loading…" and "Loading chart…" are translated too.
- So are the other fixed English texts of a report: a report with no measure chosen, a chart type that cannot be drawn, a data source that does not support reports, a date dimension without a field, and the Print and Refresh buttons of the report viewer, with the names a screen reader reads.
- In the report viewer, the group of rows without a value is called "(None)", as on a chart. It was "(empty)".

Nothing to migrate.
