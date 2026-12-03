---
'@objectstack/spec': patch
---

fix(spec): `os migrate meta --stored --apply` rewrites a stored list view's `bulkActions` when the object already declares the same `actionLayout.selection`

Clause-②: no
Metadata-protocol: none

The protocol-19 conversion `view-bulk-actions-to-action-selection` left every list of an object as stored, with a TODO, whenever the object already declared `actionLayout.selection`, without comparing it. The source half (`os migrate meta --from 18 --write`) writes exactly that arm when a list's order is not the default one, so after the source edits a Studio-saved list view row stayed unconverted, `--stored --apply` exited 1, and its TODO prescribed the edit that was already made.

The conversion now compares the declared arm with the one it would write: `pinned` (the first three names) and `more` (the rest, present only when it names any), the same names in the same order. When they are equal, the lists move and the arm is left as declared, so the stored pass rewrites the row without `bulkActions`. Any other arm (another order, the same order split differently between `pinned` and `more`, an empty `more`, fewer or more names) is the author's arrangement: it is never overwritten, the row stays as stored, and the TODO now names the arm the list's order needs beside the arm the object declares. The workaround (re-save the view without `bulkActions`) still works.
