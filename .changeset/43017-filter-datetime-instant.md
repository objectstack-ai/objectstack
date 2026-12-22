---
'@object-ui/core': patch
'@object-ui/components': patch
'@object-ui/plugin-list': patch
'@object-ui/app-shell': patch
---

fix(ui): a time typed in a list filter is the time the page shows

Clause-②: yes (widening)
Metadata-protocol: none

A filter on a date-time field stored the clock a person typed with no time zone, and the server reads such a text as UTC. In a Shanghai workspace a filter from 12:30 AM started at 8:30 AM, so the list missed rows of the typed range and showed rows outside it. The filter then named a third time, read on the browser's clock.

- **New filters.** The filter panel and the advanced filter store the instant of the time typed, in the workspace's time zone. The list, its record pages and the filter now name one time.
- **Saved filters.** A filter saved with no zone is sent exactly as it was saved and returns the same rows. It now shows the time the server has always used for it, in the workspace's zone, so its text can change. Enter the time again to filter by the time you meant.
- **Changing the field of a filter row.** A date-time value moved to a date field becomes the day it was shown on.

`@object-ui/core` exports `zonelessDateTimeAsUtc`: it reads a date-time text that has no zone as UTC, the way the server does, and hands every other value back.
