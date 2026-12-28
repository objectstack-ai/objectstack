---
'@objectstack/driver-turso': patch
---

perf(driver-turso): a short transaction does not send the same read twice

Clause-②: no
Metadata-protocol: none

With `shortTransactions` on, a save on a remote Turso database repeats many reads while it holds the write lock: who owns the parent record, whether an approval is open on it, whether the product exists. The driver now answers a repeated read from what the same transaction has already read. In a measured sales quote with ten lines this took the requests of one save from 364 to 149.

What a caller reads does not change. The transaction holds the write lock from its first answer to its end, so only its own writes can change a row, and a write forgets every answer that names its table. In a database with a trigger, a view, a virtual table, a foreign key or an `AUTOINCREMENT` column, every write forgets every answer. A refused statement and an undone part do too. A read that depends on the clock or on a random number is always sent.

`onShortTransaction` reports in `requests` what was sent, so a read answered this way is not counted. Transactions of a local file, and databases without `shortTransactions`, are unchanged.
