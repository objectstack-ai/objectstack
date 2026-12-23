---
'@object-ui/i18n': patch
'@object-ui/plugin-view': patch
'@object-ui/console': patch
---

fix(console): the restore refusal for a record deleted mid-approval says the delete ended that approval

Clause-②: no
Metadata-protocol: none

Restoring a record from the recycle bin is refused with `RESTORE_APPROVAL_CANCELLED` when the record was deleted while its approval was in progress. The console said "and that approval was cancelled", while the server says "and the delete ended that approval": such a delete can also leave the approval abandoned, and then nothing was cancelled. The console now says what the server says, in all 11 languages. The error code, the translation key (`recycleBin.refusal.approvalCancelled`) and the rest of the sentence are unchanged. Nothing to migrate.
