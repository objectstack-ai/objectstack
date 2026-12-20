---
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
'@objectstack/cloud-connection': minor
'@objectstack/spec': minor
---

feat(metadata-protocol): an app permission set's adjustment is written only through Setup

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none owed — no skill or guide teaches writing a `permission_extension` row through the metadata doors; the Setup door's reference (`set-adjustment-door.mdx`) stays true as written

<!-- adr-0087: registered permission-extension-setup-door-only -->

A `permission_extension` row (the adjustment of an installed app's permission set, ADR-0168 D3.3) now changes only through the Setup door, `PUT /security/permission-sets/:name/adjustment` (Setup → Permission sets), which refuses what the set's audience may not hold, asks to confirm a widening and records the change.

Every other door that writes or removes such a row refuses, `400 VALIDATION_ERROR`, a body that differs from the published row of the same package, and writes nothing. The sentence names Setup → Permission sets:

- the metadata save, draft and publish alike (a draft is compared with the published row, and refused at once);
- the draft publish (`POST /meta/:type/:name/publish`, and `POST /packages/:id/publish-drafts`, which lists the row in `failed[]`);
- a restore of an earlier version (rollback and revert);
- the delete of the published row;
- the revert of a package commit that created the row (`revertCommit`, and `rollbackToPackageCommit` through it): the item goes into `failed[]` with the same sentence, the row stays, and the revert answers `success: false`.

Discarding a pending draft is not judged, so a draft an earlier release left can still be removed. A body equal to the published row passes (envelope keys aside), which is what Studio sends when it saves the row it read; a first row or any change is refused.

Studio shows the type read-only: the item read answers `lock: 'full'`, `editable: false`, `deletable: false` and a `lockReason` that points to Setup → Permission sets.

The pair install (`POST /api/v1/marketplace/install-local`) refuses a pair whose `permissionExtensions` is not empty, `422 VALIDATION_ERROR`, naming the sets, before it writes anything. Fix: install the package without `permissionExtensions`, then make the same adjustments in Setup → Permission sets.

`ObjectStackProtocolImplementation#writePermissionSetAdjustment` is the Setup door's one write of the row (draft then publish, or the delete of the published row), through the save, publish and delete doors, so each write leaves its history and audit rows.
