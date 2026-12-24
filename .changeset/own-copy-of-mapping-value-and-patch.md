---
'@objectstack/core': patch
'@objectstack/runtime': patch
---

Clause-②: no
Metadata-protocol: none

Each imported row gets its own copy of an object or a list that a mapping's `constant` or `valueMap` declares, and a `valueMap` translates only the values it lists. Each run of an action with `operation: 'update'` writes its own copy of the action's `patch`.
