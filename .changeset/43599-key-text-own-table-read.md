---
"@objectstack/driver-sql": patch
---

fix(driver-sql): a record id that starts like a number no longer costs an extra catalog read on the platform's own tables

The check that keeps a key text from being rounded on an external table (#43013) also read the column types of the platform's own tables, once per table, when an id happened to start like a number with an exponent (`3e7bkOF7gXbUhJyA`). It never used that reading. It now reads them for external objects only. No answer changes for a registered object. A table that was never registered with the driver is no longer checked on a read, as it already was not on a write.

Clause-②: no
Metadata-protocol: none
