---
'@object-ui/app-shell': patch
---

fix(setup): Save stays on the screen in the dialog that changes who sees an object's records by default

In Setup, Access Overview, the dialog that changes an object's default visibility had no height limit. On a phone or in a short window its title and its Save and Cancel buttons left the screen once a new value was chosen, and the change could not be saved. The dialog is now at most 90% of the screen tall: the title, the checkbox that confirms wider access and the buttons stay in place, and the rest scrolls as one region, which the keyboard can scroll too. When the server refuses the save, its reason scrolls into view.

Clause-②: no
Metadata-protocol: none
