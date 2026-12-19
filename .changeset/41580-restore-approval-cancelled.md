---
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@objectstack/plugin-approvals': patch
'@object-ui/core': patch
'@object-ui/i18n': patch
'@object-ui/plugin-view': patch
'@objectstack/client': patch
---

fix(recycle-bin): a record deleted while its approval was in progress is refused on restore with `409 RESTORE_APPROVAL_CANCELLED`

Clause-②: yes
Metadata-protocol: none

A record can be deleted while its approval is pending; the approvals plugin then cancels the request with reason `record_deleted`. Restoring that record from the recycle bin brought it back still reading the in-approval status (for example `approval_status: 'pending'`), with no request left for anyone to decide, so the record could never leave that status through approval.

The restore (`POST /api/v1/data/OBJECT/recycle-bin/ENTRY/restore`, `ObjectQL.restore`) now refuses such an entry with `409 RESTORE_APPROVAL_CANCELLED` and writes nothing; the entry stays in the bin. The refusal's `details` name the row (`object`, `recordId`), the approval's status field (`field`) and the entry (`entryId`). Every row of the entry is judged, so a detail row with its own approval refuses its master's entry too, and the Console's sentence names the record the restore would bring back. A delete that lands between two steps of an approval whose object closes on its outcome, where the decision is held back and the status still reads pending, is refused the same way. The Console shows the reason in the user's language.

A recycle-bin entry's `deleted_at` is now the instant the delete started, before its cascade walk, rather than the instant the entry was written after the walk; `purge_after` follows it. The two differ by the walk's duration. An entry written before this release keeps the later instant, so on such an entry a cascade member whose approval the walk ended can read as ended before the delete and is not refused; the entry's root row is judged as above, and the gap closes as those entries are purged.

Only a row that would come back reading `pending` in the status field the approval's node names (`approvalStatusField`) is refused: the platform judges only the status it writes. An approval whose node names no `approvalStatusField` is not judged, and its record restores as the delete left it. An app that keeps the approval's status in a field it writes itself leaves the record true before the delete starts, writing it back to a value that holds without the approval, such as Draft, in the `beforeDelete` of the record the delete names: the record's own when it is deleted itself; when it leaves through a cascade, the hook of the record that delete names, however many levels above it, because the recycle bin snapshots every cascade member before any member's own `beforeDelete` runs. A record the app wrote back to a non-approval value before the delete restores as before, and so does a record whose request was cancelled by an earlier delete of the same id. With no approvals plugin in the composition there is no such refusal.

`RESTORE_APPROVAL_CANCELLED` is a new member of `RECYCLE_BIN_RESTORE_REFUSAL_CODES` and of the error-code ledger under `@objectstack/objectql`. A client that branches on the restore refusal codes adds one case; a client that does not know it treats it as one more 409 refusal. Nothing to migrate. The `@objectstack/client` `restore` JSDoc now names `RESTORE_APPROVAL_CANCELLED` among the refusal codes.
