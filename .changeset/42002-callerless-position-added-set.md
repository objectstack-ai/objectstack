---
'@objectstack/core': patch
'@objectstack/objectql': patch
---

fix(objectql): a set a position's adjustment adds with no package keeps one holder

Clause-②: no
Metadata-protocol: none

A customer can adjust an app's position (`position_extension`) and add a permission set with no `package`. That set is read as the environment's reference, with no caller. The registry's reading of names resolved with no caller did not see such a set, so a second package of another namespace could still be installed or saved with the same set name.

- **`@objectstack/objectql`.** The reading now reads each position's adjustment through `readPositionAdjustment`, the same reading `positionGrantedSets` uses. A set the adjustment adds with no package counts as a use with no caller. The install doors, the metadata save door and the boot report then keep the name to one holder.
- **`@objectstack/core`.** `CallerlessPermissionSetUse` has a new kind, `added-set`, which names the position. The refusal and the boot report name the position, for example: "the adjustment of the `sales_rep` position adds it with no package".
