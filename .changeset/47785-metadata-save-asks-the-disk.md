---
'@objectstack/service-datasource': patch
---

fix(service-datasource)!: a SQLite datasource saved through the metadata API is refused when its file cannot be opened or created, as in Setup

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says what a save answers for a file the disk refuses

<!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no value is refused for what it says: the same path is accepted on a server whose disk can hold the file. A stored datasource loads and lists as before, and a save that keeps its file is accepted, so there is nothing at rest for a migration to rewrite. -->

**BREAKING** `PUT /api/v1/meta/datasource/:name` answers `400 DATASOURCE_ADMIN_ERROR` for a `sqlite` or `sqlite-wasm` datasource whose `config.filename` is a path the server can neither open nor create: a path under a regular file, a directory it may not write, a read-only disk, or a broken symbolic link. The setting is in `issues[].path` and the operating system's reason in `issues[].message`, and nothing is stored. Before, the answer was 200 and only the datasource's status said that it could not be opened. `POST /api/v1/datasources` already refused the same datasource with the same message.

The same is asked of a draft, of a version that is restored, and of an editable package that is imported: such an import is refused as a whole and names the datasource.

A file that exists, and a path where the file can still be created, are saved as before, and the save creates nothing to find out. A stored datasource whose file cannot be opened at the moment is still loaded and listed, and a save that leaves its file as it is, to rename it or switch it off, is accepted.
