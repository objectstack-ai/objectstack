---
'@objectstack/skills': patch
---

Clause-②: no
Metadata-protocol: none

The `objectstack-data` skill says which cells a pick in a line-item grid fills. It used to say that picking a record fills every sibling cell with a matching name. It now says that a pick fills an empty cell, one on a new line's untouched default, or one still holding an earlier pick's fill; that typed text and a saved line's values stay; and that clearing the lookup empties no cell, while the next pick still replaces the earlier fills.
