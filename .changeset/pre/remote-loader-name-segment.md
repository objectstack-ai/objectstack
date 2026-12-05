---
'@objectstack/metadata': patch
---

fix(metadata): `RemoteLoader` sends `type` and `name` each as exactly one encoded path segment

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) a runtime loader's accepted request names narrow; no metadata key, value or stored row changes, so there is nothing for an upgrader to migrate -->

**BREAKING** (runtime loader, no metadata surface): FROM `RemoteLoader` accepting any `type` / `name` string TO each sent as exactly one percent-encoded path segment under the configured base URL, with an empty, `.` or `..` value refused before any request.

- An item name can now only address its own item on the configured server. Every by-name request (`load`, `exists`, `stat`, `save`), the collection request (`loadMany`, `list`) and the `path` a save reports are spelled from one shared helper.
- A refused value is a miss for a read (`load` answers `{ data: null }`, `exists` answers `false`, `stat` answers `null`, `loadMany` / `list` answer `[]`) and a thrown refusal for `save`.
- Ordinary names (letters, digits, `_`, `-`, `.` inside a name) are requested at exactly the URL they were before. A name carrying a reserved character is now sent percent-encoded as one segment; a remote server reads it back with its ordinary path decoding.
