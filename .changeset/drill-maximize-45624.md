---
"@object-ui/plugin-dashboard": minor
---

feat(plugin-dashboard): the window behind a dashboard number can be maximized

Clause-②: no
Metadata-protocol: none
<!-- adr-0087: not-required (no-migration-prescription) no metadata key is added, removed or read differently -->

A button in the head of the window that lists the records behind a dashboard number, a chart mark, a report cell or a page's metric or pivot block makes the window fill the page, and the same button brings it back. The list stays as it is: sort, conditions, added columns. The window opens in its normal size every time, and on a phone, where it fills the screen already, there is no button.

The button takes the place of "Open in list", which was missing wherever a condition reached a related record. A page block's `drillDown.target: 'navigate'` still opens the object's list page, and the page block `object-chart` keeps its own "Open in list".
