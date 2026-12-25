---
'@objectstack/plugin-audit': patch
---

perf(plugin-audit): an insert of several rows writes its audit rows in one insert per table

Clause-②: no
Metadata-protocol: none

With auditing on, sample data, an import, `createMany` and any other insert of several rows outside a transaction sent the rows in one insert, and then two inserts for each row: one to `sys_audit_log` and one to `sys_activity`. They now go together, one insert per table, before the insert answers its caller. 200 records send 4 audit inserts where they sent 400. On a local SQLite or PostgreSQL database an insert of 5,000 records takes about a quarter of the time.

- **What is stored is the same**: the same rows and content, in the order of the writes. What the insert's own `after` hooks write is recorded in the same inserts.
- **A row that is refused** leaves no audit row, and the others keep theirs, as before.
- **If the process stops during such an insert**, the audit rows of the records whose turn had not come are lost, as before, and now also those that wait. At most 100 writes wait, for at most one second. The rows of an audit insert that is on its way to the database are lost too, as before, and there can now be up to 100 of those.
- **A hook that reads the two tables** through the engine (`find`, `count`, `aggregate`) finds the rows of the writes before it. A raw SQL statement, a query that reaches the tables through another object, and a read in a transaction the hook opened itself do not see rows that still wait.
- **A hook on `sys_audit_log` or `sys_activity`** runs once per row, as before, but not right after the write it is about.
- **An audit row is never dated ahead of the clock.** In a transaction, writes that came faster than one a millisecond were dated one millisecond apart, so 5,000 records in one insert left rows dated seconds into the future, which sorted after a later change of the same record. Such writes now share a time, and keep their order. Rows that are already stored keep the date they have.
