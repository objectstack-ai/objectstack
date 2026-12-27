---
'@objectstack/driver-turso': patch
---

perf(driver-turso): a short transaction asks the reads that a write changes again in the request of that write

Clause-②: no
Metadata-protocol: none

With `shortTransactions` on, a save on a remote Turso database reads its parent record and the lines so far again after every line it writes, because the write changed the answers. Each of these reads was a round trip while the save held the write lock. The driver now sends them along with the write that changes them, so their answers are there when the save asks. In a measured sales quote with ten lines this took the requests of one save from 149 to 63.

What a caller reads does not change: every answer comes from the database, after that write. A read that the database refuses there does not refuse the write: the request is undone and sent once more without the reads.

How many go along is limited: 24 reads and 400 rows for one request, and a read is left out when its answer was not wanted several times in a row. Nothing goes along in a database with a trigger, a view, a virtual table, a foreign key or an `AUTOINCREMENT` column, where a write still forgets every answer.

`onShortTransaction` still counts in `requests` what was sent: a write and the reads behind it count once. Transactions of a local file, and databases without `shortTransactions`, are unchanged.
