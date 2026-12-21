---
'@objectstack/spec': patch
---

docs(spec): the `aggregate` measure-filter TSDoc names every case where a MySQL-family table keeps the database's text collation

Clause-②: no
Metadata-protocol: none

The TSDoc on the driver capability that says text comparison in a measure filter follows the backend collation now lists all the cases the SQL driver leaves at the database's collation: a database that is not `utf8mb4`, a connection configured with another character set, MySQL older than 8.0.17, MariaDB older than 10.2.2, TiDB, a server that does not list the collation, and an external datasource. It also says an older table is named by `os migrate plan` and the dev/serve boot and is never converted unasked. Comment only; no schema, type or behaviour changes.
