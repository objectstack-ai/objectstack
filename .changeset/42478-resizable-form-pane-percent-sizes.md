---
'@object-ui/components': patch
---

fix(components): a resizable layout's panels and a form's field panes open at the percentages their author wrote

Clause-②: no
Metadata-protocol: none

A `resizable` layout's panel `defaultSize` / `minSize` / `maxSize` are authored as percentages of the group, but they reached the panel library as bare numbers, which it reads as pixels. A split whose sizes add up to 100 happened to look right, because the library scales the panels against each other; anything else did not: a `defaultSize: 30` panel beside an unsized one opened about 30 px wide, and a `minSize: 20` floor was 20 px, so the divider could be dragged until the panel all but vanished. They are now handed over as percentages, so `defaultSize: 40` opens at 40 % of the group. A form's field panes (`fieldPanes`) already resolved to percentages; they now say so explicitly with a `%` unit. A size written as a string that already carries a unit (`'240px'`) is passed through unchanged.

No prop or metadata changed: the authored value is still a number. Nothing to migrate.
