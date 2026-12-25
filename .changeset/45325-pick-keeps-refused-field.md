---
'@object-ui/plugin-form': patch
---

fix(plugin-form): picking a record in a form no longer fills a field the person may not edit

Clause-②: no
Metadata-protocol: none

- **What changes.** A lookup with `lookupAutofill` fills other fields of the record from the one that was picked. The record form also filled a field the person may read but not edit (field permission `editable: false`). The screen showed the value, the save left it out, and nothing said so. That field now stays as it was. This covers a pick, a pick whose record has no value for the field, the record a create form opens with, and a field the form does not show.
- **Where.** Every record form: the page, dialog, drawer, tabbed, wizard and master-detail forms, on create and on edit.
- **What stays.** The other fields of the same pick still fill. A field that only the author locked, in the form's layout or by `readonlyWhen`, is still filled. A person who may edit every field sees no change.
- **Amounts.** When the person may not edit the record's currency, a picked amount is judged in the currency the record keeps, not in the one the pick would have written.
