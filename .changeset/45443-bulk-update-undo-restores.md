---
"@object-ui/plugin-grid": patch
---

fix(plugin-grid): Undo after a bulk update restores what the records held

Clause-②: no
Metadata-protocol: none

Undo after a list's bulk update took the old values from the rows on screen. When the changed field was not loaded by the list, nothing was restored and the dialog still said "Undone — Succeeded 3 / 3". When it was a lookup column, every record was refused. The run now reads the old values from the server just before its first write, so both are restored.

Undo is offered only when every old value of every updated record is known. After an undo, Retry on a record it could not restore tries that restore again instead of repeating the change, and a record that succeeded on Retry after the run is undone with the others.
