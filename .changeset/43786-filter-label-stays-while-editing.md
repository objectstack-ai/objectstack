---
'@object-ui/plugin-list': patch
---

fix(ui): changing a list filter from "Today" to your own dates no longer closes the panel after the first date

Clause-②: no
Metadata-protocol: none

A filter opened from its label on a desktop keeps the label and the open panel while its value is unfinished. Half a range filters nothing, so the filter was taken off the list at the first date, and its label took the panel with it before the second date could be typed. The label is now dashed and names the missing date ("Due: between Dec 1, 2026 – …") until both are in, and the filter keeps its place among the others. The same holds for a list whose last option is unticked and for a text that is cleared. Closing the panel with one date only removes the filter.
