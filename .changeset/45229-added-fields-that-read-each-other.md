---
'@objectstack/metadata-protocol': patch
'@objectstack/cloud-connection': patch
---

fix(metadata-protocol,cloud-connection): the organization customization package installs when a roll-up on one table reads a field added to the other

Clause-②: yes (widening)
Metadata-protocol: none

- The export of the organization customization package installs in another environment when a roll-up on Organizations reads a field the package adds to Users, or the other way round. Before, the install judged the two extensions one at a time and refused the file with `422 INVALID_METADATA`.
- A save, a publish or a restore of such an extension is refused `400 VALIDATION_ERROR` when it takes away a field that a roll-up of the package on the other table reads, or changes the field so that it no longer fits. The message names the roll-up. Take the roll-up away or correct it first.
- `saveMetaItem` takes `requestObjectExtensions`, the object extensions one request writes together. Server code states it; no HTTP door forwards it.
