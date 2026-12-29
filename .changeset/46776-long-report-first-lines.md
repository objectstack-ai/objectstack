---
'@object-ui/core': patch
'@object-ui/plugin-report': patch
---

perf(report): a report of 10,000 lines shows its first lines at once

Clause-②: no
Metadata-protocol: none

A `tabular` or `summary` report drew all of its lines before it showed any. With
10,000 lines, three groupings and eight measures the page stayed empty for about
five seconds after the answer had arrived. Now the first 100 lines are drawn at
once and all the others follow, with the total under the last one. Every line is
in the page when it is done: scrolling, the browser's own search, the export and
the printed page have them all, and a print asked for in between waits for them.

Most of that time was one `Intl.NumberFormat` built for each number. Numbers
drawn by `formatDisplayNumber` and `formatMeasure` now share one for each locale
and format, with the same text as before, so lists, dashboards and charts gain
from it too.
