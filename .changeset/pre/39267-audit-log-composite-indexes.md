---
'@objectstack/plugin-audit': patch
---

perf(plugin-audit): the audit log indexes the system overview's audit counts

Clause-②: no
Metadata-protocol: none

`sys_audit_log` declares two more indexes, `(created_at, action)` and `(created_at, user_id)`. The system overview dashboard counts the audit events of its date range grouped by action and by user; with single-column keys only, SQLite found the rows through the `created_at` index and then read each one from the table, and an audit row is wide (it carries the before and after state). On a ledger of about 200,000 rows each count read hundreds of megabytes from a cold cache and held the process for seconds. Each count is now answered from the new index alone.

Nothing to do on upgrade: the next boot's schema sync builds both indexes on the existing table (on PostgreSQL concurrently, so writes are not blocked meanwhile). `os migrate plan` lists them as safe `create_index` operations for a deployment that runs with `OS_SKIP_SCHEMA_SYNC=1`.
