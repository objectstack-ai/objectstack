---
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-grid': patch
'@object-ui/react': patch
---

fix(ui): a record page beside the chat shows what the assistant changed

Clause-②: yes (widening)
Metadata-protocol: none

When the assistant changed the record on screen, the page beside the chat kept the old values until a reload, and an edit made from them was refused as a conflict. When the assistant's turn ends, the page now reads its record once more, in the background, and refreshes only when the record changed. A turn that changed nothing on the record moves nothing on the page. An open edit and typed lines are kept: the page waits until they are saved or cancelled, and saving a field over the assistant's change asks which value to keep.

New public surface, all additive:

- `@object-ui/react`: `useOpenRowEdit(recordId, underway)`, with which an editor tells the list or the record page around it that an edit is open. `createOpenRowEdits({ ofRecordPage: true })` makes a record page's own register, and `OpenRowEdits.ofRecordPage` says whose it is.
