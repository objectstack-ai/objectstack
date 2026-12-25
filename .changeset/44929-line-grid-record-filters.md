---
'@objectstack/spec': minor
'@object-ui/fields': minor
'@object-ui/plugin-form': minor
---

feat(ui): a lookup cell in a line grid honours the `{ $record }` entries of `lookupFilters`, read from the line being edited

Clause-②: yes (widening)
Metadata-protocol: semantic

A lookup field can filter its candidates by the record being edited, for example a quote line's special price limited to the line's product: `{ field: 'product', operator: 'eq', value: { $record: 'product' } }`. The record form did that; a line grid left the entry out, so the same field offered every special price in the grid. The grid now does what the form does.

- **Where.** The lines of a master-detail entry form, a record page's body table in its edit state, and `record:line_items`. The record the entry reads is the line, not the parent.
- **Cells not saved yet count.** When the cell an entry reads changes, the picker asks again with the new value. A value picked before stays in the cell, as on the record form.
- **One lookup hop** (`{ $record: 'product.family' }`) follows the same rule. The hop's row is read when the picker is first opened, so opening a page with many lines sends no extra request.
- **An empty cell** leaves the entry out, as on the record form. A line that is not saved yet does not hold its parent, so a path through its relationship to the parent is empty there.
- **`@objectstack/spec`.** The descriptions of `lookupFilters` and of an entry's `value` name the line grid beside the record form. No key and no shape changes.

This replaces the sentence in the unreleased note on grid lookup cells (objectstack#41749) that says a `{ $record }` entry is left out of the cell's query.

Nothing to migrate. A field that already declares a `{ $record }` entry offers fewer candidates in a line grid than before: the ones the record form offers.
