---
'@object-ui/components': patch
---

fix(components): an `action:button` whose action declares a `defaultFromRow` param opens its prompt prefilled with the record in scope

Clause-②: no
Metadata-protocol: none

A record-scoped `action:button` used to hand the runner the record in scope only for an `undoable` `operation: 'update'` (the Undo baseline). The console's param prompt fills a `defaultFromRow` param from that same record hand-off and from nothing else. So the button opened such a prompt empty, while the same action opened prefilled from the record page's action bar, its header and the grid's rows.

The button now also hands over the record when its action declares a `defaultFromRow` param, so the prompt opens with the record's current value. For such a button the same hand-off also reaches the record's other readers: the server action's record id, an `api` action's `{field}` URL tokens and `recordIdParam`, and the success message's `record` now get the record the action acts on, always that record, as the record page's action bar already hands them. Beyond that button, nothing changes:

- A button whose action declares no `defaultFromRow` param hands over exactly what it did before.
- A button that acts on another record (an explicit `recordId`, or a `recordIdField` naming another record) still hands over nothing, so its prompt is never filled from the wrong record.
