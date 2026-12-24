---
'@object-ui/app-shell': patch
'@object-ui/components': patch
---

fix(ui): closing a dialog returns keyboard focus to the control that opened it

Clause-②: no
Metadata-protocol: none

After Escape, the close button, cancel or confirm, focus went to the page body and the next Tab started at the top of the page. It now returns to the opener for:

- a `dialog`, `sheet` or `alert-dialog` written on a page;
- the centred dialog, full-screen dialog and side sheet that an action opens.

When the opener is no longer on the page, focus goes to its nearest control: first one after it, then one before it, in the closest container that is left. The parameter, confirmation and result dialogs of an action, which already returned focus, follow the same rule when their opener is gone.
