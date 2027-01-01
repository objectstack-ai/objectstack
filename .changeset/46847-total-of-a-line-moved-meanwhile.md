---
"@objectstack/objectql": patch
---

fix(objectql): a roll-up total no longer counts a line that another save had just moved to that parent

When one person moved a line from parent X to Y, and at the same moment another person deleted the line, changed it by a condition, or saved it whole with the parent X it had, the stored total of Y kept counting the line until a line under Y was saved again. Nobody was told. A delete, an update by condition and a whole save by id now know which parent the line had when they landed, and recompute that parent too. It holds on its own and inside a transaction, on PostgreSQL, MySQL and SQLite.

What it costs, only for an object that a roll-up reads:

- A delete by id, a whole save by id, and a write by condition of one line whose hooks had it read: no statement more. The statement compares the parent that was read, and only when the line has another one by then is it read again under a lock and written once more.
- An update or delete by condition without hooks and outside a transaction: the read it made before is made under a lock, so a transaction is opened around the read and the write.
- A driver without row locks (memory, MongoDB, remote Turso): an update or delete by condition of two or more lines whose after hooks had them read, and a delete by condition that first looks for the records that refer to the lines, send two reads where they sent one.

One case stays: a whole save by id on a driver without row locks still does not know that the line was moved in between. Neither does an `increment` whose row could not be locked.

Clause-②: no
Metadata-protocol: none
