---
'@objectstack/objectql': patch
---

docs(objectql): say when a restore from the recycle bin refuses to put a link back

Clause-②: no
Metadata-protocol: none

The pages and a comment of the restore left out one refusal, and nothing about the server changes. A restore puts a link back only when the person who restores can read the restored record. Otherwise it answers `400 VALIDATION_FAILED` with `reference_not_found` on the field, and the entry stays in the bin. The page on validation rules now says that a `tree` parent that closes a loop is refused.
