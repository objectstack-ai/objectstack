---
'@objectstack/types': patch
---

Clause-②: no
Metadata-protocol: none

A list filtered by a field of a related object that cannot be read now gets an answer whose `object` names that related object in two more cases. When the related object belongs to a disabled package, `404 OBJECT_PACKAGE_DISABLED` named the listed object; it now names the related one, as its sentence already did. On a host composed with `createHonoApp`, `404 OBJECT_API_DISABLED`, `405 OBJECT_API_METHOD_NOT_ALLOWED` and `404 OBJECT_PACKAGE_DISABLED` about a condition's related object now carry that object in `error.details.object` (with `allowed` on the 405), where they carried none, so the console's list says which condition to remove when that object is closed to the data API. Status, `code` and sentence are unchanged, and a refusal of the listed object itself answers as before.
