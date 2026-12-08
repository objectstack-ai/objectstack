---
'@objectstack/objectql': patch
---

docs(objectql): the `refreshReloadedPackages` docblock says what a re-registered body withdraws

Clause-②: no
Metadata-protocol: none

Who sees it: a developer reading the published type declarations of the plugin.

- **Before:** the comment did not say what a package reload does with the items, claims and extension layers its new body no longer ships.
- **Now:** it states that the reload re-registers through `registerApp`, so those are withdrawn at once, while owned objects stay registered until restart. Comment only; no behaviour change.
