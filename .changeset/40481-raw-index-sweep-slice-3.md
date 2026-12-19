---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
'@objectstack/rest': patch
'@objectstack/metadata': patch
'@objectstack/cli': patch
'@objectstack/cloud-connection': patch
'@objectstack/plugin-security': patch
'@objectstack/scenarios': patch
---

Clause-②: no
Metadata-protocol: none

`POST /api/v1/meta/:type/:name/publish` and `GET /api/v1/meta/:type/:name/diff` now answer a type name such as `constructor`, `toString` or `__proto__` exactly as they answer any other unknown word: the publish answers `404 NO_DRAFT` instead of `503 SERVICE_UNAVAILABLE`, and the diff answers `200` with an empty diff instead of `500 INTERNAL_ERROR`. The metadata save, publish, delete, package and migration paths, the REST type normalizer, the database loader, the history snapshot, the upgrade impact report, `os lint` and the marketplace pair install now read the plural and singular type spelling maps by own key, and `getMetadataTypeRedactor` / `getMetadataTypeCarryForwardRetirement` read their built-in tables the same way. Nothing changes for a real type name or for any other word.
