---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): a total follows its lines between the decision of an approval and its outcome, also where the record stores a value computed from it

Clause-②: no
Metadata-protocol: none

On an object that declares `closedStates`, app automation is held from the decision of an approval until its outcome is on the record. The engine's own recompute of a roll-up passes that hold. It was refused where the object also stores a computed field (a field with an `expression` that is not a `formula`) that moves with the total: the line was stored and the record kept its old total. The recompute now passes with such a field beside the roll-up. A write that carries any other field is still refused.
