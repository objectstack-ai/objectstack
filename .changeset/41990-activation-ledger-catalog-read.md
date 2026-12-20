---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a MySQL or MariaDB boot no longer logs a refused CREATE for the activation ledger's package-less index that is already in place

Clause-②: no
Metadata-protocol: none

Every boot after the first of one MySQL or MariaDB database logged `[sql-driver] DATABASE_ERROR … ER_DUP_KEYNAME … Duplicate key name 'uniq_sys_metadata_activation_packageless'` (on MariaDB, ER_DUP_FIELDNAME first), for an index that was already there. The MySQL family has no `CREATE INDEX IF NOT EXISTS`, so the migration sent the build at the standing name and read the refusal as "already there", while the driver had already written the refusal to the log.

The migration now reads `information_schema.statistics` before any DDL and leaves an index that stands alone, so a later boot sends no statement the server refuses. A catalog read that fails builds as before, and an index built between the read and the build is still read as in place. PostgreSQL and SQLite are unchanged. The grant table's package-less guard reads the catalog through the same shared statement; its text is unchanged.
