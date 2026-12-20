---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a field that gains a literal default over a column created without one is reported as drift on every SQL dialect, and the safe apply sets it

Clause-②: no
Metadata-protocol: none

When a field gained a literal `defaultValue` (say `'open'`) after its column was created, the column kept no DEFAULT. On SQLite, PostgreSQL and a MySQL `varchar` column nothing reported it, so an insert that omitted the field stored NULL on that database while a new database stored `'open'`. Only a MySQL TEXT column was reported.

The schema-drift differ now reports such a column on every SQL dialect as `default_mismatch` / `set_column_default`, category `safe`: `os migrate plan` lists it, and publishing the object, `os migrate apply` or an `autoMigrate: 'safe'` boot sets the DEFAULT. Stored rows are not rewritten. A table the driver creates under the declaration already carries every literal default, so a fresh database reports nothing.

Setting a boolean or toggle default on MySQL by `ALTER COLUMN … SET DEFAULT` used to write the declared string (`'false'`), which MySQL refuses on a `tinyint(1)` column. It now writes the truth value, as creating the column does.
