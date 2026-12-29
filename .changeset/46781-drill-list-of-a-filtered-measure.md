---
'@object-ui/plugin-report': patch
'@object-ui/core': patch
'@object-ui/plugin-dashboard': patch
---

fix(report): the list behind a filtered number shows the field that is added up

Clause-②: yes (widening)
Metadata-protocol: none

A click on a number of a report opens its records with the fields the number is made of. When the measure has a `filter`, the added-up field was missing, and "is not null" on it stood above the list as a condition of its own. Both now work as on a dashboard: the field is a column, and the condition is not shown. Reports and dashboards read the measured fields with one function, `measuredFieldsOf` in `@object-ui/core`.
