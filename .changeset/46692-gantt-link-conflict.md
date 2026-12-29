---
"@object-ui/plugin-gantt": patch
---

Clause-②: no
Metadata-protocol: none

Drawing, removing or retyping a link in the gantt no longer deletes a link somebody else saved since the chart was read. The write carries the version the chart read; when the record has moved on, the same one change is made to its current list and sent once more. If that is stale too, or the other person changed this very link, nothing is written and the message says the record was modified by someone else. A record that carries no `updated_at` is still written without this check. Several links edited in quick succession are written one after the other.
