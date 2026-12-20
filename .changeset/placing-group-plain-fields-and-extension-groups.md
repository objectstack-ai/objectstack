---
'@objectstack/lint': patch
---

fix(lint): a placing group's entry and total columns must be plain child fields, and an object extension's placing groups are checked too

Clause-②: no
Metadata-protocol: none

`related-list-column-unknown` now refuses a placing field group's `formColumns[].name` or `amountField` written as a dotted relationship path (`lead_id.name`), even one that resolves: an entry cell writes a field of the child row itself, and the total sums a field of the child row, so a path through a relationship gave a cell that is never saved and no total. `tableColumns` are read columns and keep accepting a dotted path that resolves. An object extension's placing groups — its `fieldGroups` and each `place[].group`, at the top level and in each package body — now have their `tableColumns`, `formColumns[].name` and `amountField` judged against the child the same way, with the extended object as the parent.
