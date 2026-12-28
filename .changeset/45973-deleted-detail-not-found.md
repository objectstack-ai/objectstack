---
'@objectstack/plugin-security': patch
---

fix(plugin-security): a write of a detail deleted together with its master answers `404 RECORD_NOT_FOUND`, not `403 PERMISSION_DENIED`

Clause-②: no
Metadata-protocol: none

A detail that declares `sharing.controlledByParent.writeRequiresMasterRead: true` asks READ on its master before a by-id update or delete. When somebody else deleted the document and its lines while that write was being judged, the master could no longer be read, and the person was told that they have no access. The write is now answered as a write of any record that is gone: `404 RECORD_NOT_FOUND`, naming the detail. `checkControlledByParentWrite` reports `unresolvable` with `record_not_found` at that moment.

Every other answer is unchanged: a master the caller may not read, a detail that still stands while its master is missing, and an insert under a master that does not exist answer `403 PERMISSION_DENIED` as before.
