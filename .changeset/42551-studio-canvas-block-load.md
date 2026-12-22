---
'@object-ui/app-shell': patch
---

fix(app-shell): the Studio page editor stays on screen while a block on the canvas loads its code

Clause-②: no
Metadata-protocol: none

Opening a page that holds a form block hid the whole Studio editor for a moment while that form's field editors loaded, and a click on **Add block** (or any other control) that landed in that moment was lost: the button looked pressed and no block picker opened. The wait now stays inside the block's own card, which shows the placeholder an off-screen block already shows, and the rest of the editor stays in place and takes clicks throughout.
