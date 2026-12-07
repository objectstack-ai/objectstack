---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a `$in` / `$nin` of more than 1,000 values runs on Oracle, and one past SQL Server's 2,100-parameter ceiling is refused by name

Clause-②: no
Metadata-protocol: none

A literal `$in` / `$nin` list compiled to one IN list however long it was. Oracle refuses an IN list of more than 1,000 expressions (ORA-01795), so on an Oracle datasource a read naming more than 1,000 values failed. On Oracle a longer list is now emitted as several lists of at most 1,000: `$in` as their disjunction, `$nin` as their conjunction inside the same NULL-safe arm, which select the same rows.

SQL Server refuses a request of more than 2,100 parameters, and splitting a list does not change how many it binds. A `$in` / `$nin` list of more than 2,100 values on a SQL Server datasource is now refused before any statement is built, as `INVALID_FILTER` / 400 naming the ceiling, instead of reaching the server and coming back as its own error. A statement whose lists each fit but whose parameters together pass the ceiling is still answered by the server's error.

SQLite, PostgreSQL and MySQL, and every list within the ceilings, compile to the same SQL as before.
