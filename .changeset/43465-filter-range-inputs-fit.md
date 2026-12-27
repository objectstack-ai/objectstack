---
'@object-ui/plugin-list': patch
---

fix(ui): both ends of a custom range fit the list filter panel

Clause-②: no
Metadata-protocol: none

In the filter panel of a list, the second input of a custom date-time range ran past the panel's edge on a desktop and was cut off on a phone. On a desktop a date range ran past it too. The two inputs now share a line only when both fit; otherwise each takes a line of its own. A time range, and a date range on a phone, look as before.
