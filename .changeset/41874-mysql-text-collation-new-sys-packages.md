---
'@objectstack/driver-sql': patch
'@objectstack/service-package': patch
'@objectstack/driver-turso': patch
---

fix(service-package): a new `sys_packages` on MySQL and MariaDB compares text exactly, like every table the SQL driver creates

Clause-②: yes (widening)
Metadata-protocol: none

`@objectstack/driver-sql` publishes one addition, and an author writes nothing new: `SqlDriver` gains the public method `textCollationForNewTables()`, which answers the collation the driver names on a table it creates now (`utf8mb4_0900_bin` on MySQL 8.0.17+, `utf8mb4_nopad_bin` on MariaDB 10.2.2+, on a `utf8mb4` database), and `null` off the MySQL family or where it names none.

The package service reads it and creates `sys_packages` with that collation on its key columns and as the table default. Before, a new `sys_packages` took the database default on its payload columns and the PAD SPACE `utf8mb4_bin` on `id` and `version`, so `os migrate plan` listed it as a table to convert right after it was created. Where the driver names no exact collation, the table is created exactly as before. An existing `sys_packages` is not touched: `os migrate plan` still lists it with the statement that converts it, which you run yourself.
