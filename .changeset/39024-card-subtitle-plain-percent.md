---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): a list card's percent value is plain text, and a card that follows `highlightFields` spreads into columns when it is wide

Clause-②: no
Metadata-protocol: none

A list card (the phone list, a related tab's card face) draws a percent part of its subtitle as its percentage alone, through the field's own `percentDisplay: 'plain'` face: the same number the table prints, without the table's progress bar. A formula or summary that returns a percent is drawn the same way. Before, the card drew the percent column's table cell, a progress bar plus the value, inside the subtitle line.

A card that follows the object's `highlightFields` (or a related list's card fields) now reads its own width. On a box at least `@lg` wide (for example a record preview's related tab) the highlighted values sit in columns across the card, each field label small and grey above its value, and the amount is the last column, right-aligned and bold under its field label. A zero percent shows a grey dash in its column and is left out of the narrow phone line. On a phone the card keeps its wrapped subtitle line with the amount at the bottom right. Cards that do not follow `highlightFields` are unchanged.
