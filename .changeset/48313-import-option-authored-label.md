---
'@object-ui/console': patch
'@object-ui/plugin-grid': patch
'@object-ui/app-shell': patch
'@object-ui/data-objectstack': patch
---

fix(ui): the import dialog takes an option by the label its author wrote, in a console of any language

Clause-②: no
Metadata-protocol: none

- The import dialog's preview no longer refuses a choice written as the app's author labelled it ("On Hold") when the console shows that choice in another language ("已暂停"). The server always took such a cell, but the dialog marked it as not allowed and offered to import 0 rows.
- The preview also takes a choice's stored value in any letter case (`CN` for `cn`), as the server does.
- `ObjectStackAdapter` has one more read, `getAuthoredObjectSchema(objectName)`: the object in force, with its labels as written instead of translated.
