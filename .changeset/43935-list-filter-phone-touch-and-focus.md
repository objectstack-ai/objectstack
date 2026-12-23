---
'@object-ui/plugin-list': patch
---

fix(ui): a list's filter and sort panels have touch-high controls on a phone, and keyboard focus stays with the filters when one goes away

Clause-②: no
Metadata-protocol: none

On a phone, every control of a list's filter, sort and field panels is 44 px high: the relative dates, the date boxes, the options, texts and numbers, the operator, the fields and the two sort directions. They were 28 or 32 px. Wider screens are unchanged.

When a filter goes away, keyboard focus moves to the filter that took its place, else to the last one, else to the button that adds a filter. It fell to the page, so the next Tab started at the top. This holds for a label's ×, for a filter closed before its value was complete, for Discard in a related list, and for Remove in the phone's filter sheet.
