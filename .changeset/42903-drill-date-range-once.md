---
'@object-ui/plugin-dashboard': patch
---

fix(plugin-dashboard): a dashboard drill lists its date range once

Clause-②: no
Metadata-protocol: none

Opening the records behind a widget that compares with an earlier period listed one date range twice in the filter bar: "≤ Dec 31, 2026" beside "before Jan 1, 2027", and on a date-time column the same range again 8 hours apart in an organization at UTC+8. The drill now keeps the range the number was counted by and drops the widget filter's restatement of it. That range is shown once, a date-time bound in the display time zone, and "Open in list" receives it once too. The listed records do not change. A range on another field, and a different range on the same field, both stay.
