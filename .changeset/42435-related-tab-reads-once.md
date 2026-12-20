---
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
---

fix(record page): a record page that opens on a related tab reads that list once

Clause-②: yes (widening)
Metadata-protocol: none

Opening a record whose page shows a related tab read the tab's list twice: the page's follow-up request asked it at a compact card's three rows, and the tab then read its own first 50 rows beside it. The follow-up now asks the list the page opens as a tab at the tab's window, and the tab draws its first rows from that answer, so each open sends one request fewer and the tab no longer competes with the follow-up on a slow link.

The page knows which tab it opens on from the address (`?related=`), or else from the tab the last open of the same object showed (a wide page opens on its first tab without the address naming it). The first open of an object after a reload still reads the tab's rows on its own. Compact cards and tab badges keep their answer.
