---
'@object-ui/components': patch
---

fix(components): a resizable layout's panels and a form's field panes open at the percentages their author wrote

Clause-②: no
Metadata-protocol: none

A `resizable` layout's panel `defaultSize` / `minSize` / `maxSize` are authored as percentages of the group, but they reached the panel library as bare numbers, which it reads as pixels: a "40 / 60" split opened as a 40 px sliver beside one wide pane, and a `minSize: 20` floor was 20 px. They are now handed over as percentages, so `defaultSize: 40` opens at 40 % of the group. A form's field panes (`fieldPanes`) already resolved to percentages; they now say so explicitly with a `%` unit. A size written as a string that already carries a unit (`'240px'`) is passed through unchanged.

No prop or metadata changed: the authored value is still a number. Nothing to migrate.
