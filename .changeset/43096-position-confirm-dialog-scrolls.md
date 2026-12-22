---
'@object-ui/app-shell': patch
---

fix(setup): Save stays on the screen in the confirm dialog of positions and permission sets, however much it has to say

The dialog that confirms a change to a position or a permission set had no height limit. With several delegated administrators losing reach, or on a phone, its title and its Save and Cancel buttons left the screen and the change could not be saved. The dialog is now at most 90% of the screen tall: the title and the buttons stay in place and everything between them scrolls as one region, which the keyboard can scroll too. A refused save scrolls its reason into view.

Clause-②: no
Metadata-protocol: none
