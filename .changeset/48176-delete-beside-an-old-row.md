---
"@objectstack/metadata-protocol": patch
"@objectstack/objectql": patch
"@objectstack/spec": patch
---

fix(metadata-protocol): a delete naming no package removes the old row, not the customization in use, and the start-up lines name steps that work

Clause-②: no
Metadata-protocol: none

- Two enabled packages ship an item of one name, one of them is customized in its `.custom` package, and an old row of no package is stored as well. `DELETE /api/v1/meta/TYPE/NAME` without `?package=` removed the customization in use and left the old row. It now removes the old row. Sent once more, it is refused with the names of both packages.
- The start-up line `metadata_sealed_overlay_unserved` no longer tells an administrator to delete such an old row. It says that the row needs no delete, and names the package whose row is to be left alone.
- The start-up line `metadata_spec_invalid` says what to do for a type that takes no change on a running server, such as `sharing_rule`: start the server with `OS_METADATA_WRITABLE` naming the type, send the delete, and start it again without the setting. For a row of no package whose name a package holds as well, it says that the row can stay stored.
- The line about an object whose owning package is gone names the delete request for a running server, beside the table row for a server that does not start.
- The upgrade notice for a removed `inlineTitle` names the lookup field as well as the object, because an object can have two lookups to one parent.
