---
'@objectstack/metadata-protocol': patch
'@objectstack/service-datasource': patch
---

fix(service-datasource)!: a SQLite datasource saved through the metadata API is refused when its file cannot be opened or created, as in Setup

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says what a save answers for a file the disk refuses

<!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no value is refused for what it says: the same path is accepted on a server whose disk can hold the file. A stored datasource loads and lists as before, and a save that keeps the file of a published one is accepted, so there is nothing at rest for a migration to rewrite. -->

**BREAKING** `PUT /api/v1/meta/datasource/:name` answers `400 DATASOURCE_ADMIN_ERROR` for a `sqlite` or `sqlite-wasm` datasource whose `config.filename` is a path the server can neither open nor create: for a file that is not there yet, a path under a regular file, in a directory the server may not write or on a read-only disk, or a symbolic link into a directory that does not exist. The setting is in `issues[].path`, and nothing is stored. Before, the answer was 200 and only the datasource's status said that it could not be opened. `POST /api/v1/datasources` already refused the same datasource, and both answer with the same message.

A refusal of a datasource file does not say why, as the header of `datasource-file-place.ts` states: both doors answer that the server cannot open or create the file the setting names, in one sentence for every cause, and the cause is in the server log.

Writes through the metadata save are asked the same, among them a draft, a restored version, the copy of a package and the import of an editable package. Such an import is refused as a whole. Its answer now names the setting here, and quotes the first issue of any other refusal that only counted its issues. The issues of a fault of the server are no longer copied onto the import's error.

**The way out.** Name a path the server can open or create, or make its directory writable, and save or import again.

A file that exists, and a path where the file can still be created, are saved as before, and the save creates nothing to find out. A published datasource whose file cannot be opened at the moment is still loaded and listed, and a save that leaves its path as it is written, to give it another label or to switch it off, is accepted. A datasource that exists only as a draft has no such exemption.
