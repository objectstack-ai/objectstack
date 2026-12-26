---
'@objectstack/plugin-audit': patch
'@objectstack/objectql': patch
'@objectstack/core': patch
---

fix(plugin-audit,objectql): the clean-up of expired records writes no audit row for the records it deletes

Clause-②: yes (widening)
Metadata-protocol: none

An app that declares `lifecycle.retention` or `lifecycle.ttl` on its own object got one `sys_audit_log` row, with the whole record in `old_value`, and one `sys_activity` row for each record the platform's clean-up deleted. So the database did not shrink, and where no archive store is registered nothing ever took the ledger rows away. ADR-0057 §3.3 rules that the clean-up's own deletes are neither audited nor activity-logged; only the platform objects named in the audit writer's exclusion list had that.

Now it holds whoever declared the object. The platform objects the list does not name are covered too: an unfinished upload or a deleted file (`sys_file`), a flow dispatch (`sys_flow_dispatch`), a write receipt (`sys_write_receipt`), and an entry of the metadata audit trail (`sys_metadata_audit`), which leaves the live table only once an archive store holds its copy.

Everything else is recorded as before: a delete by a person, by an app's code or by another system process, and what goes with an expired record without having expired itself (a child record deleted by `deleteBehavior: 'cascade'`, a lookup set to null, a record an app's hook deletes during the clean-up). There is no switch for it on an object, and rows already in the two tables stay.

For code that records writes in an `afterDelete` hook: `storedHookRow(ctx)` answers `expired: true` on such a delete, and leaves the member out on every other write.
