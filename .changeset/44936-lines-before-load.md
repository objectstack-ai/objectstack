---
"@object-ui/plugin-form": patch
---

Clause-②: no
Metadata-protocol: none

An edit form with line items takes no line before the saved ones have loaded. *Add line* used to work at once, and the first read then replaced the rows, so a line typed on a slow connection disappeared without a word.

- While the lines load, the grid says "Loading…" and *Add line* is disabled. The grid no longer says "No items yet" about lines that were not read, and the subtotal, tax and total show "—" instead of 0.
- When the read fails, the form says "Failed to load line items" and offers Retry, instead of an empty grid.
- A save made while the lines load, or after their read failed, writes the header alone. It used to write 0 over a stored total that is summed from the lines.
- When the form moves to another record, the lines of the record before are not shown or saved under it, and a row editor open on one of them closes.
- Lines that have loaded are not replaced over an unsaved edit when the form's line-item configuration is resolved again.

A create form reads no lines and works as before.
