---
'@objectstack/core': patch
'@objectstack/runtime': patch
---

Clause-②: no
Metadata-protocol: none

Each imported row gets its own copy of a mapping's value. Each run of an action with `operation: 'update'` writes its own copy of the action's `patch`.
