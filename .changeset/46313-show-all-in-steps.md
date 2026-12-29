---
'@object-ui/components': patch
---

"Show all" on a long table no longer freezes the page.

- A table on the page that grows by more than 300 rows at once ("Show all" under a document's lines) draws the new rows 100 at a time, and the page answers in between. The words "Loading…" stand after the last drawn row until all are there. In the end every row is on the page, so find in page, row menus and ticked rows work as before. A page printed on the way has all of them, in the column widths of the rows that were there. The total row counts every line from the start.
- The columns are sized once, when the last row is there. A table that grows by less, one that opens with its rows, and a list whose cells the arrow keys move through draw as before.

Clause-②: no
Metadata-protocol: none
