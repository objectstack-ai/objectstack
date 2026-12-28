---
'@objectstack/runtime': patch
---

fix(runtime): a key is handed out only while the session that asked for it still holds in the store

Clause-②: no
Metadata-protocol: none

A key is handed out only while the session that asked for it still holds in the store. A session that does not hold gets `401` and no key, and leaves no key that authenticates.
