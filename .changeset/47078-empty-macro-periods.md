---
'@object-ui/core': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-charts': patch
---

fix(plugin-dashboard,plugin-charts): an opening or closing balance still shows on a day that leaves its date macros without a period

Clause-②: no
Metadata-protocol: none

A dataset-bound widget or chart reads the date macros of its filter in the browser. On the 1st of a month `{current_month_start}` to `{yesterday}` then reached the server as two dates the wrong way round, which it refuses for a `balance` measure. Such a period is now sent as it was written, and the server answers it. Dates a reader types the wrong way round are still sent as typed, and the widget shows the server's message. `@object-ui/core` exports `withEmptyMacroPeriodsAsWritten` for this.
