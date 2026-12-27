---
'@object-ui/app-shell': patch
---

fix(console): a refusal the open action dialog shows is not repeated in a toast

Clause-②: no
Metadata-protocol: none

When an action that asks for input runs from its dialog and is refused, the dialog stays open and shows the refusal in its panel. A toast used to say the same sentence at the same time: the person read it twice, a screen reader announced it twice, and on a phone the toast lay over the dialog's Confirm button until it closed. The console now raises no toast for a refusal the dialog shows, so the panel is the one place it is shown and announced. A refusal with no dialog on screen keeps its toast, and so does a toast whose sentence the dialog does not show. No metadata changed. Nothing to migrate.
