---
'@objectstack/driver-sql': patch
'@objectstack/service-package': patch
'@objectstack/driver-turso': patch
---

fix(driver-sql, service-package): a new `sys_packages` on MySQL and MariaDB compares text exactly, and the dev/serve boot names each table that still compares text loosely

Clause-②: yes (widening)
Metadata-protocol: none

On MySQL 8.0.17+ and MariaDB 10.2.2+ with a `utf8mb4` database, the package registry's `sys_packages` table is now created with the same exact collation the SQL data driver gives every table it creates (`utf8mb4_0900_bin` on MySQL, `utf8mb4_nopad_bin` on MariaDB), on its key columns and as the table default. Before, it took the database default on its payload columns and the PAD SPACE `utf8mb4_bin` on `id` and `version`, so `os migrate plan` listed a brand-new `sys_packages` as a table to convert. Where the driver names no exact collation (another character set, an older server), the table is created exactly as before. An existing `sys_packages` is not touched; `os migrate plan` lists it with its converting statement, as before.

The `[schema-drift]` warnings a `pnpm dev` or `os serve` boot prints now include each MySQL or MariaDB object table that still compares text loosely, once per table, with the same `ALTER TABLE` statement `os migrate plan` shows. The boot never runs it.

`SqlDriver` gains one public method, `textCollationForNewTables()`, which answers the collation it names on a table it creates now (`null` off the MySQL family or where it names none). The package service reads it structurally.
