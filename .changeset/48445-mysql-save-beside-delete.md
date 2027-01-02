---
'@objectstack/driver-sql': patch
'@objectstack/objectql': patch
'@objectstack/spec': patch
---

fix(driver-sql): on MySQL a record saved while the record it names is deleted no longer keeps a link to nothing

Clause-②: no
Metadata-protocol: none

On MySQL a delete and a save that names the deleted record could pass each other. The delete did not see the new record, so `restrict` let it through, `cascade` left the record behind and `set_null` left the link. PostgreSQL and SQLite were repaired before. MySQL 8.0.1 and later now answers the same way: when the save is first, the delete finds the new record and its `deleteBehavior` applies; when the delete is first, the save is refused with `reference_not_found`.

- The save does not lock the record it names, so an update of that record does not wait for it, and saves under one record do not refuse each other. The driver locks a row of its own table `_objectstack_object_lock` instead. The next start adds 262,144 rows to that table, which takes about a second, once, and 14 MB on disk. There is nothing to do. Where several servers share the database, the repair holds once all of them run this release.
- A save with a link takes two short statements more, and a transaction where none is open. A server with `binlog_format=STATEMENT` refuses that transaction with `NOT_IMPLEMENTED` (501); set it to `ROW` or `MIXED`.
- A save and a delete of the same record wait for each other up to five seconds. Then one answers `LOCK_CONFLICT` (409).
- One transaction locks at most 4,096 of these rows for what it deletes, and as many for what its saves link to. Past that a very large delete or import goes on as before, and a link to a deleted record can still be stored.
- Where the table cannot be made, saves go on as before and the log has one warning that names the table.

What can now be refused, and was stored before. One of the two then answers `LOCK_CONFLICT` (409), nothing of it is stored, and it can be sent again.

- A transaction updates a record and then saves another one that names it, while somebody deletes that record.
- Two large operations at the same moment, each a delete with hundreds of child records or one transaction with hundreds of saves, also when they have no record in common. Different records can share a lock row; the count of rows keeps this rare, and the chance grows with the size of both. Of 80 deletes of 200 records beside 200 saves none was refused; of two deletes of 1,600 records each, about one in ten was.

Not changed: MariaDB, TiDB, MySQL before 8.0.1, and a delete that a plugin sends to the driver itself.
