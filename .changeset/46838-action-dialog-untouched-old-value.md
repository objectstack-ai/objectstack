---
'@object-ui/app-shell': patch
---

fix(console): an action's dialog no longer writes back an old value nobody entered

Clause-②: no
Metadata-protocol: none

- A dialog with `defaultFromRow` params opens filled from the list row or the record page. For an action whose `target` is not an address, which the console writes as an update of the record, a param left as it was filled is no longer sent. A colleague's newer value stays; it was put back to the old one before.
- Where the list or the page has read the record's version, that update now carries it. Where somebody else has changed a field the action sets, nothing is written and the console says so, in the dialog when there is one. Confirming again writes the person's value. A change of any other field does not stop the action.
- Undo of such an action restores the values it replaced, and only the fields it wrote.
- An action with an endpoint of its own sends what it sent before.
