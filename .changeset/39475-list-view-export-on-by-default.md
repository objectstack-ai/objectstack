---
'@objectstack/spec': minor
'@object-ui/plugin-list': minor
---

feat(plugin-list): a list view that declares no `exportOptions` offers export

Clause-②: no
Metadata-protocol: semantic

A list view used to offer its Export entry only when the view declared `exportOptions`, so most lists offered Import and no Export. A list view now reads an absent `exportOptions` as the empty block: the toolbar's Export button, the Display panel's export entries and the page bar's Import / Export menu offer the default formats, `csv` and `json`. `xlsx` is offered where a view lists it in `formats` and the server stream delivers it, as before. A declared block behaves as before.

Who may export is unchanged. The permission set's `allowExport` grant reaches the list through the object's effective `export` operation (`/me/permissions` `apiOperations`): a user whose permission sets do not grant it sees no Export entry on any list, and the server refuses the export request.

To keep a view without export, declare `exportOptions: { formats: [] }` on it. To take export off every view of an object, set the object's `userActions.exportCsv: false`.

An `object-grid` page component that names an object reads an absent `exportOptions` the same way: it offers `csv` and `json` by default, and `xlsx` only where it lists it in `formats`. Declare `exportOptions: { formats: [] }` on it to turn its export off.

The upgrade guide carries the change as the semantic entry `list-view-export-on-by-default`.
