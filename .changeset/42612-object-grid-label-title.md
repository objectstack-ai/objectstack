---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): an `object-grid` draws its `label` as its title above its rows

Clause-②: no
Metadata-protocol: none

A page that stacks several `object-grid` blocks, each with a `label`, showed no title for any of them: the label reached the table only as a small muted caption under its last row, and a grid with no records drew none at all, so a reader could not tell the tables apart.

The label is now drawn as the grid's title, above its description and rows, in the style a chart's title takes: on the table, on the phone's card list, while the table loads and over an empty grid. An inline per-locale map draws the reader's language, as before, and a page bundle's translation of the label is drawn the same way. The title also names the grid's region for assistive technology. The caption under the rows is gone, so the label is drawn once. The deprecated `title` key, read only when `label` is absent, is drawn the same way.

A grid with no `label` (and no `title`) draws no title and looks as it did.
