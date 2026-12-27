---
'@object-ui/plugin-form': patch
---

fix(plugin-form): a page's cleared create form with child rows no longer stores a record of its defaults

Clause-②: no
Metadata-protocol: none

A create form with child rows that sits in a page (`object-master-detail-form`) clears itself after a save. A press on
Create in the cleared, untouched form now writes nothing: before, when the header required no field, it stored a second
record that held only the defaults. One line above the fields names the new record and links to it, in place of the
"Created" toast, until the next entry is started in the header or in the rows, as the plain, tabbed and wizard forms
already do. A form whose host passes `onSuccess`, and an edit form, are unchanged.
