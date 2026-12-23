---
'@object-ui/react': patch
'@object-ui/components': patch
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

A save made while the environment is still starting says so, and keeps what was typed (objectstack#43218).

- When the server answers a save with its declared "starting, nothing was executed" answer (`503` with `retryable: true` and `retryAfterSeconds`), the form stays open with every value, the save button is offered again, and a warning in the form reads: "The environment is starting up, so this save was not submitted. Everything you entered is still here. Click "Save" again in a moment." It names the form's own button ("Create", "Submit"). Nothing is sent again by itself.
- The same is said by record forms, form pages, a record page's edit mode, a field edited in place, a line items panel, a list cell, and the fill-in dialog for required fields.
- A save that got no answer (a dropped connection, a timeout), a plain `503` and every other refusal read as before: the server may have written those, or gave its own reason.
- New in `@object-ui/react`: `isNotExecutedAnswer(error)` tells that answer apart, and `notExecutedSaveMessage(error, t, { button })` returns the sentence, or `null` for any other failure. A custom save surface can ask it about the error of its write before its own error handling.
