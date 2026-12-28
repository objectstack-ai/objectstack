---
'@object-ui/plugin-report': minor
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
---

feat(report): a report can leave out the rows whose every number is 0

Clause-②: no
Metadata-protocol: none

A report with `hideZeroRows: true` does not list a row whose every number is 0, on the page and in the exported file. A cross-tab row is left out whole and a listed row keeps its zero cells. The embedded chart leaves out a category whose every drawn number is 0, except a line, area, radar or combo chart, which keeps every category.

The report builder has a switch for it under **Group by** ("Hide rows where every number is 0"), in every shipped language. Turning it on turns off "Show groups with no records", which the schema refuses beside it. In Studio, switching a report to **Joined** clears the key with the other keys a joined report refuses.
