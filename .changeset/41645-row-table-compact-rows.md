---
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/plugin-grid': patch
---

fix(app-shell): a page's row-table draws the object grid's compact 36px rows

Clause-②: yes (widening)
Metadata-protocol: none

A `row-table` block on a page drew its rows with the base table's spacing, about 52px a row under a 48px header, while an object list beside it draws compact 36px rows under a 36px header. The block now draws the list's compact row: every body cell, the row-actions cell included, takes the grid's compact cell classes (36px floor, 12px side inset, 14px text) and every header cell the grid's compact header (36px, 12px text). Badge chips and the row-actions menu stay vertically centred. On a phone, a row still grows to fit text that wraps and the row-actions menu's 44px touch target.

`@object-ui/plugin-grid` exports the classes as `OBJECT_GRID_COMPACT_CELL_CLASS` and `OBJECT_GRID_COMPACT_HEAD_CLASS`, from the package root and from the side-effect-free `@object-ui/plugin-grid/core` subpath. The object grid's own compact row reads the same cell class, so the grid's rendered classes do not change. Nothing an author can write changes.

`@object-ui/console` takes the new module into its `plugin-grid-core` chunk group in `vite.config.ts`, so the eager shell still does not pull the whole grid chunk into every first load; no behaviour of the console changes.
