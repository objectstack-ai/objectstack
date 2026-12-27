---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a long save on SQLite no longer stops the whole server until it ends

Clause-②: no
Metadata-protocol: none

SQLite answers inside the server process. A save of several hundred lines was therefore one block of work: until it ended, the server answered nobody, health checks included, and closed connections that had waited too long.

A long transaction now pauses for a moment after every 25 ms of work, so that other requests are read and answered. On the test machine the longest wait of a health check beside a save of 200 lines with totals fell from about 3.5 seconds to about 0.1 seconds, and beside 500 lines from about 9 seconds to about 0.3 seconds. The save itself takes as long as before or a little longer.

The save is still stored as a whole or not at all. SQLite still has one connection, so a request that reads or writes the database waits until the save has ended. This holds for `better-sqlite3` and for the WebAssembly driver. PostgreSQL and MySQL are not affected.

For code of your own that runs inside a transaction: do not wait there for a database read that a request outside it started. That read waits for the connection the transaction holds. This was already so on PostgreSQL when all connections are in use.
