---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/runtime': minor
---

feat(objectql): a hook can tell a recycle-bin restore that puts a reference back from an edit by hand

Clause-②: yes
Metadata-protocol: added
Skills-docs: follow-up owed — skills/objectstack-data hooks text

Deleting a record empties the optional references to it in other records, and restoring it from the recycle bin fills them again. The `beforeUpdate` and `afterUpdate` hooks of those other records were told of the first write (`ctx.referentialFieldClear`) and not of the second. An app whose hook freezes settled records, such as accepted quotes, let the delete through and refused the restore, so a contact deleted by mistake could not come back.

- **New key on the hook context:** `ctx.referentialFieldRestore` is `true` when the update is the restore putting the reference back, and on the undo of that update when the restore fails. It is absent on every other write, a write that a hook makes through `ctx.api` during the restore included. No request can set it. A hook `body` in the sandbox reads it as a `handler` does.
- **What to do:** a hook that returns early on `ctx.referentialFieldClear === true` should do the same on `ctx.referentialFieldRestore === true`.
- **Unchanged:** which hooks run, who may restore, what a restore writes back, and `referentialFieldClear`.
