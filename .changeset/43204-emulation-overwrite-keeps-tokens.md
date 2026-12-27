---
'@object-ui/core': patch
'@object-ui/plugin-form': patch
---

fix(core,plugin-form): Overwrite in the save-conflict dialog over the client batch emulation re-keys only the stale record and does not write the same changes twice

Clause-②: no
Metadata-protocol: none

On a data source without a transactional batch, a form with child rows is saved by running each write in turn (`emulateBatchTransaction`). When one of those writes was refused as stale, choosing **Overwrite** sent the whole batch again with every version token dropped: the writes that had already landed ran a second time, and a second stale record in the same save was overwritten without a dialog.

- **`@object-ui/core`.** The emulation's refusal now names the failing operation in `details.failedOperation` (`{ index, object }`), the same place and shape a refused server batch uses, and lists in `details.committedOperations` (`{ index, result }`) the operations that ran and stay written: every update and delete before the refusal, and a create whose rollback delete failed.
- **`@object-ui/plugin-form`.** `saveBatchWithOcc` re-keys only the refused operation to the version the conflict named, keeps every other operation's token, and leaves out what is already written, so a second stale record opens a second dialog. The result is still index-aligned with the operations the caller passed, and a write that landed before **Keep editing** is remembered, so the next save from the same form does not meet it as a conflict.
