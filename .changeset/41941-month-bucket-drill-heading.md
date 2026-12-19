---
'@object-ui/plugin-dashboard': patch
---

fix(plugin-dashboard): a month bucket's drill dialog is headed with the label its chart tick shows

Clause-②: no
Metadata-protocol: none

Clicking a month bucket on a dashboard chart opened the drill dialog headed with the bucket's raw key (`2026-11`) while the chart's axis showed `Nov 2026` for the same bucket. The heading now reads the axis label, in the same display locale. The dialog still lists the same records under the same filter chips, and a category that is not a month key (a status label such as `In Review`, a day, a quarter) keeps the heading it had. No metadata changed. Nothing to migrate.
