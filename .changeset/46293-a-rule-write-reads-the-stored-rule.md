---
"@objectstack/plugin-sharing": patch
---

Clause-②: no
Metadata-protocol: none

fix(plugin-sharing): a rule write judges a change against the stored rule read under its lock

Where a sharing rule for a business unit stores one row per record, an update or a delete of the rule reads the stored rule under the lock on its row, just before the write, and compares it with the rule as written. A write that cannot read the rule there fails. `sys_sharing_rule` has a `beforeUpdate` and a `beforeDelete` hook of the sharing plugin for this.
