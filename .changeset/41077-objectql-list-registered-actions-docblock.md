---
'@objectstack/objectql': patch
---

Clause-②: no
Metadata-protocol: none

The refused-key note on `ObjectQL#listRegisteredActions` (keys refused as ambiguous are listed with `refused: true`) moved to the `ActionsFacet.listRegisteredActions` docblock in `engine-actions.ts`; the public method keeps a one-sentence plain-text summary of it. Comment-only, no behaviour change.
