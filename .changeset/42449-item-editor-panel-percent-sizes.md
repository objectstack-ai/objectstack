---
'@object-ui/app-shell': patch
---

fix(studio): the item editor's inspector keeps its 22 % floor and reopens at the width an author dragged it to

Clause-②: no
Metadata-protocol: none

Studio's item editor now hands its canvas / inspector sizes to the panel library as percentages. Before, they reached it as bare numbers, which the library reads as pixels: the inspector's floor was 22 px rather than 22 % of the editor, so dragging it narrow went well past the intended floor, and an inspector width saved earlier (45 % say) reopened at 42 %, because the canvas kept a fixed 62 and the two were scaled against each other.

The canvas now takes what the inspector leaves, so a saved width reopens as saved and the default stays 62 / 38. No prop or metadata changed. Nothing to migrate.
