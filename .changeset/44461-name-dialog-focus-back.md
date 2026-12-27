---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

Leaving "Save as my view" or the rename of a view of one's own, with Escape or Cancel, gives keyboard focus back to the control the dialog was opened from: the button whose menu offered the save, or the view switcher, whose menu closed as the rename opened. Focus was left on the page, so the next Tab started at the top. On a wide window the rename also opens with focus in the name; focus stayed on the view switcher behind the dialog.

An action dialog opened from a popover or a sheet that closes with it returns focus to the control the popup was opened from, instead of the last control of the page.
