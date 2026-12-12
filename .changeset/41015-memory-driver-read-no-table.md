---
'@objectstack/driver-memory': patch
---

fix(driver-memory): a read on an object no schema sync has declared no longer creates its table, so a fresh in-memory store boots under the protocol-19 boot guard

Clause-②: no
Metadata-protocol: none

`InMemoryDriver`'s read verbs (`find`, `findOne`, `count`, `distinct`, `aggregate` in both its query and pipeline forms, and the related-record read behind a nested-relation filter) used to make an empty table for an object they had never seen. The boot guard reads `sys_migration` before the first schema sync, so on a fresh store that read made the ledger table, the sync then counted it as found rather than created, and `getSchemaSyncStats()` reported `existing: 1`. The guard took the store for one an earlier release created and refused the boot with `FORM_TYPE_SWITCH_REQUIRED`.

A read now answers from an empty table and leaves the store as it found it: `getSchemaSyncStats()` stays at `existing: 0` until a write or a restored store puts a table there. Writes still make the table on first use, and a store that held rows before the sync (`initialData` or a persistence adapter) is still reported as found and still refused when its ledger carries no switch record.
