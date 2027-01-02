---
'@objectstack/objectql': patch
---

fix(objectql): saves under one record at the same moment no longer refuse each other over its roll-up totals

Clause-②: no
Metadata-protocol: none

A line can move the totals of several records: its order, the region it names, and the region of the order. Inside a transaction each of them is locked until the commit. They were locked in the order the roll-ups were declared, so two lines saved at the same moment could lock the same two records the other way round, and the database refused one save with `LOCK_CONFLICT`. This was most frequent on MySQL.

- The totals now lock their records in one order, the same for every save: nearest the line first, and by id within one object. It holds for an insert, an update, a delete and a restore, one row or many, and for an update by a condition.
- On PostgreSQL two lines that change orders with each other are both stored, and so are an update by a condition and an update by id of the same lines.
- The locks are taken when the totals are computed, after the `after*` hooks, as before. A slow hook does not hold up saves under another order of the same region.
- A save that moves one record's totals sends no statement more. One that moves several, in a transaction, sends one more for each object they belong to.

What can now be refused, and was stored before: a record is deleted while a save in a transaction moves a total from a record below it (a region is deleted while one of its orders changes). One of the two can answer `LOCK_CONFLICT` (409). Nothing of it is stored, and it can be sent again. On PostgreSQL the save waited before. On MySQL it was seen with many people at once, and not with two.

The code of a refused save changes in one case. A save that was rolled back because its totals lost their locks to another save answered `INTERNAL_ERROR` (500), which says that sending it again does not help. It answers `LOCK_CONFLICT` (409) now. It stays 500 where there was no transaction to roll back, or where a total failed for any other reason.

Not changed: a transaction that changes an order and then adds a line with an automatic number can still meet another numbered line saved on that order.
