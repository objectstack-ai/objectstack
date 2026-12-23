---
'@object-ui/plugin-form': patch
---

fix(plugin-form): a stale save of a record page's line grid asks before it overwrites

Clause-②: no
Metadata-protocol: none

When two people edited the same line in the line grid of a record page (`record:line_items`), the second save replaced the first person's value and reported success. The second save now opens the Save conflict dialog, with **Keep editing** and **Overwrite**, as the record form's save does.

- Every changed or removed line is checked against the version the grid read, or the version its own last save returned.
- A `totalField` total is checked against the version of the page's record. When the grid's parent is not the page's record, the total is written unchecked, as before.
- **Keep editing** writes nothing and keeps the edited lines.
