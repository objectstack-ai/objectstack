---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a rollback of an `object_extension` name two packages hold is refused, as its twin `picklist_extension` already is

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, stored row or public export changes; what narrows is the rollback door's answer for a name two packages hold, and the refused request has no rewritten form, because no request to that door can say whose row a version is restored into -->

Who sees it: an administrator, or a script or AI agent, rolling back an object extension (`POST /api/v1/meta/object_extension/NAME/rollback`) of an object that more than one package extends, for example the customer's `.custom` package and a partner package that both add fields to the same installed object.

**BREAKING** for that rollback: it answered `200` and restored the version into the row the by-name read serves, which could be the other package's row, so one package's fields or rules could replace the other's. It now answers `409 RESOURCE_CONFLICT` naming every package that holds the name, and nothing is written.

- **Before:** an `object_extension` name is stored as one row per writing package, and its versions are numbered across all of those rows. The type takes no `package` selector on history or rollback, so a version number did not say whose row it belonged to, and a bare rollback could write one package's version into another package's row.
- **After:** while two or more packages hold an active row of the name, the rollback is refused before anything is read or written, naming each package. With one holder (or after the other package's row is deleted) the rollback restores as before. `picklist_extension` answers the same way, through the same check.
- History is unchanged: a history read of such a name answers every holder's versions in one sequence, and a `package` selector on it is still refused `400 VALIDATION_ERROR`.
- To return one package's extension to an earlier version, save the fields and rules it had then as a draft of that package's item, naming the package, and publish it.
