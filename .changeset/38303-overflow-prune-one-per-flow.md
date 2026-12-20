---
'@objectstack/service-automation': patch
---

fix(service-automation): terminal runs of one flow that finish together run one run-history overflow prune, not one each

Clause-②: no
Metadata-protocol: none

When many runs of one flow finish at once (a bulk import firing a record-triggered flow per row, a map step's item runs), each terminal write used to read the same overflow and delete the same rows again: 202 writes ran 6888 deletes, 6785 of which found nothing to delete. A write that finishes while a prune of its flow runs now asks that prune for another pass, which reads again and so counts the newest rows. The per-flow history cap and the per-write delete bound are unchanged.
