---
'@objectstack/service-analytics': patch
---

fix(analytics): a refused measure's `Valid measures:` list offers the dataset's duration measures

Clause-②: no
Metadata-protocol: none

A dataset query refused because a measure reads a column the object does not have now also lists the dataset's working
duration measures under `Valid measures:`. That list no longer names a measure whose own column is missing or belongs
to a disabled package. The refusal's code, status and fields are unchanged.
