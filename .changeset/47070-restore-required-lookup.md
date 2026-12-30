---
'@objectstack/objectql': patch
---

fix(objectql)!: a restore from the recycle bin is refused when a required lookup of a record it would bring back names a record that is gone

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling, export or stored shape changes, and no stored row or recycle-bin entry is read or rewritten by an upgrade. What narrows is the accept set of one kind of write: a restore that would leave a required lookup naming a record that does not exist is refused where its rows were stored. -->

**BREAKING** accept-set narrowing of the recycle bin's restore, on objects with a `lookup` that is `required: true`. No switch restores the old behaviour. It ships as `patch` because it is not a metadata-protocol change.

- **FROM:** a restore checked that the `master_detail` parents of its records exist, and no other link. An order whose customer was deleted after it came back naming a customer that does not exist.
- **TO:** it answers `400 VALIDATION_FAILED` with one `reference_not_found` on the field, the answer of a create with the same values, writes nothing and keeps the entry. The message names the record and the field. When the missing record is in the recycle bin, the message says so and `constraint.recycleBinEntryId` names its entry. `value` is left out for a caller who may not query the field.
- **Order of the reasons:** a record gone for good is answered with the refusals no change can lift; one that is in the recycle bin comes last, after `RESTORE_PARENT_IN_RECYCLE_BIN`.
- **Unchanged:** an optional lookup, a `user` field, a multi-valued lookup of which one record is left, a target that exists but the caller cannot read, and a target that cannot be checked (its object is not registered, or the read of it fails without saying that the server is at fault). When its store is not available, the restore answers that fault, as a create does.

Fix: when the message says the missing record is in the recycle bin, restore that one first. Otherwise create the record again with another one in that field.
