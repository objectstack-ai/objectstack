---
'@object-ui/i18n': patch
---

Remove the five shared-view draft locale keys no code reads any more.

`@object-ui/i18n`: the keys `console.objectView.draft.saveToViewConfirmTitle`, `console.objectView.draft.saveToViewConfirm`, `console.objectView.draft.saveToViewConfirmButton`, `console.objectView.draft.savedForEveryone` and `console.objectView.draft.pendingDraft` are removed from every pack. The console no longer reads them: a shared view's structure is changed under the design mode, not saved from the list. Nothing to migrate.

Clause-②: no
Metadata-protocol: none
