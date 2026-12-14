---
'@object-ui/app-shell': patch
---

fix(console): a screen flow dialog over a record page keeps its step when the page changes under it

Clause-②: no
Metadata-protocol: none

A multi-step screen flow opened from a record page now stays on the step it is on, with the values typed into it, when the page changes under the dialog: the browser's Back or Forward to another record, or any other navigation the dialog did not make.

Before, the dialog went back to the flow's first screen, with its inputs and a live Next, over a run that had already moved past it. The record page draws a loading state on every record change, and the dialog was drawn inside the page, so it was rebuilt from the step the run first paused on. Pressing Next then sent the first screen's values to a run that was already on a later step.

The record page now draws the dialog beside the page rather than inside it, so the page's own redraws no longer touch it. Following a record link on the dialog's result screen still closes the dialog and completes the run, as before. No prop or metadata changed. Nothing to migrate.
