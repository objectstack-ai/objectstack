---
'@objectstack/driver-sql': patch
'@objectstack/spec': patch
---

fix(driver-sql)!: tables created on MySQL and MariaDB compare text exactly

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is which rows a text equality or membership filter answers, and which values a unique text field and a text grouping treat as one, on MySQL-family tables the SQL data driver creates from this release, a database-side collation with no rewritten metadata form -->

**BREAKING** for text comparison on MySQL and MariaDB. A table the SQL data driver creates there now gives its text columns a binary collation: `utf8mb4_0900_bin` on MySQL 8.0.17 and later, `utf8mb4_nopad_bin` on MariaDB 10.2.2 and later. When the table is created the driver reads the server's version and asks the server whether it has the name; a server that does not list it keeps the default (see below). On those tables text compares the way it does on SQLite and PostgreSQL: two values are equal only when they are identical, so case, accents and trailing spaces count. No switch restores the old behaviour: a deployment that chose a linguistic database collation for its sort order gets code-point order on new tables.

- `$eq`, implicit equality, `$in`, `$ne`, `$nin` and `?field=value` on text stop folding case and accents. `{ status: 'ACTIVE' }` no longer matches `active`; `{ name: { $ne: 'northwind' } }` now keeps `Northwind`.
- A unique text field accepts values that differ only by case or accent (`Acme` beside `acme`), and a count grouped by a text field keeps them apart.
- Sorting on a text column becomes code-point order (`Z` before `a`, `Wonka` before `northwind`), as on SQLite. The spec has never promised an order for text.

Not changed:

- **Tables that already exist.** A table created before this release keeps the collation it was created with (the server default folds case and accents) until it is converted; nothing is converted at startup, and the operator-run conversion of existing tables comes with #41874's PR 2. Until then one database can hold both kinds: filters on an old table still fold, filters on a new one do not. A relation filter from an old table into a new one answers the right rows but cannot use the old table's index on that column, so it is slower until the old table is converted.
- **Databases that are not `utf8mb4`** (`latin1`, `utf8mb3`), a connection configured with another character set, MySQL older than 8.0.17, MariaDB older than 10.2.2, TiDB, and any server whose `information_schema.COLLATIONS` does not list the name: tables are created as before, and the driver logs one warning the first time it creates a table there, naming the reason and what to change. A server at 8.0.17 or later that lists `utf8mb4_0900_bin` takes it, whatever it calls itself, unless its version text names TiDB or MariaDB.
- **`sys_packages`.** The package service creates this table with its own DDL, not through the data driver. Its `id` and `version` columns name `utf8mb4_bin` there, and its other columns take the database's default collation; #41874's PR 2 covers it.
- **External datasources** on MySQL: tables the platform does not create follow the remote database's collation.
- `$contains`, `$startsWith`, `$endsWith`, `$like` and the other string operators were already case-exact on MySQL and are unchanged; `$icontains`, `$ilike` and search still fold ASCII case.
