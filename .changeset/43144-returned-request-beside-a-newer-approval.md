---
'@objectstack/plugin-approvals': patch
---

fix(approvals): a returned request that is closed because its run ended leaves the record to another approval that opened on it since

Clause-②: no
Metadata-protocol: none

A request that was sent back does not hold its record, so the record can go through a new approval while the old request is still `returned`. When the old request is closed because its run ended, it becomes `recalled` as before. Where the newer approval was approved or is still open, it now puts no value back: the record keeps the values the newer approval has, and stays locked while that approval is pending. The approval status field is left as it is too, where the newer approval writes the same field. Where it writes another field or none, the old request's own field is written as before. This holds for the periodic sweep of requests whose run has ended and for the close when the run is cancelled or fails.

With no newer approval on the record, or where the newer one was itself rejected, recalled or abandoned between two steps, closing the request puts the record back, as before.
