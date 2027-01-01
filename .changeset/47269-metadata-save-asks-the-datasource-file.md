---
'@objectstack/service-datasource': minor
'@objectstack/spec': patch
---

fix(service-datasource)!: a datasource saved through the metadata API is refused for a file it may not open, as in Setup

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no published skill says which file a datasource may name

<!-- adr-0087: not-required (already-registered datasource-file-place-refused) the rule on the file a datasource names is the one that entry describes, in the same words; this asks it at one more door, which the entry now names, and a stored datasource reads as blocked for its file before and after -->

**BREAKING** `PUT /api/v1/meta/datasource/:name` answers `400 DATASOURCE_ADMIN_ERROR` for a datasource whose `config` names a file it may not open, with the setting in `issues[].path` and what to write in `issues[].message`. Nothing is stored, and a draft is refused too. Before, the answer was 200 and the datasource never connected. `POST /api/v1/datasources` already refused the same datasource with the same message.

It concerns `config.filename` of `sqlite` and `sqlite-wasm`, a `file:` `config.url` of `turso` and `config.persistence.path` of `memory`:

- a SQLite `filename` that begins with `file:`, or a turso `url` that has `file:` twice: write the path itself;
- the platform's own database, a database the project declares, a file beside one of them, or an environment file: name another file.

Every path that connects today is saved as before. A datasource already stored with such a file is still loaded, listed and repaired, and a save that leaves its file as it is, to rename it or switch it off, is accepted.
