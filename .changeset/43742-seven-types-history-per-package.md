---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
'@objectstack/metadata-core': patch
'@objectstack/metadata': patch
---

fix(spec,metadata-protocol)!: the history, diff and rollback of a view, form, datasource, seed, translation, position or external catalog address one package's versions; naming no package is refused where two packages hold the item

Clause-②: yes (narrowing) — a history, diff or rollback of a `view`, `form`, `datasource`, `seed`, `translation`, `position` or `external_catalog` naming no package is refused 409 where two packages hold it, and a rollback to a version another package saved is refused 404, where it wrote that package's content; and, widening, the three doors accept `?package=` for these types, which answered 400
Metadata-protocol: none

<!-- adr-0087: registered view-history-addressed-by-package -->

**BREAKING** accept-set narrowing of three doors of these seven types, for a request that names no package or a version of another package. No switch restores the old behaviour. The seven join `PACKAGE_ADDRESSED_HISTORY_META_TYPES` (`@objectstack/spec`), so `isPackageAddressedHistoryMetaType('view')` answers `true`.

Two packages can each store an item of one name of these types. Its versions recorded no package, so one package's history listed the other's versions, and a rollback to one of them put the other's content live.

FROM → TO, for each of the seven types. "Two rows" are two packages' rows, or a package's beside one of no package; a `.custom` package's declared override beside what it overrides is one item, under "Unchanged" below.

- **History** (`GET /api/v1/meta/:type/:name/history`, in process `historyMetaItem`). Naming no package, two rows stored: FROM the versions of every holder, mixed, TO `409 RESOURCE_CONFLICT` naming each holder. `?package=<id>`: FROM `400 VALIDATION_ERROR` TO that package's versions alone.
- **Diff** (`GET /api/v1/meta/:type/:name/diff`, `diffMetaItem`). Naming no package, two rows stored: FROM a comparison across holders TO the same `409`. A version another package saved: FROM compared TO `404 VERSION_NOT_FOUND` naming that package. `?package=<id>`: FROM `400` TO that package's versions compared.
- **Rollback** (`POST /api/v1/meta/:type/:name/rollback`, `rollbackMetaItem`). Naming no package, two rows stored: FROM success, one package's content written into another's item, TO the same `409`, nothing written. A version another package saved, its own row deleted since: FROM success, that content live, TO `404 VERSION_NOT_FOUND` naming that package, nothing written. `?package=<id>`: FROM `400` TO that package's version restored.
- **Rollback of a deleted item.** FROM a row bound to no package, missing from its package's list, TO a row of the package its version records, whether the request names it or not, while that package is installed, enabled and writable, and otherwise into no package, as before.

The fix for a caller: name the package whose item is meant, `POST /api/v1/meta/:type/:name/rollback?package=<id>`, and the same on `/history` and `/diff`. The SDK's `client.meta.rollbackItem` and `client.meta.diffItem` send no package, so for an item two packages hold send the request to the REST door. The console's History page names the package an item is opened under.

**Versions saved before this release are not repaired.** They record no package and are not back-filled. While one row holds the name they count as that row's own, so a rollback to one that a since deleted item of another package saved still writes that content. While two rows hold the name they are nobody's: no package's history lists them, and a rollback to one answers `404 VERSION_NOT_FOUND`. A deleted item whose versions record no package still comes back bound to none. To bring such content back, save it naming the package it is for. Each version saved through the `/meta` doors from this release on records its package.

The history cleanup's version limit (`maxVersions`) counts per package for these types too, so one package's saves no longer evict another's versions.

Unchanged for a request naming no package: an item one package alone holds is read, compared and rolled back, its older versions included; its history lists the name's whole log. So is a `view`, `form` or `translation`, and a `doc`, whose base package's own row, or a row of no package, stands beside the row of the base's `.custom` package that declares an override of it: those rows are one item, the three doors address the `.custom` package's row, its older versions included, and naming that package or the base answers the same. A rollback of a `form`, `datasource`, `seed`, `position` or `external_catalog` beside one another package ships in code answers `403 NOT_OVERRIDABLE`.
