---
"@object-ui/app-shell": patch
"@object-ui/plugin-detail": patch
---

A child table that a field group places now follows the group's own keys on two more pages. The approval page shows the group's `tableColumns`, ahead of the list's own columns. The record page hides the table when the group's `visibleWhen` is false. A record tab that holds only that table is hidden with it.
