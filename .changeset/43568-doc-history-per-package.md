---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
'@objectstack/metadata-core': patch
---

fix(spec,metadata-protocol)!: a doc's history, diff and rollback address one package's versions; naming no package is refused where two packages hold the doc

Clause-②: yes (narrowing) — a history, diff or rollback of a `doc` naming no package is refused 409 where two packages hold it, and a rollback to a version another package saved is refused 404, where it wrote that package's text; and, widening, the three doors accept `?package=` for a `doc`, which answered 400
Metadata-protocol: none

<!-- adr-0087: registered doc-history-addressed-by-package -->

**BREAKING** accept-set narrowing of three doors of a `doc`, for a request that names no package or a version of another package. No switch restores the old behaviour. `doc` joins `PACKAGE_ADDRESSED_HISTORY_META_TYPES` (`@objectstack/spec`), so `isPackageAddressedHistoryMetaType('doc')` answers `true`.

Duplicating a package copies its docs under their own names, so two packages each hold a row of one doc. A doc's versions recorded no package: the original's history listed the copy's versions, and a rollback to one of them put the copy's text live in the original.

FROM → TO, for a `doc`:

- **History** (`GET /api/v1/meta/doc/:name/history`, in process `historyMetaItem`). Naming no package, two rows stored: FROM the versions of every holder, mixed, TO `409 RESOURCE_CONFLICT` naming each holder. `?package=<id>`: FROM `400 VALIDATION_ERROR` TO that package's versions alone.
- **Diff** (`GET /api/v1/meta/doc/:name/diff`, `diffMetaItem`). Naming no package, two rows stored: FROM a comparison across holders TO the same `409`. A version another package saved: FROM compared TO `404 VERSION_NOT_FOUND` naming that package. `?package=<id>`: FROM `400` TO that package's versions compared.
- **Rollback** (`POST /api/v1/meta/doc/:name/rollback`, `rollbackMetaItem`). Naming no package, two rows stored: FROM success, one package's text written into another's doc, TO the same `409`, nothing written. A version another package saved, its own row deleted since: FROM success, that text live, TO `404 VERSION_NOT_FOUND` naming that package, nothing written. `?package=<id>`: FROM `400` TO that package's version restored.

The fix for a caller: name the package whose doc is meant, `POST /api/v1/meta/doc/:name/rollback?package=<id>`, and the same on `/history` and `/diff`. The console's History page names the package a doc is opened under.

**Versions saved before this release are not repaired.** They record no package and are not back-filled. While one row holds the name they count as that row's own: the old versions of a copy deleted since stay in the original's history, and a rollback to one still writes the copy's text. While two rows hold the name they are nobody's: no package's history lists them, and a rollback to one answers `404 VERSION_NOT_FOUND`. To bring such a text back, save it naming the package it is for. Each version saved through the `/meta` doors from this release on records its package.

Unchanged for a request naming no package: a doc one package alone holds is read, compared and rolled back, its older versions included; its history lists the name's whole log. A rollback beside a doc another package ships in code answers `403 NOT_OVERRIDABLE`.
