---
'@objectstack/rest': patch
---

feat(rest): the import template shows what the app says about each field

Clause-②: no
Metadata-protocol: none

The instructions sheet of the import template (`GET /data/:object/export?template=true`) has a new column, "Description", to the right of "How to fill it". It shows the field's help text in the caller's language, the same line the record form draws: `inlineHelpText`, or `description` where the field has no `inlineHelpText`. A person who fills the file now reads the expected spelling, the unit or the tax basis before the import.

- The template of an import mapping shows it too. A column that is split into several fields names the field before each text.
- A template in which no field has a help text has no such column.
- With `?fields=`, the text is shown only for the fields the caller may write.
- The lists behind the dropdowns start one column further right on that sheet.
