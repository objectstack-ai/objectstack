---
'@object-ui/plugin-grid': patch
'@object-ui/plugin-detail': patch
---

feat(plugin-grid): a related list's enlarged table has no Actions column, and an overflowing list shows its row actions at the row's right edge instead of beside the name column

Clause-②: yes
Metadata-protocol: none

A related list's enlarged table (on the record page's related tab, in its right rail and in the drawer) no longer draws an "Actions" column; the related list's plain data-table and compact faces keep their row actions as before. In the enlarged table, a row's actions show in a small cluster at the row's right edge while the pointer is over the row, while the row holds the keyboard focus and while its "⋮" menu is open. On a touch device with no hover, the "⋮" is always shown. Before, in the record page's narrow right rail, the related list's table almost always overflowed, and the Actions column was drawn second, between the name and the next data column, taking a column's width where there was least to spare.

A list grid whose table overflows its box now uses the same row-edge cluster. It no longer moves the Actions column into the frozen zone right after the name column (the placement objectstack#35446 chose). Nothing covers a data column at rest, which is what #35446 asked for. A list whose table fits keeps the right-edge Actions column with its inline buttons, and returns to it when it is widened again.

- The cluster holds the row's "⋮" menu and, when the row has a primary action with an icon, that action as an icon button named by its label (shown in a tooltip). A primary action without an icon is the first item in the menu. Every action a row offered before is still reachable.
- The Actions header has no visible text and no width. Its "Actions" label is kept for screen readers.
- An author's own right-pinned columns are unchanged. The cluster sits over the last visible column's right edge only while it is shown.
- `ObjectGrid` takes a new optional host prop, `rowActionsPlacement: 'column' | 'overlay'` (default `'column'`). It is passed by the host component, never authored in metadata. `RelatedList` passes `'overlay'` for its enlarged face.
