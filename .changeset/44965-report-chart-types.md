---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

fix(studio): the report designer lists one name for the bar chart

The chart type list of a report offered Bar chart beside Column chart, and both drew the same chart. It now offers Bar chart only. A report that stores `chart.type: 'column'` keeps it, draws as before, and its list still names it.
