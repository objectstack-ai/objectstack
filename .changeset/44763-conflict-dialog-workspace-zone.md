---
'@object-ui/plugin-form': patch
---

fix(ui): the Save conflict dialog shows the other person's save time in the workspace's time zone

Clause-②: no
Metadata-protocol: none

When two people save the same record, the dialog's "Their save" line was formatted in the browser's time zone, so it could stand hours away from the times on the page behind it. It now reads in the workspace's time zone, in the same form as a date and time cell (`Dec 24, 2026 4:22 pm`). A version that carries no zone mark is read as UTC, as the server reads it, instead of as the browser's local time.
