---
'@object-ui/components': patch
'@object-ui/fields': patch
'@object-ui/types': patch
---

fix(ui): the hint of a list's cell is the text the cell shows, not the stored value

Clause-②: no
Metadata-protocol: none

Resting the mouse on a cell of a list showed the stored value: `own_use` for "Own Use", `H87` for "piece", `1200` for "€1,200.00", `0.45` for "45%", `2025-03-04` for "Mar 4, 2025". The hint is now read off the cell as it is drawn, in the language it is drawn in, so a text that is cut off can still be read whole. A cell that shows no text, such as a yes/no icon or the empty mark, has no hint, and masked and foreign-key cells still have none.

A unit code, a number with a unit and a date no longer carry the unit code or the stored instant as a hint of their own, on a list or on a record page.
