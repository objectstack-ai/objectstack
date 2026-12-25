---
'@objectstack/objectql': patch
---

fix(objectql)!: a restore from the recycle bin that would close a parent loop is refused before it writes, and says so

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling, export or stored shape changes, and no stored row or recycle-bin entry is read or rewritten by an upgrade. What narrows is the accept set of one kind of write: a restore that would leave a record below itself through a `tree` field is refused where its rows were stored. -->

**BREAKING** accept-set narrowing of the recycle bin's restore, on objects with a `tree` field. No switch restores the old behaviour. It ships as `patch` because it is not a metadata-protocol change.

- **FROM:** only the references a restore gives back were checked for a loop, not the rows it writes. Restoring P under R, after R had been moved below a record that still named P, stored the loop P, R, P. So did restoring a branch whose records were already in a loop when they were deleted. A loop closed by a reference was refused, but only after the rows had been written and undone, and in the words of an edit ("cannot be set to", "Choose a record that is not below this one").
- **TO:** the rows and the references are judged together before the first write. A restore that would close a loop answers `400 VALIDATION_FAILED` with `invalid_value` on the `tree` field, writes nothing and keeps the entry. The status and code are those of an edit that closes a loop; the sentence is a restore's own. It names the record, the parent it would come back with, the loop, and what to change. A record the restore does not bring back is named only when the caller's own read returns it with the `tree` field; the others show as `…`, and `value` is left out when the parent is not named. A caller who may not query that field gets no parent of any record, a restored one included: the sentence names at most one restored record, and `value` is left out.
- **Order of the reasons:** the loop is answered before `RESTORE_PARENT_IN_RECYCLE_BIN`, because restoring that parent first would not open the loop, and after the refusals no change can lift.
- **Limit:** a restored record with more than 1000 records above it is refused, because it cannot be checked. An edit has the same limit.
- **Unchanged:** a restore that closes no loop, and one under a loop stored above it that it does not join. Stored loops are not reported or repaired.

Fix: change the parent of the record the message names, then restore again. When the message says that record has no parent now, choose another parent for it first: the restore would otherwise put it back below the restored one. When every record of the loop is in the entry, create the records again.
