---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): a list card's percent value is plain text, and a card that follows `highlightFields` spreads into columns when it is wide

Clause-②: no
Metadata-protocol: none

A list card (the phone list, a related tab's card face) draws a percent part of its subtitle as its percentage alone, through the field's own `percentDisplay: 'plain'` face: the same number the table prints, without the table's progress bar. A formula or summary that returns a percent is drawn the same way. Before, the card drew the percent column's table cell, a progress bar plus the value, inside the subtitle line.

A card that follows the object's `highlightFields` (or a related list's card fields) now reads its own width. On a card box about 32rem wide or more (for example a record preview's related tab) the highlighted values sit in columns across the card, each column with its field label small and grey above its value, and the amount is the last column, right-aligned and bold under its field label. A text, date, select or lookup value, which the phone line shows without a label, gets its label above it in the wide column only. A zero percent or an empty value shows a grey dash in its column and is left out of the narrow phone line, so every card of the list keeps the same columns. On a phone the card keeps its wrapped subtitle line with the amount at the bottom right. Cards that do not follow `highlightFields` keep their one-line layout.
