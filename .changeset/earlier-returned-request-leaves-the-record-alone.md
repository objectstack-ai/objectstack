---
'@objectstack/plugin-approvals': patch
---

fix(approvals): an approval that ends without approving leaves the record to another approval that opened on it since

Clause-②: no
Metadata-protocol: none

When a request is rejected, recalled or closed because its run ended, the record's values stay as they are if another approval opened on the record after this approval began, and that one was approved or is still open. If the other one was itself rejected, recalled or abandoned between two steps, or there is none, the record is put back, as before.

An approval that leaves the record to one that is still open also leaves its older values with it. If that one is rejected or recalled too, the record goes back to its values from before both, in whatever order they end. If it is approved, its own values stay. Each request still shows the prior values it was opened with.

A returned request that is closed writes its status field only where no newer approval writes the same one; a newer approval that was abandoned between two steps does not count. A pending request writes its own.
