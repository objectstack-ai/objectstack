---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): an object save judges the object with its own package's extension of it folded on, as `os build` does

Clause-②: yes
Metadata-protocol: none — no key, value or metadata type changes; `os build` already accepts these packages, and the object publish door now gives the same verdict.

A package may own an object and also publish an extension of it (`objectExtensions` / an `object_extension` item). `os build` folds the extension's fields onto the object, so the object's own formula, validation rule or lookup hop may read them. The object publish door (`PUT /api/v1/meta/object/NAME`, Studio, the MCP draft door, and `publishPackageDrafts`) judged the written body alone and refused such a save with `INVALID_METADATA` (`unknown field FIELD on OBJECT`). It now judges the body with that package's published extension of the object folded on — or, in a package publish, the batch's own extension draft of it — and accepts what the build accepts.

The fold is for judging only: the stored object is the body as written. A field that only ANOTHER package's extension adds is still refused, as the build of the owning package refuses it, and a field nothing declares is refused as before.
