---
'@objectstack/metadata-core': patch
'@objectstack/metadata-protocol': patch
'@objectstack/rest': patch
'@objectstack/platform-objects': patch
---

feat(metadata-protocol): every audit row records the package of the item it concerns, and the audit door's 409 names the holders

Clause-②: yes (widening)
Metadata-protocol: none

`sys_metadata_audit` has a new nullable column, `package_id`, spelled as `sys_metadata_history.package_id` spells it: the package of the item the decision concerned, or `sys_metadata` for the environment's package-less row. Save, publish, publish-drafts, rollback and delete write it on their `allowed` and `denied` rows, and publish, rollback and delete on their `metadata_conflict` rows. It is NULL when the writer did not know the package (a refusal before a write naming no package resolved its item) and on every row written before this release; old rows are not back-filled and a NULL row is never attributed to a package by guessing.

- **Rollback's lock check reads the package the rollback names**, as save, publish and delete already did, so a refused rollback names the lock of that package's row.
- **`GET /api/v1/meta/:type/:name/audit` of a name two packages hold** still answers 409, and the refusal now lists the holding packages in `details.candidates`, as history and diff do.

The platform translation bundles label the new column in every shipped locale.

Nothing changes for an app. Reading the audit trail of one package (`?package=`) comes in a later release.
