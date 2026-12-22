---
"@objectstack/driver-sql": patch
---

`os migrate plan` no longer lists a column change for every json column on MariaDB. MariaDB stores a `json` column as `longtext` with a `json_valid` check, and the driver now reads such a column as `json`, so a new database shows no column change. A json field whose column was changed by hand to `varchar`, `text` or a plain `longtext` is still listed. Reading a whole MariaDB database with `introspectSchema()`, which failed with "Undefined binding(s)", works too.
