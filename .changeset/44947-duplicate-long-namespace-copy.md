---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): duplicating an app with a long namespace on the suggested id gives the copy a namespace of its own

Clause-②: no
Metadata-protocol: none

A duplicate derives its namespace from the new package id, held to 20 characters. For a source whose namespace fills that budget, the `-copy` both duplicate dialogs append fell past the cut, so the copy derived the source's own namespace and the install refused it with `422 NAMESPACE_CONFLICT`. When the derived namespace equals the source's, the copy now takes the source's namespace with `_copy`, cut at a word end to fit 20 characters (`customer_success_hub` becomes `customer_copy`). An explicit `targetNamespace` still wins as written, a namespace another package really holds is still refused, and shorter namespaces derive exactly as before.
