---
"@object-ui/components": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

A record offers New task and New note in the search panel, and the single keys `E` (edit), `T` (new task) and `N` (new note).

Clause-②: yes (widening)
Metadata-protocol: none

- "New Task" and "New Note" stand after Edit in the panel's "This record" group, for a user who may create one and an object whose `relatedLists` names `sys_task` or `sys_note`. The form opens with the record already linked. A record page the app declares reads the definitions of the two objects for this, beside the ones it binds.
- Each key shows beside its row and in the `?` sheet, and works only while its row is offered and enabled. A key does nothing with a modifier, in a text field, while a dialog is open or during an edit. On a phone the rows show no keys.
- A record open in a drawer or a pane over the page is now the one the panel lists and the keys act on. Before, the panel listed the page under it.
- `@object-ui/components` adds the hook `useRecordActionKeys` with the type `RecordActionKey`.
- `@object-ui/i18n`: `console.shortcuts` adds `groups.record`, `editRecord`, `newTask` and `newNote` in every pack.
