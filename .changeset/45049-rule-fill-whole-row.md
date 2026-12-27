---
"@object-ui/components": patch
"@object-ui/plugin-grid": patch
---

fix(ui): a rule's fill colors the whole row of a list, and its text reads on it

Clause-②: no
Metadata-protocol: none

On the desktop table a `conditionalFormatting` rule with a background colored the row only from its first free column on: the frozen cells (checkbox, title, pinned actions) kept the table's own surface. In the dark theme the text on a pale fill stayed near white and could not be read. The fill now covers the whole row, and a rule that sets a hex or `rgb()` background and no text color gets dark or white text, whichever reads better, on the table row as on the phone's card. Status and record chips keep their own text colors on it, a neutral chip on the phone's card included. A hovered, selected or opened row shades the fill instead of hiding that state under it.
