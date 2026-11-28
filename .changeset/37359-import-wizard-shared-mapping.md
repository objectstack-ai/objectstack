---
'@object-ui/plugin-grid': patch
'@object-ui/i18n': patch
---

feat(plugin-grid): the import wizard can save its column mapping as a shared mapping, and offers Manage beside Saved mapping

Clause-②: no
Metadata-protocol: none

`ImportWizard` takes two new optional props. `onSaveSharedMapping(draft)` is the host's door for saving a shared `mapping` item: when it is passed, the preview step offers "Save as shared mapping", which asks for a name and sends the columns mapped by hand (each column's header → its field), the write mode and, for update or upsert, the match fields as `upsertKey`, with `sourceFormat: 'csv'`. The other import options stay with the import that set them. A mapped column whose header is blank or shared with another column cannot be saved, because the import door finds a column by its header; the save says which headers to rename. The saved mapping joins the Saved mapping list at once. `onManageMappings()` puts "Manage" beside the Saved mapping list. Without the props nothing changes. `SavedMapping` and `SharedMappingDraft` are exported as types. New `grid.import.*` strings in every language pack.
