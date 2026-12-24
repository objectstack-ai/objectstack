---
'@object-ui/components': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-tree': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
---

fix(ui): six page blocks drop a disabled package's withheld field instead of erroring

Clause-②: no
Metadata-protocol: none

When an admin switches OFF a package that adds a field to an object, the server withholds that field: any read that names it answers `400 INVALID_FIELD`. The data views (grid, kanban, calendar, gantt, map, timeline, list) already prune the withheld field from their read and show the "left out" notice. Six page blocks did not — they named the field on the wire and drew a raw error box:

- **`object-metric`** (`ObjectMetricWidget`) and **`element:number`** — the aggregate's filter is pruned of withheld fields before the read; the notice names what was left out. When the aggregate's own field is the withheld one, the block shows the notice sentence in place of the number.
- **`object-tree`** (`ObjectTree`) — the query filter, column filters and cell filters drop withheld fields; the notice is drawn above the tree. When the parent (hierarchy) field is withheld, the tree shows the notice in its place.
- **`record:related_list`** (`RecordRelatedListRenderer`) and **`record:line_items`** (`LineItemsPanel`) — the panel's own filter and its columns drop withheld fields; the notice names them. When the master-detail relationship field the panel is built around is withheld, the panel shows the notice in its place rather than reading.
- **`record:reference_rail`** — a rail entry whose relationship field is withheld shows the notice on its card and issues no read for it; the other entries load as before.

Dropping a withheld field from a filter does widen the result set — the clause that named it no longer narrows the read — so a block can show MORE records than before; the notice is what makes that widening visible, telling the reader a filter was dropped rather than letting rows appear unexplained. A withheld field is never silently ignored. The notice reuses `WithheldFieldsNotice`, and the field comes back when the package is enabled.
