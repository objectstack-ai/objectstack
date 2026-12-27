---
'@object-ui/plugin-view': patch
---

fix(plugin-view): a gantt, tree or timesheet view drawn by `ObjectView` shows the records the view's filter admits

Clause-②: no
Metadata-protocol: none

`ObjectView` builds the node itself when its host passes no `renderListView`, which is how Studio previews a view. The gantt, the tree and the timesheet query for themselves from that node, and the node carried neither the view's filter nor its sort, so each drew every record of the object while the grid, board or timeline of the same view drew the filtered ones.

The three nodes now carry the filter, and the gantt node the sort, by the precedence the other view types use: the named view's own, then the host `views` entry's, then `table.filter` / `table.sort`. A tree is still drawn unsorted: `object-tree` declares no `sort` key.
