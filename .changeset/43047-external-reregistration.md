---
"@objectstack/driver-sql": patch
---

fix(driver-sql): an external object saved without its remoteSchema or columnMap stops using the old one

Clause-②: no
Metadata-protocol: none

Saving an external object again while the server runs now replaces its whole binding. When the new definition dropped `external.remoteSchema`, reads and writes went on to the table of the old schema, with no error, until the server restarted. A dropped `external.columnMap` likewise went on renaming columns. On SQL Server, the paging key and the `uniqueidentifier` columns read from the old table are read again from the new one.
