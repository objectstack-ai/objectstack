---
'@object-ui/components': patch
---

fix(components): an `action:icon`, `action:menu` item or `action:group` item whose action declares a `defaultFromRow` param opens its prompt prefilled with the record in scope

Clause-②: no
Metadata-protocol: none

These three blocks handed the runner no record at all. The console's param prompt fills a `defaultFromRow` param from that record hand-off and from nothing else, so an icon, a menu item or a group item opened such a prompt empty on a record page or a row, while the same action opened prefilled from the record page's action bar, its header, the grid's rows and an `action:button`.

They now hand over the record in scope (the bound row, else the record page's record) when the action declares a `defaultFromRow` param, by the same rule `action:button` uses, so the prompt opens with the record's current value. For such an action the same hand-off also reaches the record's other readers: the server action's record id, an `api` action's `{field}` URL tokens and `recordIdParam`, and the success message's `record` now get the record the action acts on. Beyond that action, nothing changes:

- An action that declares no `defaultFromRow` param hands over exactly what it did before, nothing, including an `undoable` update (the Undo baseline stays `action:button`'s alone).
- An action that acts on another record (an explicit `recordId`, or a `recordIdField` naming another record) still hands over nothing, so its prompt is never filled from the wrong record.
