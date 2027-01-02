---
'@objectstack/driver-sql': patch
---

fix(driver-sql): people saving records of one number series at the same moment no longer wait for each other's whole save

Clause-②: no
Metadata-protocol: none

- On PostgreSQL and MySQL, an `autonumber` taken inside a transaction (a save with hooks, a batch, an import) is now issued by one statement on a connection of its own, and the counter is free again at once. Before, the counter stayed locked until the save committed, so saves of one series ran one after another. Measured with HotCRM on PostgreSQL, 20 ms from the database, five people each saving a quote with five lines: the last one is done after 1.9 s instead of 6.5 s.
- Two such saves that also touch the same record no longer end in a `LOCK_CONFLICT` because of the number.
- A save or a batch that is rolled back now leaves a gap in the numbers on these two databases, as a refused save outside a transaction always did. An `autonumber` is unique and ever-increasing, not gapless. SQLite and Turso are unchanged.
- The driver opens up to two more connections per process for this, only while they are used. Count them if your database has a tight connection limit.
- If another transaction holds a counter for more than 10 seconds, the save is refused with `LOCK_CONFLICT` (409) and can be sent again. This can happen while servers of the previous version and of this one run side by side.
