---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the draft save naming no package beside a disabled package's rows writes the one enabled holder's draft

Clause-②: no
Metadata-protocol: none

A draft save that names no package, of an item whose stored rows are bound to a disabled package and to the one enabled package that holds the name, now writes that enabled package's draft, as it does when the disabled package is not installed. The disabled package's rows stay as they are. Before, the save was refused `409 RESOURCE_CONFLICT` naming both packages, the disabled one among them, while the read naming no package served the enabled package's item and the publish save wrote its row. The bare delete and draft discard already act at that package's address. Where two or more enabled packages hold the name, the draft save is still refused naming only those packages.
