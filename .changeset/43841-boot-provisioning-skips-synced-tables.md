---
'@objectstack/objectql': patch
'@objectstack/plugin-audit': patch
'@objectstack/service-messaging': patch
---

perf(boot): a boot no longer asks the database about 17 system tables a second time

Clause-②: no
Metadata-protocol: none

`AuditPlugin` (7 tables) and `MessagingServicePlugin` (10 tables) create their system tables when the kernel is ready. The engine's own schema sync has by then covered the same tables in the same boot, so on a database that already has them each plugin repeated the check one table at a time. On a remote libSQL or Turso database that was three sequential round trips per table, 51 per boot, and a hosted environment that had gone idle paid for them before it answered its first visitor.

The engine plugin now records which objects its sync covered, and both plugins skip those. They still provision an object that was registered or extended after the sync, one that a later datasource took over, and one whose DDL the driver refused, which is tried again and reported at `error` as before. The placement report and `skipSchemaSync` / `OS_SKIP_SCHEMA_SYNC` behave as they did. Nothing to change in an app.
