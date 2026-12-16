---
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
'@objectstack/plugin-security': patch
---

Clause-②: no
Metadata-protocol: none

`SchemaRegistry#getItem(type, name, packageId)` answers the named package's own item before another package's stored row of the name (#41194, ADR-0048 §3.3). FROM: a row another package saved under a name this package also ships answered a read naming this package. TO: this package's item answers; the bare slot still answers first, this package's own stored rows still answer before its item, and with no item of this package the fallback is unchanged. An own stored item of mapping, app, page, dataset or book now registers in its package's slot like every other type's.
