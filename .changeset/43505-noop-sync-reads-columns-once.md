---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a schema sync reads an unchanged table's columns once on PostgreSQL, not five times

Clause-②: no
Metadata-protocol: none

Every boot, and every package install, upgrade and uninstall, compares each table with its object. For a table with nothing to change, the driver read that table's columns from `information_schema.columns` five times on PostgreSQL and six times on MySQL, and on PostgreSQL that view is slow.

The sync now reads the columns once and uses the answer for the added-column, index and drift checks. It reads them again only after it changed one: a column it added, a declared rename it carried, or an auto-reconciled type. PostgreSQL makes one column read per unchanged table; MySQL makes two, the second a narrow check for old `TIMESTAMP` columns.

Which columns, indexes and drift warnings a sync produces is unchanged. An object that declares `renamedFrom` still costs two more reads. Nothing to migrate.
