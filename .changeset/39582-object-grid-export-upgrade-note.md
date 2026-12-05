---
'@objectstack/spec': patch
---

docs(spec): the `list-view-export-on-by-default` upgrade note now covers page object grids

Clause-②: no
Metadata-protocol: none

The upgrade-guide entry `list-view-export-on-by-default` used to say that an `object-grid` page component still offers export only when it declares `exportOptions`. That stopped being true in this same release. The entry now says that an `object-grid` page component that names an object reads an absent `exportOptions` the same way a list view does: it offers `csv` and `json` by default, and `xlsx` only where it lists it in `formats`. Declare `exportOptions: { formats: [] }` on it to turn its export off. A grid that names no object offers export only when it declares the block. The entry's headline and its check step now name the grid too: an `object-grid` page component that names an object has the same two off switches as a list view (`exportOptions: { formats: [] }` on it, or the object's `userActions.exportCsv: false`), and the same `allowExport` check per permission set. Only the text changed: no behaviour changes and no new upgrade entry is added.
