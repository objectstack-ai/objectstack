---
'@objectstack/objectql': patch
---

fix(objectql)!: a write that would put a record under itself through a `tree` field is refused

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling, export or stored shape changes, and no stored row is read or rewritten by an upgrade. What narrows is the accept set of one kind of write: a `tree` parent that closes a loop is refused where it was stored. -->

**BREAKING** accept-set narrowing of every write that sets a `tree` field. No switch restores the old behaviour. It ships as `patch` because it is not a metadata-protocol change.

- **FROM:** the parent named by a `tree` field was not checked for a loop. Setting A's parent to a record below A, or to A itself, answered `200` and was saved. No top-level record reached the records of that loop, so the tree view and every other reader that starts at the top lost them.
- **TO:** such a write answers `400 VALIDATION_FAILED` with `invalid_value` on the field, and nothing is stored. This covers an update by id, an update of all matched records (refused when the parent is one of them or sits below one), `updateMany`, `batch`, an import, and new records that name each other. The preview of a write, and so an import's dry run, answers the same.
- **System writes are judged too:** a seed, a flow or a migration that would store a loop is refused at that row.
- **Rows are judged in order.** "A under B, then B under X", with B below A today, is refused at its first row. Write the move that opens the loop first.
- **A restore from the recycle bin** that would close a loop, because the records were moved while one was deleted, is refused whole and the entry stays. Move the records first, then restore.
- **Unchanged:** a save that sends the stored parent again is not judged, so a record in a loop stored earlier can still be edited, and moved out of it. A plain `lookup` to the same object may still loop. Stored loops are not reported or repaired.
- **Limits:** a chain of more than 1000 records above the new parent is refused, because it cannot be checked. Two writes at the same moment in separate transactions can still close a loop together.

Fix: choose a parent that is not the record and not below it, or leave the field empty.
