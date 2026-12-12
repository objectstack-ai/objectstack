---
'@objectstack/metadata-protocol': patch
---

Clause-②: no
Metadata-protocol: none

Metadata list reads that preview drafts (`getMetaItems`, `getMetaItemsPerPackage`, `getMetaItemsForExecution`) and the layered read (`GET /meta/:type/:name/layers`, including its ambiguity check and overlay lock layer) now treat a type name such as `constructor` or `toString` as an unknown type, answering what they answer for any other unknown word (an empty list, no refusal) instead of 503 SERVICE_UNAVAILABLE. The artifact lookup and served-override checks read the type spelling maps the same way.
