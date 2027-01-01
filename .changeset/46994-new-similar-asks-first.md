---
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

On a permission set's page in Setup, "New similar" and "New from this template" now ask before they drop an unsaved edit.

Before, creating the new set opened its page and the edit on the first set was gone, with no question. The page now asks as soon as the button is pressed. Staying opens no form, makes no new set and keeps the edit. An edit is also kept when the form is opened and then cancelled.
