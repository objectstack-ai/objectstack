---
'@object-ui/plugin-grid': minor
'@object-ui/plugin-list': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-designer': patch
'@object-ui/console': patch
---

feat(plugin-grid): an object table that declares no `exportOptions` offers export

Clause-②: no
Metadata-protocol: semantic

An `object-grid` used to draw its Export menu only when it declared `exportOptions`. A grid over an object now reads an absent `exportOptions` the way a list view does: as the empty block, offering the default formats, `csv` and `json`. `xlsx` is offered where the grid lists it in `formats` and the server stream delivers it, as before. A declared block behaves as before, and a grid that names no object still offers export only when it declares the block.

Who may export is unchanged. The permission set's `allowExport` grant reaches the grid through the object's effective `export` operation: a user whose permission sets do not grant it sees no Export entry, and the server refuses the export request. To keep a table without export, declare `exportOptions: { formats: [] }` on it; to take export off every surface of an object, set the object's `userActions.exportCsv: false`.

The platform's own screens that compose a grid declare `exportOptions: { formats: [] }` on the grid they build, so none gains an Export entry: the list page's grid (whose list toolbar keeps the one export door), the enlarged related list tab, the Studio metadata lists, the object manager, the field designer and the console's row-action dev page.
