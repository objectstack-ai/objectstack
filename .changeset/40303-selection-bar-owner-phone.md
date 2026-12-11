---
'@object-ui/plugin-grid': patch
'@object-ui/fields': patch
---

fix(console): the list selection bar follows deleted rows and keeps Change Owner for one record; the phone field drops its US sample placeholder

Clause-②: no
Metadata-protocol: none

- Deleting the one selected record from the selection bar (or a selected record disappearing on a re-read) now clears it from the selection, so the bar no longer reads "1 selected" over a list with nothing ticked.
- One selected record on a list page offers the built-in Change Owner beside its own Edit and Delete, as two or more selected records do.
- A phone field with no authored `placeholder` draws none, instead of the US-format sample `(555) 123-4567`.
