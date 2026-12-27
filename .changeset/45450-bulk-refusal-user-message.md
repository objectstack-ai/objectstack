---
'@object-ui/types': patch
'@object-ui/core': patch
'@object-ui/react': patch
'@object-ui/data-objectstack': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-detail': patch
---

fix(ui): a bulk update, a bulk delete and an undo show a refused record's reason in the server's words for the user

Clause-②: yes (widening)
Metadata-protocol: none

When a bulk update or a bulk delete met a record the server refuses, such as one locked by a pending approval, the result listed it as `RECORD_LOCKED: …`: an internal code in front of a sentence written for the reader. The server sends that sentence on its own as `userMessage`; the console dropped it on the way to the dialog.

The result now shows the refusal's `userMessage` when the server sent one, and the same text as before when it did not. This holds for a bulk update, a bulk delete, the record-by-record fallback, an undo, the built-in Delete over several selected records of a list, and the bulk delete of a related list. A hook of an app that throws a `userMessage` is shown the same way. The error CSV still keeps each failure's whole message.

- `BulkWriteRowError` (`@object-ui/types`) has a new optional `userMessage`. An adapter that has no such words leaves it out.
- `declaredUserMessage` is now exported by `@object-ui/core` too. The export of `@object-ui/react` stays and is the same function.
