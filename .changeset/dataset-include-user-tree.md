---
'@objectstack/service-analytics': patch
'@objectstack/spec': patch
---

fix(analytics): a dataset can include a user or tree field

Clause-②: yes (widening)
Metadata-protocol: none

A dataset whose `include` names a `user` or `tree` field could be published, but every query on it failed with `DATASET_INVALID`. Such a dataset now answers its queries like one that includes a `lookup` to the same object, with the same row, field and masking rules for the reader. A dataset that joins an object to itself, through a `tree` field or a `lookup` to its own object, now also answers on the path that queries through the engine. Nothing changes for datasets that already worked, and there is nothing to migrate.
