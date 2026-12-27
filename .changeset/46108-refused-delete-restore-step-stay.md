---
'@object-ui/core': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
---

fix(ui): the refusal of a delete, a restore or a screen-flow step stays on screen until it is closed

Clause-②: yes (widening)
Metadata-protocol: none

When a delete or a restore was refused, or a step of a screen flow failed, the message that says why was gone after four seconds. It now stays until the person closes it, as the refusal of an action already does. This covers the delete of one record from a list, the record page and a related list, the "N deleted, M failed" summary of several records, a restore from the recycle bin or by Undo, emptying the recycle bin, and a screen-flow step the server refused, never answered, or that holds a value out of its bounds. Running the same thing again takes the old refusal away, and so does signing out. Success messages leave after four seconds as before.

For a host that raises its own toasts: `refusalToast(toast, run)` is a new export of `@object-ui/core`. Its `close()` takes the earlier refusal of that run away and its `raise(message)` shows one that stays; `closeStandingRefusals()` closes it too. The `toast` that `recordDelete` takes has a new optional `dismiss`. With it a refusal is raised with `duration: Infinity`; a host that passes none keeps its own time.
