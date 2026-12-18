---
'@objectstack/driver-sql': patch
---

fix(driver-sql): MySQL column changes keep the rest of the column; TEXT column defaults follow the declaration; a PostgreSQL `NOW()` text default stores the UTC instant

Clause-②: no
Metadata-protocol: none

Three fixes to the SQL driver's schema sync.

- **MySQL: a column change keeps the rest of the column.** Making a column nullable or NOT NULL (`storage.notNull` changed, applied by a publish or `os migrate apply`), or changing a `varchar` length, rewrites the column with `ALTER TABLE … MODIFY`, which drops whatever it does not repeat. It used to repeat only the base type, a character length and the nullability. A column lost its DEFAULT, so an insert that omitted the field stored NULL or was refused; a `currency` or other decimal column became `decimal(10,0)` and its stored values were rounded to whole numbers; a `datetime(3)` column lost its milliseconds; and a `varchar` length change made a NOT NULL column nullable. The column is now rewritten from what MySQL reports for it: its full type, character set and collation, DEFAULT, `ON UPDATE` and comment. Only the change asked for is applied. On a MariaDB server, which reports column defaults in a different form, the column is not rewritten this way: the change runs as before and logs a warning that the column's DEFAULT is dropped.
- **MySQL: a TEXT column's DEFAULT follows the field's declared `defaultValue`.** When the declared default changed or was removed, nothing reported it, and inserts kept storing the old value. A TEXT column created by an earlier release with no DEFAULT was not reported either, even when the field declares one. A changed default, a default removed from a nullable column, and a missing DEFAULT are now reported as `safe` and applied by the boot's safe reconcile, a publish or `os migrate apply`. A default removed from a NOT NULL column is handled like on any other column: `needs_confirm` or `destructive`. MySQL refuses `ALTER COLUMN … SET DEFAULT` on TEXT, so the column is rewritten with `MODIFY … DEFAULT ('value')`.
- **PostgreSQL: a `NOW()` default on a text column stores the canonical UTC instant.** A `text` or `varchar` column whose field declares `defaultValue: 'NOW()'` used to store the server's local timestamp as text (`2026-12-17 06:42:53.747569+08`). It now stores `2026-12-17T06:42:53.747Z`, the same text SQLite and MySQL store. This applies to columns created from now on. An existing column keeps its old DEFAULT, and rows already stored are not rewritten.
