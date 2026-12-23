---
'@objectstack/objectql': patch
'@objectstack/plugin-audit': patch
'@objectstack/service-messaging': patch
---

perf(plugin-audit, service-messaging): a boot no longer checks 17 system tables a second time, one by one

Clause-②: no
Metadata-protocol: none

At `kernel:ready` the audit and messaging plugins provision their system tables. They used to run `syncObjectSchema` for each one, although `ObjectQLPlugin` had synced the same tables moments earlier, in one batch on a driver that has one. On a remote Turso database that was 51 extra round trips in sequence on every cold start.

They now sync only the tables the engine's own sync did not cover: one registered, extended or moved to another datasource after it, and one whose DDL failed in it. An engine that does not say which tables it covered (a custom or test engine) gets every table synced, as before. The `error` line for a table that could not be created, the audit plugin's report of where each table landed, and `skipSchemaSync` / `OS_SKIP_SCHEMA_SYNC=1` behave as before.
