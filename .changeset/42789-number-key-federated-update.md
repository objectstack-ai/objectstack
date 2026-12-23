---
"@objectstack/objectql": patch
---

Clause-②: no
Metadata-protocol: none

A row of an imported table with a number key can be edited. `PATCH /api/v1/data/:object/:id` on such a table answered `400 UPDATE_ID_MISMATCH` for every row, on every database: the engine read the path id as a number in `where` and left the copy in the payload as text, then compared the two. An id written identically in both places is now read once. Two different ids are still refused, and so is a key too large for a JavaScript number, which would otherwise address the row it rounds to.

An update by id of an external object whose `id` is a number also no longer assigns the key column in its statement, so a table keyed by a PostgreSQL `GENERATED ALWAYS AS IDENTITY` column can be edited too.
