---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

fix(studio): the dashboard card picker lists one entry for each drawing

Add card and the card's Type list offered Bar chart beside Column chart, and Metric beside KPI, and an author could not tell which to pick: Bar and Column drew the same chart, and Metric and KPI showed the same number. They now offer Bar chart and Metric only. A dashboard that stores `type: 'column'` or `type: 'kpi'` keeps it, draws as before, and its Type list still names it.
