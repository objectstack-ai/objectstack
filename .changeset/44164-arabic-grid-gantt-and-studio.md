---
'@object-ui/plugin-grid': patch
'@object-ui/plugin-gantt': patch
'@object-ui/app-shell': patch
---

fix(ui): in Arabic, the last rows and lists stand on the right side: the grid's export menu, the gantt's context menus, the datasource page and Studio's status chip

Clause-②: no
Metadata-protocol: none

In the Arabic console:

- The icons of the grid's row height button and export menu, of the datasource page's buttons and of the change history's Revert button keep the same gap to the label as in English.
- The entries of the gantt's three context menus start at the right.
- In the list of an agent's earlier batches, the heads and the numbers stand over and under each other as in English.
- The read-only mark at the end of a Studio tab row folds to its icon only when the row has no room for its text. It was folded at every width.

A left-to-right console looks the same as before.
