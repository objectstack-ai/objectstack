---
'@objectstack/plugin-approvals': patch
---

fix(approvals): a returned request that is closed because its run ended leaves the record alone when another approval opened on it since

Clause-②: no
Metadata-protocol: none

A request that was sent back does not hold its record, so the record can go through a new approval while the old request is still `returned`. When the old request is closed because its run ended, it becomes `recalled` as before, and the record now stays as the newer approval has it: its approval status field, its values and its lock. This holds for the periodic sweep of requests whose run has ended and for the close when the run is cancelled or fails.

With no newer approval on the record, closing the request puts the record back, as before.
