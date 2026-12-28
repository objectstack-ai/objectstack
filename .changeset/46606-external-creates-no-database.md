---
'@objectstack/driver-sql': patch
'@objectstack/service-datasource': patch
---

fix(driver-sql,service-datasource): an external datasource and a connection test never create a database

Clause-②: no
Metadata-protocol: none

On PostgreSQL and MySQL, connecting to a database that does not exist created it, whoever owned the database. A mistyped name in **Test connection**, or in a saved datasource with `schemaMode: 'external'`, made an empty database on that server and answered that all was well.

- **`schemaMode: 'external'` and `'validate-only'`** create no database, at a save or at a boot. The connect fails with the server's own answer, such as `database "analitycs" does not exist`.
- **Test connection** (`POST /api/v1/datasources/test`) creates no database for any draft, a `managed` one included. It answers `ok: false` with the server's answer.
- **A `managed` datasource** still creates its database when it is saved or booted.

If an external datasource stops connecting after the update, its database was not there before the platform created it, or has been removed: correct the `database` name, or create the database on the server.
