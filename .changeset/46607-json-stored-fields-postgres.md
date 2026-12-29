---
'@objectstack/driver-sql': patch
'@objectstack/core': patch
'@objectstack/service-analytics': patch
'@objectstack/service-storage': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-security': patch
'@objectstack/rest': patch
'@objectstack/runtime': patch
---

fix(driver-sql): lists sort and filter by a field stored as JSON on PostgreSQL, also where a row holds a NUL character

Clause-②: no
Metadata-protocol: none

These are the fields that hold a list, and `json`, `address`, `location`, `composite`, `repeater`, `record` and `vector`.

- **Sorting.** On PostgreSQL a list sorted by such a field answered `500`. It is now ordered by the stored text, as on SQLite.
- **A stored NUL character (`U+0000`).** On PostgreSQL one row that holds it in a text or a key of such a field made "contains" and "is empty" filters on the field answer `500` for everybody. The row is now matched by its other values, it can be read, and an ordinary update repairs it. A write that holds the character is stored, on every database, as before.
- **NUL characters in an address or a request body.** On PostgreSQL the approval request, file and sign-in routes answered `500` for one, and answer `400` now. `GET /security/positions/:name/object-access` answered `503`, and now describes no access, as for any name that is no position. `POST /keys` answered `500` for a name with one, and answers `400` now.
