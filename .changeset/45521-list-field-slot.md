---
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@object-ui/i18n': patch
'@object-ui/plugin-list': patch
---

feat(ui): a list can offer creating a field at the end of "Add column"

Clause-②: yes (widening)
Metadata-protocol: none

- `ListView` takes an optional `fieldCreation`: "Add column" then ends with a fixed row that opens the host's form in place, the table can end with its own "+", and a column's header can carry a mark. Without it a list is as before.
- `GridFieldAuthoring` takes an optional `markedColumnClassName`, laid on the header and the cells of a column with a mark.
- `GridFieldAuthoring` takes an optional `onAddColumnFrom`, asked in place of `onAddColumn` with the table's "+" itself, so a host can place what it opens against it.
- `PopoverAnchor` and `fieldTypeIcon` are exported.
- `@object-ui/i18n` has a `list-fields` namespace, the words of creating a field on a list, fetched only where a page asks for it.
- Design mode can save fields created on a list: added to the object, or to an installed app's customization, before anything that shows them. A name taken since is refused. The bar says what is not saved. No page stages one yet.
