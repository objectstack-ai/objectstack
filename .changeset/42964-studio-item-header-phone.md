---
'@object-ui/app-shell': patch
---

fix(studio): on a phone the title and every action of a Studio item page stay on screen

Clause-②: no
Metadata-protocol: none

On a narrow column, such as a phone, the header of a Studio item page gave all its room to the actions: the title was not shown at all, and with a draft pending Save and the More menu were past the edge of the screen. The header now takes one more step when its title and its actions do not fit side by side: the actions move to a line under the title and wrap there, and the previous and next buttons stay beside the title. The title is cut with an ellipsis when it is longer than its line.

The step follows the width of the header's own column, not the screen, so it also applies to a wide window whose column is narrow. Where the title and the actions fit on one line, nothing changes.
