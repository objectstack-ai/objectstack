---
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
'@objectstack/core': patch
'@objectstack/service-analytics': patch
'@objectstack/spec': patch
---

feat(driver-sql,driver-turso): the SQL drivers evaluate the unit-grant leaf, and a MySQL count reads the grants once

Clause-②: yes (widening)
Metadata-protocol: none

- **`supports.fixedReadLeaves` lists `UnitSharedRecordIds`** beside `SharedRecordIds` on `driver-sql` and on the drivers built on it: `driver-sqlite-wasm`, and `driver-turso` in local, embedded-replica and remote mode. The engine now passes the leaf to them. Nothing in the platform writes the leaf yet, so no answer changes.
- **On MySQL, a read whose condition holds a share-grant leaf states an optimizer hint**, `SET_VAR(max_heap_table_size=…)`, on its own `SELECT`. MySQL priced a list of more than about 40,000 grants as if it went to disk, and looked the grants up again for every record of a count. Measured on MySQL 8.0 with 1,000,000 records and 100,000 grants, a count goes from 8.4 s to 1.2 s; a read of a few records is unchanged. The hint holds for one statement and reserves no memory. Today's sharing scopes gain it too.
- **Analytics statements state the same hint**, and `/analytics/sql` prints it. The text is `MYSQL_FIXED_READ_LEAF_PLAN_HINT`, a new export of `@objectstack/core`.

No app has to change.
