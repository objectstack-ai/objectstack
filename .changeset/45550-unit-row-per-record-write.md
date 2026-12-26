---
'@objectstack/plugin-sharing': patch
---

feat(plugin-sharing): a record write can store one sharing row per business unit

Clause-②: yes (widening)
Metadata-protocol: none

When a record is created, changed or deleted, a sharing rule for a business unit adds or removes one grant for each person in the unit. It can now add or remove one grant that names the unit instead (ADR-0170). This is off on every database, as the recompute of a whole rule is: which way is used is decided at boot. Nothing changes for a deployment today.

Where it is on:

- A record that starts to match a rule gets one row, a record that stops matching loses it, and a record that still matches is left alone. The people of the unit are not read.
- Inside a transaction the rows are stored, or rolled back, with the record. After the commit the rules are read once more, so a rule saved while the transaction was open is applied to the record too.
- A write whose rows could not be settled is logged as an error with the remedy, and the rule runs its whole recompute at the next start.
- A change of a membership or of the unit tree no longer recomputes a rule for a business unit. Rules for a position, a team or a queue are recomputed as before.

`SharingRuleService` gains one public method for the plugin's own wiring, `storesUnitRows`, and `evaluateAllForRecord` takes the hook context of the write as an option.
