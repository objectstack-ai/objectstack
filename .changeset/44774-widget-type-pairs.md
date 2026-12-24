---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

fix(studio): the dashboard card picker lists one entry for each drawing

Add card and the card's Type list offered Bar chart beside Column chart, and Metric beside KPI, and each pair drew the same picture. They now offer Bar chart and Metric only. A dashboard that stores `type: 'column'` or `type: 'kpi'` keeps it, draws as before, and its Type list still names it.
