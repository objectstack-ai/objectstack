---
'@object-ui/app-shell': patch
'@object-ui/plugin-form': patch
---

fix(ui): closing a record form returns keyboard focus to the control that opened it

Clause-②: no
Metadata-protocol: none

After Escape, the close button, Cancel or a save, a record form in a dialog or a side drawer left focus on the page body, and the next Tab started at the top of the page. It now returns to the control that opened the form:

- a form opened from a menu returns to the menu's button, and one opened from a picker returns to the picker's field;
- when that control is no longer on the page, focus goes to its nearest control;
- a save that opens another page or the new record's drawer does not pull focus back.

An action's dialog that is replaced, while it is open, by one of another shape (centred by side, or side by centred) now also returns focus to the control that opened the first one.
