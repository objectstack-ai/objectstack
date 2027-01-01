---
'@objectstack/driver-sql': patch
'@objectstack/cli': patch
'@objectstack/service-datasource': patch
'@objectstack/service-cluster': patch
---

fix: a wrong MySQL password, the libSQL banner, two edits of one datasource and a stop during an audit seal say what happened

Clause-②: no
Metadata-protocol: none

- **MySQL sign-in without TLS:** the refusal now also says that the password may be wrong. MySQL gives a wrong password the same answer as a missing TLS connection, and the text named TLS only.
- **Start banner on a remote libSQL database:** it names the driver in use, `TursoDriver(libsql)`. It said `SqlDriver(better-sqlite3)`.
- **Two edits of one datasource at the same time:** `PATCH /datasources/:name` answers the later one `409 RESOURCE_CONFLICT` and asks to load the datasource again. It was `400 DATASOURCE_ADMIN_ERROR`, in some cases with "Duplicate record refused on 'Metadata History'". Nothing was saved for that edit before either.
- **Stopping a server during an audit seal:** the cluster service closes after the plugins that use it have stopped, so the seal in progress keeps its lock and no longer logs `AuditSealer: sealing 'sys_audit_log' FAILED`.
