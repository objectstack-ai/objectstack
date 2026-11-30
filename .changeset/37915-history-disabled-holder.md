---
'@objectstack/metadata-protocol': patch
'@objectstack/rest': patch
---

fix(metadata-protocol): the history of a name only disabled packages hold is not served

Clause-②: no
Metadata-protocol: none

`GET /api/v1/meta/:type/:name/history` naming no package, for a type stored per package (an `email_template`, a `flow`, an `agent`, …), now answers `404 RESOURCE_NOT_FOUND` for a name that only disabled packages hold. The body is the same one `GET /api/v1/meta/:type/:name` gives for that name. A disabled package holds no name, so the item read already answered not found, but the history door kept listing every version of the name, at any `?member=`. That included the history of a row stored under no package, which is that package's customization, and the history of a row that was deleted. In process, `historyMetaItem` throws the same `404`.

- Enable the package again and the history is listed as before.
- The history naming the package (`?package=`) is unchanged.
- The rollback naming no package keeps its `409` refusal, which says to enable the package first.
- A name that an enabled package or the environment holds answers as before.
