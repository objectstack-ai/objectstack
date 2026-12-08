---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): an extension's history records which package wrote each version, and a rollback restores only the remaining holder's own versions

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; new history rows of two types gain a value in the existing nullable package_id column, rows written before keep NULL by ruling (no back-fill), and what narrows is the rollback door's answer for a version another package wrote, whose refused request has no rewritten form -->

Who sees it: an administrator, or a script or AI agent, rolling back an object extension or a picklist extension (`POST /api/v1/meta/object_extension/NAME/rollback`, `POST /api/v1/meta/picklist_extension/NAME/rollback`) after one of two packages that extended the same object or list had its extension deleted.

**BREAKING** for that rollback: it answered `200` and restored a version the deleted package wrote into the remaining package's row, so a partner's definition could replace the customer's own extension, or the reverse. It now answers `404 VERSION_NOT_FOUND`, saying which package the version belongs to and how to return an extension to an earlier version, and nothing is written.

- **Before:** neither type recorded whose row a history version was taken of (`sys_metadata_history.package_id` stayed empty), so once only one package held the name, a rollback could restore any version of it.
- **After:** every new history version of both types records the package whose row it is of: saves, publishes, reverts and delete tombstones alike. A rollback of a name one package holds restores only that package's versions; another package's version is refused, naming it.
- Versions written before this release record no package. They follow the rule the package-addressed types already use: while only one package holds the name, they stay restorable into its row, whoever wrote them. No inference and no back-fill is made.
- Unchanged: while two or more packages hold the name the rollback is still refused `409 RESOURCE_CONFLICT` naming each one; with no holder left it answers as before; history and diff reads still list every holder's versions, and a `package` selector on these types is still refused `400`.
- To return one package's extension to an earlier version, save the fields, rules or values it had then as a draft of that package's item, naming the package, and publish it.
