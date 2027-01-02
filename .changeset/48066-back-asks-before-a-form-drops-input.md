---
"@object-ui/app-shell": patch
"@object-ui/plugin-form": patch
---

fix(app-shell): the browser's Back asks before it closes a record form with typed input

Clause-②: yes (widening)
Metadata-protocol: none

A new or an edit form that opens over a page closed on Back with no question, and what was typed in it was gone. Back now asks *Discard changes?*, as the form's close button and Escape do. *Keep editing* leaves the form, its input and the address as they were, and the next Back asks again. With one window over another, only the top one asks. A form with nothing typed in it closes at once, as before.

`ModalForm` takes a new optional prop, `onCloseGuardChange`. It tells the host when closing the dialog would ask first, and hands it the function that puts the question. Without it nothing changes.
