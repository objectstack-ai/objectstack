---
'@object-ui/app-shell': patch
---

fix(app-shell): a wide table in an action's result dialog scrolls inside the dialog on a phone (#44801)

Clause-②: no
Metadata-protocol: none

A `resultDialog` table wider than the screen stretched the dialog's body past its edge: the last columns could not be reached, and the title and the acknowledge button moved off centre. The body now keeps the width of the dialog and the table scrolls sideways in its own box. The table in the panel an action shows before you confirm already scrolled and is unchanged.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key changes; layout only -->
