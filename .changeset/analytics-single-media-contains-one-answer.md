---
'@objectstack/service-analytics': patch
---

Clause-②: no
Metadata-protocol: none

`$contains` / `$notContains` on a single-value `image` / `file` field now answer the same way on the dataset door's native SQL face and the draft preview as on the data door and the ObjectQL face, on a deployment whose media columns have not moved yet (the driver still stores such a field as a JSON string). There the operator asks membership, as the data door always did: a single JSON string has no member, so `$contains` matches no row and `$notContains` every row. Before, the native face ran a text match over the stored JSON text and the preview over the drafted id, so `{ "pic": { "$contains": "file" } }` counted every row holding a file on those two faces and none on the other two. On a datasource dialect with no JSON membership construct (an unknown one, SQL Server), the native face answers the same constants instead of the text match, so it still answers there. Once the media columns have moved, every face keeps the substring test over the bare id, unchanged.
