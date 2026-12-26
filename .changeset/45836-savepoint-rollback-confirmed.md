---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a savepoint counts as rolled back only once the database has confirmed it

Clause-②: no
Metadata-protocol: none

On PostgreSQL, a hook that catches a statement the database refused, and returns, has its savepoint rolled back, and the save goes on without what the hook wrote. The SQL driver recorded that rollback before the database had answered it. It now records it after the answer.

When the answer takes longer than 5 seconds, the save fails with the error of the refused statement and is rolled back as a whole. Before, it went on. MySQL and SQLite do not take this path.
