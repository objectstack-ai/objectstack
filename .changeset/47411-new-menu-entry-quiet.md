---
'@object-ui/app-shell': patch
---

fix(studio): a menu entry just added to an app is not called an error before an object is picked

Clause-②: no
Metadata-protocol: none

- "Add nav item" used to draw the red validation banner at once, for the object nobody had had a chance to pick. The entry now keeps only its "Incomplete" mark until the author edits it or saves. After that the missing object is said as before. Other entries and other fields are judged as before.
