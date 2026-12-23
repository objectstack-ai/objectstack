---
'@objectstack/service-analytics': patch
---

fix(service-analytics): every analytics door asks the caller's read admission before it judges a field

Clause-②: no
Metadata-protocol: none

- **The read admission comes first.** `POST /analytics/query`, `POST /analytics/sql` and `POST /analytics/dataset/query` (the draft preview included) ask whether the caller may read each object the request names, related and included objects among them, before they judge a member of the request or compile the dataset. A caller who may not read one of them gets `403 PERMISSION_DENIED` naming the object, whatever fields the request names; a permission check that could not decide still answers `503 SERVICE_UNAVAILABLE`.
- **Unchanged for a caller who may read the objects.** A field the object does not have is still refused `400 INVALID_FIELD` with the object's known fields and the spelling hint, and a dataset that does not compile is still refused `400 DATASET_INVALID` with its reason. A name that is neither a cube nor an object still answers `404 CUBE_NOT_FOUND` to every caller.
