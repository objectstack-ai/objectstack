---
"@object-ui/react": patch
"@object-ui/i18n": patch
"@object-ui/components": patch
"@object-ui/plugin-form": patch
"@object-ui/app-shell": patch
---

fix(ui): a save with more changed lines than the server takes says so in the user's language

Clause-②: yes (widening)
Metadata-protocol: none

A record and its lines are saved as one `POST /batch`, all or nothing, and the server takes 200 operations in one by
default. Saving more answered `400 BATCH_TOO_LARGE`, and the screen showed the server's English line "Batch too large:
201 records (max 200)". It now says how many changes the save holds, how many one save takes, that nothing was saved,
that everything entered is still there, and what to do next, in each of the Console's languages.

The same sentence is shown by the line table on a record page (`record:line_items`), by the record form with line
items, and by a record page in its edit state. The save is still refused as one unit: it is never sent in parts, so
a document is not left half saved. The numbers are the server's own.

`@object-ui/react` exports `saveTooLargeMessage(error, t)`, which returns the sentence for that refusal and `null`
for any other error.
