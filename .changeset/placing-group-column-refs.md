---
'@objectstack/lint': patch
---

fix(lint): a field group that places a child now has its tableColumns, formColumns and amountField names checked against that child

Clause-②: no
Metadata-protocol: none

`related-list-column-unknown` already refused a `relatedLists[].columns` name that is no field of the child. It now also judges a placing field group's (`fieldGroups[].relatedList`) `tableColumns`, each `formColumns[].name` and `amountField` the same way, with the same dotted-path resolution. The message names the parent object, the group key and the bad name, so a misspelt column no longer surfaces only as a missing column or total on the record page or form.
