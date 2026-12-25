---
'@object-ui/core': patch
'@object-ui/app-shell': patch
---

fix(ui): deleting one record shows a refusal in the server's words for the user

Clause-②: no
Metadata-protocol: none

When the server refused to delete one record, the message showed the refusal's technical text, such as `Record 4kTq… not found in crm_lead` for a record that someone else had already deleted. The server sends a sentence for the person beside it as `userMessage`, in their language; the console dropped it here.

A list's Delete and the record page's Delete now show the refusal's `userMessage` when the server sent one, and the same text as before when it did not. A hook of an app that throws a `userMessage` is shown the same way. A delete of several records and a related list already did this.
