---
'@object-ui/app-shell': patch
---

fix(studio): a list value for a lookup filter can be typed, the comma no longer disappears

Clause-②: no
Metadata-protocol: none

In the object designer, the value of a filter under a lookup or master-detail field's "Selectable records" with the operator "in" or "not in" is a comma-separated list. The box dropped each comma as it was typed, so only a pasted list worked. It now keeps the text as typed while it is edited, stores the list, and shows the stored list once it loses focus.
