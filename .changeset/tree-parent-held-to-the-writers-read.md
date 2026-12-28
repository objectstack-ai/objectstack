---
'@objectstack/objectql': patch
---

fix(objectql)!: a tree parent is held to the writer's own read, as every other reference is

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling, export or stored shape changes, and no stored row is read or rewritten by an upgrade. What narrows is the accept set of one kind of write: a `tree` parent the writer cannot read is refused. -->

**BREAKING** accept-set narrowing of every write that sets a `tree` field and is not a system write. No switch restores the old behaviour. It ships as `patch` because it is not a metadata-protocol change.

- **The rule:** a `tree` field may name only a record the person saving can read, as a `lookup`, `master_detail` or `user` field may. Any other parent answers `400 VALIDATION_FAILED` with `reference_not_found` on the field, as a parent that does not exist does, and nothing is stored. This covers a create, an update by id, an update of all matched records, `updateMany`, `batch`, an import and its dry run, and the preview of a write.
- **Order of the reasons:** on an update the reference check answers before the loop check, as on an insert. A parent the person can read that would close a loop still answers `invalid_value`.
- **Unchanged:** a save that sends the stored parent again is not judged, so a record keeps the parent it has. A system write, a flow that runs as the system, a seed and a restore from the recycle bin may set any parent they could set before. An object whose records everyone can read is not affected.

Fix: give the person read access to the parent record, or let a flow that runs as the system (`runAs: 'system'`) set the parent.
