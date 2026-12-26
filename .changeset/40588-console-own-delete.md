---
'@object-ui/core': patch
'@object-ui/types': patch
'@object-ui/components': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-detail': patch
'@object-ui/i18n': patch
---

feat(console): a person who may delete only their own records is offered Delete on them

Clause-②: yes (widening)
Metadata-protocol: none

A permission set that grants `allowDeleteOwn` and not `allowDelete` let its holders delete the records they own, and the Console showed them no Delete. It shows it now, on those records and on no other:

- **The record page** offers Delete on a record the person owns, as before with the server's own answer for that record. The delete goes to the recycle bin and the message offers Undo to a person who may restore what they deleted.
- **A list and a related list** offer it in the menu of the person's own rows. The list asks the server for the owner of each row even where no column shows it.
- **The bulk Delete** acts on the person's own records among the selected ones, and says before it runs how many are not theirs and will be skipped. It is not offered over "select all matching".

Nothing changes for a person with `allowDelete`. No Delete comes from this grant on a detail object that its master controls, or on an object whose records have no `owner_id`.

For developers: `@object-ui/core` exports `ownRowDeleteOf`, `deletesOwnRowsOnly` and `ownRowDeleteField`, the one answer all of these read. `data-table` reads a host-supplied `isRowDeletable(row)`, which can only take the row Delete away; authored metadata that sets it is refused. The sentence is the new key `grid.bulk.skippedNotOwned`, in all eleven languages; the bulk bar of tasks and notes says it too.
