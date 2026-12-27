---
"@objectstack/objectql": patch
---

Clause-②: no
Metadata-protocol: none

fix(objectql): a boot asks for each object's schema once

A server synced every object's schema, loaded the stored metadata, and then synced every object again so that the loaded ones got their tables. The second pass now covers only the objects that are new, changed or were refused since the first. On a database reached over the network, a start is shorter by the repeated table and column reads and the index checks that followed them.
