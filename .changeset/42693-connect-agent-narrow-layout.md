---
'@object-ui/app-shell': patch
---

fix(app-shell): Connect an AI Assistant stays readable with the AI side panel docked

Clause-②: no
Metadata-protocol: none

The page split into two columns and its assistant picker into six by the width of the window, not the width the page is given. With the AI side panel docked, a 1280px window leaves the page about 540px, yet the window still counted as wide: the steps were squeezed to 188px, each assistant tile to 18px (its name one character a line) and the connection address box to 24px.

The page now lays out by its own width. The Connected rail sits beside the steps only when the page is at least 56rem wide and goes under them otherwise, behind the jump bar that counts what is connected. The picker shows six tiles from 38rem of its own width, three from 19rem and two below, so every assistant name keeps to one line. The Claude way switch keeps each label whole and wraps the two segments rather than overflowing. Measured with a 420px docked panel: tiles 163px wide at 1280 and 104px at 1440, address on one line in both. Without the panel the split now follows the page's own width too, so where it falls depends on the sidebar. Measured in the browser without the panel: with the sidebar docked (the default from a 1280px window, the reader's choice below it), two columns start at a 1200px window instead of 1024px, so windows from 1024 to 1199px now show one column with the jump bar on top; with the sidebar collapsed (the default below 1280px), two columns start at 944px. The picker shows three tiles instead of six where its card is narrower than 38rem: windows of 768 to 961px and 1200 to 1329px with the sidebar docked, 944 to 1073px with it collapsed. From 1280px with the sidebar docked the page keeps its two columns as before, and the picker shows its six tiles as three by two up to a 1329px window and in one row from 1330px.
