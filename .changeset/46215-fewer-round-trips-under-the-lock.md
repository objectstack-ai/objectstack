---
'@objectstack/driver-turso': patch
'@objectstack/objectql': patch
'@objectstack/plugin-approvals': patch
---

perf(turso): a document saved with its lines holds the write lock for fewer round trips

Clause-②: no
Metadata-protocol: none

On a remote Turso database with short transactions, one save makes every other write to the database wait. A HotCRM quote with five or ten lines held the lock for 32 round trips; now it is 19. No app changes, and every hook, rule and roll-up runs where it ran, with the same result.

- **Reads of one record.** A save asks for the same record many times, each time for other columns. Inside a short transaction the first read by id now takes the whole row, and later reads of it under the same condition are answered from that. A write to a table the read names still makes the transaction ask again.
- **Settings.** The time zone that system work uses is read before the transaction opens. It could already be up to 30 seconds old.
- **Approvals.** The lock on the lines of a record under approval does not ask about a record the same transaction has just created, as long as that transaction has written no approval request. The records a pending approver may read are asked for all objects at once inside a transaction.
- **Roll-ups.** Several totals of the same lines of one record are one query, on every database, and so is the check that reads them again after they are stored.
