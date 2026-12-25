---
"@objectstack/spec": patch
"@objectstack/driver-sql": patch
"@objectstack/driver-turso": patch
"@objectstack/objectql": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

fix(objectql): a delete and a save that names the deleted record no longer pass each other

On PostgreSQL and SQLite, a record that was saved at the moment the record it names was deleted could keep a link to nothing: `restrict` let the delete through, `cascade` left the new line behind, and `set_null` left the link. A delete now locks its record before it looks for what refers to it, and a save locks the records its links name in the transaction of its write. The two then end as if one had come after the other: the delete finds the new record, or the save is refused with `reference_not_found`, the answer a link to a missing record always gets.

- The lock of a save asks only that the record stays. Any number of saves share it, and an update of that record goes on beside them, unless it changes a value that must be unique.
- A save that sends no link locks nothing and opens no transaction. An update that sends an unchanged link back does lock it, because a delete may have cleared that link since the form was read.
- An update that locks its own row before it writes (an `increment`, or a stored field calculated from the row) locks the records its links name first, and an update of one record that moves a total of its header inside a transaction locks the header first; a link is checked before the record it names is held, and one that a hook sets on an `increment` is locked after the row. That is the order a delete takes them in, so the two do not wait for each other.
- Two records that one multi-value link names, deleted at the same moment: before, both deletes succeeded and the link could keep a deleted record. On PostgreSQL one of the two can now be refused with `LOCK_CONFLICT` (409), and can be sent again.
- MySQL, SQL Server, Oracle, MongoDB, the memory driver and remote libSQL behave as before. A delete and a save can also still pass each other for objects outside the default datasource, external objects, rotated tables, a link changed through `updateEach`, a restore from the recycle bin, and system writes other than a flow's.

`IDataDriver` gains one optional member, `rowHoldFor(object, hold)`, and `@objectstack/spec/contracts` the type `DriverRowHold` (`keep`, `change`, `remove`). A driver that leaves it out keeps today's behaviour, so an existing driver needs no change.
