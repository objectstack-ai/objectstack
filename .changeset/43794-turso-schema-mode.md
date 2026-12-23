---
'@objectstack/driver-turso': patch
---

fix(driver-turso)!: a Turso datasource keeps the `schemaMode` it is given

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or accepted metadata value changes: `schemaMode` was always accepted on a datasource, and the driver now does what it says -->

**BREAKING** for a host that asks a Turso driver to create, change or drop a table on a datasource declared `external` or `validate-only`.

The driver dropped `schemaMode`, so it treated every datasource as one it manages. On a local file with an external table keyed past 2^53, a list answered row `9007199254740993` with the id `9007199254740992`, and a delete by that listed id removed the other row and reported success.

- FROM a list over an external table in a local or embedded-replica file rounding an integer past 2^53, TO that integer as a string of its digits. An update or a delete by a listed id reaches the listed row.
- FROM `initObjects`, `syncSchema`, `syncSchemasBatch` and `dropTable` changing the database on such a datasource, TO `403 EXTERNAL_SCHEMA_MODE_VIOLATION` with nothing run, in local, replica and remote mode. The fix is to change the table with the remote system's own tools, or to declare the datasource `managed` if ObjectStack owns its tables.
- A datasource that declares `managed`, or no `schemaMode`, is unchanged.

`TursoDriverConfig` now declares `schemaMode`.
