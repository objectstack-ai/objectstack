---
"@objectstack/metadata-core": patch
---

Clause-②: no
Metadata-protocol: none

An action is no longer withheld from a caller because a declared sentence of it has a param named like a field that caller cannot read. The names in `refusals[CODE].params`, and in the `params` of `texts`, are holes of a sentence that the action's handler fills; they are not read as fields, and neither is the name of a reason. Before, such an action was missing for that caller and its run answered 404. A param of the action, a condition, a default value or a `patch` key that names the field still withholds it.
