---
'@object-ui/app-shell': patch
---

fix(studio): the object canvas on the metadata admin's object edit page draws a yes/no field with the control the record form draws

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator previewing an object in Setup. The object canvas drew every `boolean` and `toggle` field as a switch, while the record form draws a `boolean` field as a checkbox. The canvas now asks the same rule the form does: a `boolean` field previews a checkbox and a `toggle` field a switch.
