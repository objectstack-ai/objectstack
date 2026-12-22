---
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

The History tab in Studio and four pages in Setup show times by the workspace's time zone instead of the browser's (objectstack#43098).

- An entry on a metadata item's History tab now reads the same moment as the Audit log tab beside it.
- So do the connect and token-renewal times in Connector connections, the last-changed and last-verified times in Connector credentials, and the time a person's Slack account was linked.
- In the Recycle bin, both the time a record was deleted and the "Kept until" day follow the workspace's zone, so the day can differ from the one shown before. They are now written as list columns write a time and a date (`Dec 22, 2026 5:04 am`, `Jan 1, 2027`), without seconds.
- In locales written on a 24-hour clock, these times use the 12-hour clock of the `datetime` columns.
- A package's Publish history that is already on screen is drawn again when the workspace's zone arrives.
