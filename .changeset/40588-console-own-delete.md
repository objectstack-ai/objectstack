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
- **The bulk Delete** acts on the person's own records among the selected ones, and says before it runs how many are not theirs and will be skipped; where none is theirs it says only that and cannot be run. Over "select all matching" it stays in the bar, off, with the reason. The tooltip that gives the reason of any action that is off now wraps, where a long one was cut off in that bar.

Two repairs that also reach a person with `allowDelete`: Undo on a record page brings the page back with its Edit and Delete, where both stayed away until a reload; and the dialog of a bulk Delete that skips records is titled and run by "Delete" in the reader's language, not by the English word and "Run", and says "2 records will be deleted." with what is skipped under the list of records.

Which records offer Delete does not change for a person with `allowDelete`. No Delete comes from this grant on a detail object that its master controls, or on an object whose records have no `owner_id`.

For developers: `@object-ui/core` exports `ownRowDeleteOf`, `deletesOwnRowsOnly` and `ownRowDeleteField`, the one answer all of these read. `data-table` reads a host-supplied `isRowDeletable(row)`, which can only take the row Delete away. It is a function and so has no form in metadata: a `data-table` node that authors `isRowDeletable` is now refused by that name, where the key was ignored before. The sentences are the new keys `grid.bulk.skippedNotOwned`, `grid.bulk.confirmDelete` and `grid.bulk.deleteNotOverAll`, in all eleven languages.
