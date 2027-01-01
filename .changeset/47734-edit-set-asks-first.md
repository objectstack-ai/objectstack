---
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

On a permission set's page in Setup, "Edit" now asks before it drops an unsaved permission change.

Before, ticking a box without saving, then opening Edit and saving a new name, kept the name and put the box back, with no question. The page now asks as soon as Edit is pressed. Staying opens no form and keeps the change. The change is also kept when the form is opened and then cancelled.
