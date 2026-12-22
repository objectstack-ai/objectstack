---
'@objectstack/plugin-approvals': patch
---

fix(approvals): where approvals overlap on one record, one that ends without approving puts back the last approved values

Clause-②: no
Metadata-protocol: none

A returned request does not hold its record, so another approval can open on it before the first one ends. When an approval is rejected, recalled or closed because its run ended, each field it changed now goes back to the value of the last approval on the record that was approved, or, where none was, to the earliest value. A value that somebody else changed meanwhile, outside any approval, stays.

While another approval that opened since is still open, no value is put back: the approval that ends last puts back the fields of all of them, also where its own node switches the restore off (`restorePriorValues: false`) or its own prior values are not recorded; its own changes then stay. Changes made in a revise window during which another approval was approved, and not submitted again, stay on the record. Each request still shows the prior values it was opened with. With no other approval on the record, nothing changes.

A returned request that is closed writes its status field only where no newer approval writes the same one; a newer approval that was abandoned between two steps does not count. A pending request writes its own.
