---
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
---

fix(ui): a lookup cell in an inline child grid honours the child field's `lookupFilters` and `allowCreate`

Clause-②: no
Metadata-protocol: none

On a parent form whose child collection is edited as a grid (`inlineEdit: 'grid'`), a lookup cell's picker used to ignore the child field's `lookupFilters` and `allowCreate: false`: it listed every record of the target object and offered "+ New". The same field on the record form honoured both. Now the cell's picker sends the field's filters with its candidate query, the browse-all dialog uses the same filters, and "+ New" follows `allowCreate`. This holds whether the grid's columns are derived from the child object or authored as `inlineColumns`. An authored lookup column that points at another object than the field's target does not take the field's filters.

A `{ $record }` entry in `lookupFilters` reads the line being edited (objectstack#44929). While the value it names is empty, the entry is left out of the cell's query and the other entries still apply.

Nothing to migrate.
