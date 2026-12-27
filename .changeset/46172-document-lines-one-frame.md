---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): the lines of a document are one framed table on every record page, in the look they are edited in

Clause-②: no
Metadata-protocol: none

A related list whose relationship is a `master_detail` of the page's record is drawn as the document's lines wherever the page puts it, an authored page and a `page:section` included. Before, only a table directly in the details, or one a field group of the parent names, was drawn so, and every list was a table with a frame inside a card with a frame.

- **Lines**: the heading stands above one frame. The table has the edit grid's shaded header, 37px rows, column lines and total row, and a number column's header ends where its figures end. An empty list and a list that could not be loaded have one frame too. Where a page already drew the dense rows, they go from 33px to 37px, the height they are edited at.
- **A list that becomes lines with this change** loses its pager (kept where the server reports no count) and the "View all" at its foot. "Show all N" draws the rest in place, and the icon beside the heading opens the full list. The columns a summary field of the parent rolls up get a total. `variant: 'card'` draws no card round lines.
- **`variant: 'bare'`** still draws no card. Set on a master-detail child, it takes the lines' table, heading and total as well.
- **Any other related list**: the card is the one frame, and the table inside it runs to the card's edges. On a phone, where each row is a card, no card is drawn round them.
- On a page that cannot open the full list in a tab (an authored page), lines wider than the page scroll sideways with the first column pinned, and no column is left out.

What Edit opens is unchanged: in place for a table directly in the details, the record form dialog otherwise. Nothing to change in an app.
