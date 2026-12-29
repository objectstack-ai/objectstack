---
'@objectstack/driver-sql': patch
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/spec': patch
'@objectstack/service-analytics': patch
'@objectstack/service-storage': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-security': patch
'@objectstack/rest': patch
'@objectstack/runtime': patch
---

fix(driver-sql,objectql): lists sort and filter by a field stored as JSON on PostgreSQL, and a NUL character in one is refused at the write

Clause-②: no
Metadata-protocol: none

These are the fields that hold a list, and `json`, `address`, `location`, `composite`, `repeater`, `record` and `vector`.

- **Sorting.** On PostgreSQL a list sorted by such a field answered `500`. It is now ordered by the stored text, as on SQLite.
- **NUL characters.** A record write whose value holds the NUL character (`U+0000`) in a text or a key of such a field is now refused on every database with `400 VALIDATION_FAILED`, and `fields[]` names the field. SQLite, MySQL and PostgreSQL stored it before. A program that sends such values has to remove the character first.
- **Rows that already hold one.** On PostgreSQL one such row made "contains" and "is empty" filters on the field answer `500` for everybody. The row is now matched by its other values, it can be read, and an ordinary update repairs it.
- **NUL characters in an address or a request body.** On PostgreSQL the approval request, file and sign-in routes answered `500` for one, and answer `400` now. `GET /security/positions/:name/object-access` answered `503`, and now describes no access, as for any name that is no position. `POST /keys` refuses a name with one, on every database.
