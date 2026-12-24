---
"@object-ui/components": patch
---

Clause-②: no
Metadata-protocol: none

A table's column headers line up with their values, and an empty summary cell takes no width.

The drag handle of a header, invisible until hover, kept its 16px and a gap in the header's row, so in every table whose columns can be reordered the header text started 20px after the values of its column. The handle now shows on hover over the header's own padding, and the label does not move. A header still drags to reorder, and right-to-left pages follow the same rule.

The summary row padded the cell of every column. That gave the row actions, which are drawn over the last column in a column of no width, 24px of their own, and the scroll shadow of a wide related list stood 24px inside its box, across the last visible column. A summary cell with nothing in it has no side padding now, so the shadow stands at the edge.
