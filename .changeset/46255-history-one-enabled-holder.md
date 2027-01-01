---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the history and the diff answer for the one enabled package

Clause-②: yes (widening)
Metadata-protocol: none

- Where an enabled and a disabled package each store an item of the same name, `GET /meta/:type/:name/history` and `/diff` naming no package now answer with the enabled package's versions. They used to answer `409 RESOURCE_CONFLICT` although the item itself opened. A version recorded without a package is left out of the list, because nothing says whose it is.
- With two enabled packages beside the disabled one both still answer `409` where two or more items are stored, and so does a rollback beside a disabled package. So do some names whose enabled package also has a declared override in its customization package: name the package there.
- Every request that was answered before is answered as before. So where the enabled package only ships the item in code and the disabled package's is the only one stored, both still show the disabled package's versions.
