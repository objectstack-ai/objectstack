---
'@object-ui/core': patch
'@object-ui/react': patch
'@object-ui/components': patch
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-calendar': patch
'@object-ui/app-shell': patch
---

fix(ui): a save or delete the server crashes on says what to do, in the reader's language

Clause-②: yes (widening)
Metadata-protocol: none

- When the server crashed on a save or a delete of a record, the Console showed its fixed phrase `Internal server error`, in English in every language. The record form, the inline edit and the edit state of a record page, line items, related lists, a move on a kanban board or a calendar, the record path and the delete toast now show the sentence a crashed action shows: the action did not finish, try again, and contact the administrator if it keeps happening. A sentence the server did write, and one marked for the user, are shown as before. When the server cannot tell whether the write was stored, the sentence says to check the list before trying again.
- `@object-ui/core` and `@object-ui/react` export the reader behind it, `serverFaultMessage(err, t)`. It answers one of those sentences for such a crash, and `null` for any other failure.
