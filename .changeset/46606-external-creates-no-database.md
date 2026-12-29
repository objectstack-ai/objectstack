---
'@objectstack/driver-sql': patch
'@objectstack/service-datasource': patch
---

fix(driver-sql,service-datasource): an external datasource and a connection test never create a database

Clause-②: no
Metadata-protocol: none

On PostgreSQL and MySQL, connecting to a database that does not exist created it, whoever owned the database. A mistyped name in **Test connection**, or in a saved datasource with `schemaMode: 'external'`, made an empty database on that server and answered that all was well.

- **`schemaMode: 'external'` and `'validate-only'`** create no database, at a save or at a boot. The connect fails with the server's own answer, such as `database "analitycs" does not exist`.
- **Test connection** (`POST /api/v1/datasources/test`) creates no database for any draft, a `managed` one included. When the database does not exist it now answers `ok: false` with the server's answer, where it answered `ok: true`. This holds for a new `managed` datasource too: its test fails until the datasource is saved, and saving it creates the database as before. A script that tests before it creates has to expect that answer.
- **A `managed` datasource** is unchanged. With host and `database` given as fields, it creates a missing database when it is saved or booted. With a `url` it does so only in some combinations of settings, so create the database first.

An external datasource whose database exists keeps connecting, also when the platform once created that database. If one stops connecting after the update, its database is no longer on the server: correct the `database` name, or create the database on the server.
