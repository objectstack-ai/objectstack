---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

Adding a menu item or a group in design mode, in a language other than the app's source language, no longer warns that its name matches nothing. The name was saved correctly all along. A menu name that belongs to no entry is still reported, and when the menu itself cannot be saved, only that reason is shown.
