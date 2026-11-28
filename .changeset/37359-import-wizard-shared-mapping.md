---
'@object-ui/plugin-grid': patch
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
---

feat(plugin-grid, app-shell): an administrator can save the import wizard's column mapping as a shared mapping, and Manage opens the object's mapping list

Clause-②: yes (widening)
Metadata-protocol: none

`ImportWizard` takes two new optional props. `onSaveSharedMapping(draft)` is the host's door for saving a shared `mapping` item: when it is passed, the preview step offers "Save as shared mapping", which asks for a name and sends the columns mapped by hand (each column's header → its field), the write mode and, for update or upsert, the match fields as `upsertKey`, with `sourceFormat: 'csv'`. The other import options stay with the import that set them. A mapped column whose header is blank or shared with another column cannot be saved, because the import door finds a column by its header; the save says which headers to rename. The saved mapping joins the Saved mapping list at once. `onManageMappings()` puts "Manage" beside the Saved mapping list. Without the props nothing changes. `SavedMapping` and `SharedMappingDraft` are exported as types. New `grid.import.*` strings in every language pack.

In the app, the list page passes both doors only to the reader who may share a view (an administrator holding `manage_metadata`), and never to the identity import. The save probes the name first and refuses one a mapping already holds; then it saves the mapping into a package of the app and publishes it at once. When no package of the app can be had the person picks or creates one, and a cancelled pick writes nothing; a system app is refused. Manage opens Studio's mapping list across every package, narrowed to the object by a new `targetObject` list param, shown as a chip whose × shows every object again.
