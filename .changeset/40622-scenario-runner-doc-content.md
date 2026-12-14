---
"@objectstack/scenarios": patch
---

Clause-②: no
Metadata-protocol: none

A template-mode scenario run on a build that carries a `doc` now measures its later operations. The runner reads the app's served metadata to seed a fresh copy for each operation; it now asks the doc list for each doc's body (`?include=content`), which the platform leaves out of the list by default. Before, the fresh copy held docs without `content`, the install refused it, and every operation after the first read "not measured".
