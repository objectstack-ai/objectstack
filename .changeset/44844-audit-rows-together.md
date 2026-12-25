---
'@objectstack/plugin-audit': patch
---

perf(plugin-audit): an audit row and its activity row are sent together, so a save on a remote database waits less

Clause-②: no
Metadata-protocol: none

Every audited write stores a `sys_audit_log` row and a `sys_activity` row before it answers. They were sent one after the other, and on a remote database each is a network round trip. They are now sent at the same time. Saving a draft of an empty dashboard went from 14 waits to 11, and publishing it from 18 to 14 (19 to 15 for one that exists).

- The rows and their content are the same, and the write still waits for both.
- When the database refuses the `sys_audit_log` row of a single write outside a transaction, or of one record of an update or a delete of several there, the `sys_activity` row of that write is now stored. Before, it was never tried, and it still is not in a transaction or for a row of an insert of several rows. The log line names the row that was lost; when both are refused, each has a line of its own.
- Inside a transaction the activity row still follows its audit row, and the rows of a unit of work or of an insert of several rows are still written in one insert per table.

Nothing to migrate.
