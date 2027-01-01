---
'@objectstack/plugin-security': patch
---

fix(plugin-security): an edit or a delete by an id that no record can have answers the 400 a read answers, not "no access"

Clause-②: no
Metadata-protocol: none

On an external table with a uuid key, `PATCH` and `DELETE /api/v1/data/OBJECT/abc` answered 403, "You do not have access to this record", to an administrator too. They now answer the `INVALID_FILTER` / 400 that `GET` answers, which says what is wrong with the id. The same holds for a number key and an id with a fraction, and for one with letters except on SQLite, where such an id names no record and is answered 404.

Nobody can write more than before. A person without the permission, a record a row rule keeps from them, and a row rule that does not compile still answer 403. A database that fails during the check still refuses the write. Inside an open transaction on PostgreSQL, a malformed uuid may be answered 500 instead of the 400; nothing is written then either.
