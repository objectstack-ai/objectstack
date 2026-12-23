---
'@objectstack/plugin-audit': patch
'@objectstack/service-storage': patch
'@objectstack/driver-sql': patch
---

fix(driver-sql,plugin-audit,service-storage): MySQL and MariaDB build every index the platform's tables declare

Clause-②: no
Metadata-protocol: none

Two plain indexes could not be built, so each start logged `cannot create index` and a migration plan never read "in sync". Neither is UNIQUE: lookups were slower, and no constraint was missing.

- **`sys_audit_amendment`** (MySQL and MariaDB): the key `(sealed_object, chain_key, kind)` was 3,076 bytes of utf8mb4, and the limit is 3,072. It is `(sealed_object, chain_key)` now.
- **`sys_file.owner_id`** (MySQL): the field declared no length, so the column was `TEXT`, which MySQL cannot key. It declares `maxLength: 255` now, the width of the user id it holds.

**A database that exists already:**

- The start after the upgrade builds the `sys_audit_amendment` index. Where the three-column index exists (PostgreSQL, SQLite), `os migrate plan` lists its drop as safe, and `os migrate apply` drops it.
- On MySQL and MariaDB, `sys_file.owner_id` stays `TEXT` until you run `os migrate apply`, which converts it to `varchar(255)`. No value is cut: if one is longer than 255 characters, the conversion is refused and names the row.

**On MariaDB, `os migrate apply` no longer gives a converted column the default text `'NULL'`.** When it converted a `TEXT` column with no default to `varchar`, a row written later without that field stored the word `NULL` in place of nothing. This affects any text field that was given a `maxLength` after its column was created and is part of an index. If you ran such a conversion on MariaDB before, look for that text in the column.
