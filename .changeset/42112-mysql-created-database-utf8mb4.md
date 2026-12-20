---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a database the SQL driver creates on MySQL or MariaDB is now utf8mb4

Clause-②: no
Metadata-protocol: none

When the database named in a MySQL or MariaDB connection does not exist yet, the driver creates it at boot. It used to create it with no character set, so the database took the server's default, which is `latin1` on many installations. On such a database the tables the driver creates kept folding case and accents in text filters, uniqueness checks and grouped counts, because exact text comparison is applied only to tables in a utf8mb4 database.

The driver now creates the database with `CHARACTER SET utf8mb4` and lets the server pick its own default collation for utf8mb4. Tables the driver then creates there compare text exactly, as on a utf8mb4 server.

A database that already exists is never changed: its character set stays what it is, and changing it remains an operator's migration. PostgreSQL is unchanged.
