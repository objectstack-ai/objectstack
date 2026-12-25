---
"@object-ui/plugin-form": patch
---

Clause-②: no
Metadata-protocol: none

A `record:line_items` table takes no line until the saved ones were read. When the first read failed, the table used to stand empty and editable, and saving one new line replaced the document's stored total with that line's amount.

- When the first read fails, "Failed to load line items" with a Retry button stands in the table's place, with the server's words when it answered. *Save* is off, and neither lines nor their total are written.
- The same holds for a panel that moves to another record whose read fails, and for a panel with no data source to read with.
- When a request got no answer, the browser's own text ("Failed to fetch") is no longer shown.

A record without lines, and a failed re-read over lines that were read, behave as before.
