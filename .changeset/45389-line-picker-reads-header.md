---
'@objectstack/spec': minor
'@object-ui/components': minor
'@object-ui/fields': minor
'@object-ui/plugin-form': minor
---

feat(ui): a lookup cell of a line is limited by the header it is entered under, as the header stands on screen

Clause-②: yes (widening)
Metadata-protocol: semantic

An order line can limit its special price to the order's customer: `{ field: 'customer', operator: 'eq', value: { $record: 'order.customer' } }`. The line read the stored order. A line that was not saved yet offered every special price, and a saved line kept offering those of the old customer until the new one was saved.

- **The header counts as it stands on screen.** A path through the line's relationship to its parent reads the parent with its changes not saved yet, on a saved line and on one started with Add. When the value changes, the picker asks again. While it is empty, the entry is left out. This holds for the lines of a master-detail entry form (a new record included) and a line's full form there, for a record page's body table in its edit state, and for `record:line_items`.
- **`+ New` in such a picker** opens with the header's value filled in, as it does for a value of the line itself.
- **`record:line_items` starts a new line on the child object's static defaults**, as the entry form and the record page's body table do. A default of a field the panel draws no column for counts in a filter too. A line that only holds defaults is not saved.
- **Add line in the Edit form of a parent with lines** follows a changed lookup or multi-value field of the parent at once, when the child's `create.visibleWhen` reads it.
- **What is not read.** A `record:line_items` whose parent is not the page's own record does not hold that parent: a saved line reads it as stored, and a new line leaves the entry out.
- **`@object-ui/components`** adds `FormLiveValuesContext`: a host that provides it is handed the values the form below it holds, at the start and after each change.
- **`@object-ui/fields`** adds `withLineHeader` and `headerFieldsRead`, for a host that edits lines under a header of its own.
- **`@objectstack/spec`.** The descriptions of `lookupFilters` and of an entry's `value` say what a line reads of its parent. No key and no shape changes.

Nothing to migrate. A field that already declares a path to the parent offers fewer candidates on a new line than before: the ones that fit the header.
