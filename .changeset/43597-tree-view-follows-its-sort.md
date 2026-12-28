---
'@objectstack/spec': minor
'@objectstack/lint': patch
'@object-ui/types': minor
'@object-ui/plugin-tree': patch
'@object-ui/plugin-view': patch
---

fix(ui,spec): a tree view draws its records in the view's sort order

Clause-②: yes (widening)
Metadata-protocol: added

A tree view ignored its sort: the grid of the same view was in order, the tree was in stored order, and the Sort control in the toolbar changed nothing. Records under one parent, and the top-level records, are now each drawn in the view's order, in the console and in Studio's view preview. A child stays under its parent. A tree with no sort reads as before.

- `object-tree` takes `sort`, the `[{ field, order }]` array that `object-grid`, `object-gantt` and the other data blocks take. It was refused as an unknown key. It orders fetched and inline rows alike.
- A page whose `object-tree` sorts by a field that the object does not have, or that cannot be sorted, is refused at save and by `os validate`, as on the other blocks that take a sort. The object is the one the tree reads: a tree that shows inline rows may sort by a key that only its rows have.
- A sort on a field that a disabled package withholds is left out of the read, and the notice above the tree names the field.
