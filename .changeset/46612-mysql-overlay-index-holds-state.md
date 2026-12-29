---
'@objectstack/metadata-protocol': patch
---

On MySQL, an email template in a second language can be drafted, published and rolled back, as on SQLite and PostgreSQL.

Clause-②: no
Metadata-protocol: none

The unique indexes over stored metadata are scoped to a row's state, and were sent to MySQL as partial indexes, which it has none of. The declared index stayed in place, and it does not know the state: a draft of a template in any language but the default one was refused with `409 UNIQUE_VIOLATION`, and so was "publish all" for the whole package. MySQL 8.0.13 and later now get the same two indexes as a functional key part, on the next metadata write after the upgrade. The boot log no longer carries a parse error for them. Rows that already repeat keep the previous index in force and are listed, as on the other databases.

On MySQL, replacing one of the platform's unique indexes is now one statement, so the table is never without its key.

MariaDB has no functional key part and keeps the declared index.
