---
'@objectstack/types': patch
'@objectstack/objectql': patch
---

fix(objectql): a save that lost a deadlock says so, not "duplicate record", "fix the summary field" or "no such record"

Clause-②: no
Metadata-protocol: none

Two saves that wait for each other's records make the database stop one of them. Nothing is wrong with that request or with the metadata, but in three cases the answer named another reason:

- **MySQL, the first number of an `autonumber` series** could answer `409 DUPLICATE_RECORD`. It answers `409 LOCK_CONFLICT`: nothing was stored, and the same request can be sent again. `isUniqueViolationError` no longer reads MySQL's own `on duplicate key update`, which stands in the text of every error such a statement meets, as a violation, nor an error whose code is `LOCK_CONFLICT`.
- **A hook or a cascade stopped by a total that lost its lock, outside a transaction that rolled back,** still answers `500 INTERNAL_ERROR`, because what was written before it can be stored. The message no longer tells the author to fix `summaryOperations`; it says that another save held the records, and to check what is stored before sending it again.
- **A hook that catches the lost lock and then writes a record with a reference** answered that the referenced record does not exist or cannot be read. It answers `409 LOCK_CONFLICT`.
