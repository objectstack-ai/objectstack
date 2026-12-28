---
'@object-ui/fields': patch
---

fix(ui): the buttons of a line stay in view while its grid is wider than its space

Clause-②: no
Metadata-protocol: none

- **Open row, Duplicate row and Remove row** stand at the end edge of the line grid whatever part of it is scrolled to. In a grid wider than its dialog or page they stood after the last column, out of view, and nothing said they were there. The columns pass beneath them, and a rule with a shadow marks the edge while more columns remain. In a right-to-left page they stand at the left edge. A grid that fits draws neither.
- **Scrollbar.** While the grid is wider than its space its scrollbar is drawn at rest, as a list's is.
- **Fill.** A line grid with these buttons has the page's background, so their column matches the others on any surface. In the dark theme its lines are one step darker than before in a dialog or a card, whether the grid fits or not.
- **Keyboard.** A cell reached with Tab, forward or back, is scrolled clear of the buttons, and a long text that grows out of its cell while it is edited stops short of them.
