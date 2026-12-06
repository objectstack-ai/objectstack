---
'@object-ui/plugin-view': patch
---

fix(plugin-view): a record created or edited in an object view's own form is named in a toast — Studio's Records grid included

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who adds or edits a record through the object view's built-in drawer or modal form, which is the form Studio's Records grid opens from Add record.

- **Before:** the save landed and the row appeared, but nothing said so: no toast and no status text.
- **Now:** the save raises the record-named message the console's record dialogs raise, `Task "Quarterly review" created` (or `updated`), in the session language, carrying any advisory warnings of that write. A record with nothing nameable keeps `Task created successfully`.
- A host that opens its own create form (the console's object list) is not toasted a second time.
