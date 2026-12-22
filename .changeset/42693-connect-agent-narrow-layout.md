---
'@object-ui/app-shell': patch
---

fix(app-shell): Connect an AI Assistant stays readable with the AI side panel docked

Clause-②: no
Metadata-protocol: none

The page split into two columns and its assistant picker into six by the width of the window, not the width the page is given. With the AI side panel docked, a 1280px window leaves the page about 540px, yet the window still counted as wide: the steps were squeezed to 188px, each assistant tile to 18px (its name one character a line) and the connection address box to 24px.

The page now lays out by its own width. The Connected rail sits beside the steps only when the page is at least 56rem wide and goes under them otherwise, behind the jump bar that counts what is connected. The picker shows six tiles from 34rem of its own width, three from 18rem and two below, so every assistant name keeps to one line. The Claude way switch keeps each label whole and wraps the two segments rather than overflowing. Measured with a 420px docked panel: tiles 163px wide at 1280 and 104px at 1440, address on one line in both. Without the panel the page looks as before.
