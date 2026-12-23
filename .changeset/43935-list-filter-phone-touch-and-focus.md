---
'@object-ui/plugin-list': patch
---

fix(ui): a list's filter and sort panels have touch-high controls on a phone, and keyboard focus stays with the filters when one goes away

Clause-②: no
Metadata-protocol: none

On a phone, these controls of a list's filter, sort and field panels are 44 px high: the relative dates, the date boxes, the options, the text and number boxes, yes and no, the operator's button, the back arrow, the search and rows of the field list with their handle and hide button, the two sort directions, and the line that opens the advanced step. They were 24 to 32 px. Wider screens are unchanged.

When a filter goes away, keyboard focus moves to the filter that took its place, else to the last one, else to the button that adds a filter. It fell to the page, so the next Tab started at the top. This holds for a label's ×, for a filter closed before its value was complete, for Discard in a related list, and for Remove in the phone's filter sheet.

A filter's label with keyboard focus now has the ring of the buttons beside it, and the row no longer cuts that ring off at the top and bottom.
