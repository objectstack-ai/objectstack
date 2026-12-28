---
'@object-ui/components': patch
---

A `dropdown-menu`, `popover`, `tooltip` or `hover-card` block whose `trigger` is a node, such as a button, now opens beside that trigger.

Clause-②: no
Metadata-protocol: none

- Before, the opened content stood outside the page, because the block never learned which element its trigger was. A `dropdown-menu` with a button did not answer a press or a key at all, and a `tooltip` or `hover-card` with a button did not open on hover.
- When a popover or a menu closes, the focus returns to its trigger.
- A `trigger` that is a list of one text works like that text alone.
- No metadata changes.
