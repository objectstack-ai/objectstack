---
'@objectstack/service-datasource': minor
'@objectstack/runtime': minor
'@objectstack/cli': minor
'@objectstack/spec': minor
---

fix(service-datasource)!: a datasource never opens the platform's own database or an environment file, and an installed package's file stays in the data directory

Clause-②: no (narrowing)
Metadata-protocol: semantic
Skills-docs: none (no published skill names a file for a stored or an installed datasource)

<!-- adr-0087: registered datasource-file-place-refused -->

**BREAKING** for a datasource created in Setup or over the API, and for one an installed package declares, when it names a file: `config.filename` of `sqlite` and `sqlite-wasm`, a `file:` `config.url` of `turso`, `config.persistence.path` of `memory`.

- **Neither opens a file the server keeps for itself**: the platform's own database, the files SQLite keeps beside it, and the environment files `.env` and `.env.*`. A `memory` datasource writes only to a new file or to one it wrote before.
- **An installed package names its file by a relative path inside the server's data directory**, and the file name does not begin with a dot.

The path is judged where it leads, links and `..` included. Test connection and Save refuse another file and name the setting. A datasource already stored, or declared by a package already installed, is left unconnected: the start goes on, and the datasource list and one `warn` line give the reason. Nothing stored is changed and no file is moved.

What the project the server runs declares in its own configuration is accepted as before, at any path.

FROM `config: { filename: '/srv/data/my_app.db' }` in a package TO `config: { filename: '.objectstack/data/my_app.db' }`, and move the file there. To keep the file where it is, declare the datasource in the project's configuration instead.

`DatasourceAdminServicePlugin` and `DatasourceConnectionService` take an optional `dataDirectory`, for a host that keeps the platform's data elsewhere than `.objectstack/data` under the working directory. `os serve` passes it.
