---
'@objectstack/driver-turso': patch
---

perf(driver-turso): a short transaction asks the reads that a write changes again in the request of that write

Clause-②: no
Metadata-protocol: none

With `shortTransactions` on, a save on a remote Turso database reads its parent record and the lines so far again after every line it writes, because the write changed the answers. Each of these reads was a round trip while the save held the write lock. The driver now sends them along with the write that changes them, so their answers are there when the save asks. In a measured sales quote with ten lines this took the requests of one save from 149 to 63.

What a caller reads does not change: every answer comes from the database, after that write. A read that the database refuses there does not refuse the write: the write is sent once more without it. At most 24 reads are sent along with one request, and a read whose answer nobody wanted six times in a row is no longer sent along.

`onShortTransaction` still counts in `requests` what was sent: such a request counts once. Transactions of a local file, and databases without `shortTransactions`, are unchanged.
