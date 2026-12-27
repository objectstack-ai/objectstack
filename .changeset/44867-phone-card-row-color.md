---
"@object-ui/plugin-grid": patch
---

fix(ui): the row colors of a list show on its cards on a phone

Clause-②: no
Metadata-protocol: none

A list view's `conditionalFormatting` and `rowColor` colored the table rows on a desktop, and the cards the same list draws on a phone stayed plain. Each card, in a plain and in a grouped list, now carries the style of its record's rule, with the precedence of the row: a rule's style over `rowColor`. Small text on a colored card is drawn in a color that reads on it, and a rule that sets a hex background and no text color gets dark or white text, whichever reads better. A ticked card keeps its selection border over the color.
