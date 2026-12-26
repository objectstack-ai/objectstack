---
'@objectstack/plugin-sharing': patch
'@objectstack/spec': patch
---

feat(plugin-sharing): the whole pass of a sharing rule for a business unit can store one row per record

Clause-②: no
Metadata-protocol: none

A sharing rule for a business unit stores one grant for each person in the unit on each matching record. Its whole recompute can now store one grant per record that names the unit instead (ADR-0170). This is off on every database: which way is used is decided at boot, and the boot log says it. Nothing changes for a deployment today.

Where it is on:

- A recompute locks the rule and each page of records before it writes, and does not wait for a record somebody else is saving. It comes back to that record, and it is finished only when none is left. If one stays held for ten seconds, the recompute stops with an error that says what to do, and runs again at the next start.
- A rule that is deleted, switched off or changed loses its grants in the same transaction, by one statement. One audit entry names the rule and how many grants were removed.
- The people of the unit are not read to decide any grant.

The help text of a grant's recipient now also names business units.
