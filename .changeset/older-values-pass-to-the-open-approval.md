---
'@objectstack/plugin-approvals': patch
---

fix(approvals): when approvals that overlap on a record all end without approving, the record goes back to its values from before the first of them

Clause-②: no
Metadata-protocol: none

An approval that ends without approving leaves the record to another approval that is still open on it. It now also leaves the older values with that approval: if that one is rejected or recalled too, the record goes back to the values from before both, in whatever order they end. If it is approved, its own values stay. An approval that was abandoned between two steps no longer counts as approved, and no longer keeps a returned request from writing its status field as it is closed. Each request still shows the prior values it was opened with.
