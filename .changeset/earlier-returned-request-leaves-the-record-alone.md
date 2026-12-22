---
'@objectstack/plugin-approvals': patch
---

fix(approvals): closing an earlier returned request leaves the record alone when a newer approval exists on it

Clause-②: no
Metadata-protocol: none

The record's values stay as they are, and the earlier request writes its status field only where no newer approval writes the same one. With no newer approval on the record, closing the request puts the record back, as before.
