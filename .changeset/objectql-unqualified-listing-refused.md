---
'@objectstack/objectql': patch
---

fix(objectql): the unqualified handler listing says where a call that names no package is refused

Clause-②: yes
Metadata-protocol: none

`ObjectQL#listRegisteredActions()` called without a package now lists a key with `refused: true` where a call that names no package is refused naming its owners. Dispatch and the listing read one answer, so a reader that gates such a call judges exactly what the engine will do. Rows elsewhere, and the listing for a call naming a package, are unchanged.
