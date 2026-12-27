---
'@object-ui/app-shell': patch
'@object-ui/plugin-view': patch
---

fix(studio): nothing is saved from the preview of a view in its editor

Clause-②: no
Metadata-protocol: none

An author who edited a cell, or dragged a card, in the preview beside a view's settings in Studio really changed that record. The preview now reads the real records and refuses every write, in Design and in Preview. A cell of a view with inline editing does not open there and says that cells cannot be edited in the preview; a dragged card goes back and one sentence says nothing is saved from here.

In the running app the same view edits, drags and saves as before.
