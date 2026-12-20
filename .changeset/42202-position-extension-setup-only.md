---
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
'@objectstack/cloud-connection': minor
'@objectstack/spec': minor
'@object-ui/app-shell': patch
---

feat(metadata-protocol): an app position's adjustment is written only through Setup

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none owed — no skill or guide teaches writing a `position_extension` row through the metadata doors

<!-- adr-0087: registered position-extension-setup-door-only -->

A `position_extension` row (the adjustment of an installed app's position, ADR-0168 D3.2: the permission sets an organization adds to the app's position or leaves out of it) now changes only through Setup → Positions, which shows who gains or loses access before the change is saved and records the change. Setup writes it through a new door, `PUT /security/positions/:name/adjustment`, with `{ addSets?, removeSets?, parentVersion?, note? }`: the difference as edited, whole. The door finds the app that ships the position, stores the difference in the app's paired `.custom` package with `basedOn` set to the app's version, and deletes the row when both lists are empty (Setup's 恢复应用默认). `parentVersion` pins the change to the row it was made against (`409 RESOURCE_CONFLICT` with `reason: 'changed_meanwhile'` when the row moved since, the code the permission-set door answers); a pending draft of the row is refused `409`; a position no adjustment targets is refused `400` (`reason: 'not_adjustable'`); an unknown position is `404`.

Every other door that writes or removes such a row refuses, `400 VALIDATION_ERROR`, a body that differs from the published row of the same package, and writes nothing. The sentence names Setup → Positions:

- the metadata save, draft and publish alike (a draft is compared with the published row, and refused at once);
- the draft publish (`POST /meta/:type/:name/publish`, and `POST /packages/:id/publish-drafts`, which lists the row in `failed[]`);
- a restore of an earlier version (rollback and revert);
- the delete of the published row;
- the revert of a package commit that created the row (`revertCommit`, and `rollbackToPackageCommit` through it): the item goes into `failed[]` with the same sentence, the row stays, and the revert answers `success: false`.

Discarding a pending draft is not judged, so a draft an earlier release left can still be removed. A body equal to the published row passes (envelope keys aside), which is what Studio sends when it saves the row it read; a first row or any change is refused.

Studio shows the type read-only: the item read answers `lock: 'full'`, `editable: false`, `deletable: false` and a `lockReason` that points to Setup → Positions.

The pair install (`POST /api/v1/marketplace/install-local`) refuses a pair whose `positionExtensions` is not empty, `422 VALIDATION_ERROR`, naming the positions, before it writes anything. Fix: install the package without `positionExtensions`, then make the same adjustments in Setup → Positions.

Setup's position page sends every adjustment (添加权限集, 移除, 恢复, 恢复应用默认, and the reference of 添加权限) to the new door, pinned to the row it read; it no longer writes the row through the item doors.

`ObjectStackProtocolImplementation#writePositionAdjustment` is the Setup door's one write of the row (draft then publish, or the delete of the published row), through the save, publish and delete doors, so each write leaves its history and audit rows.

Two refusal sentences that told the reader to delete an empty adjustment through `DELETE /api/v1/meta/...` now point to Setup instead: an empty `permission_extension` row (restore its cells in Setup → Permission sets) and an empty `position_extension` row (restore the app's default in Setup → Positions).
