---
'@object-ui/plugin-timeline': patch
---

fix(plugin-timeline): in a horizontal timeline each dot stands above its own date

Clause-②: no
Metadata-protocol: none

- With `variant: 'horizontal'`, a dot stands in the middle of its entry, above the date, and the line runs from one dot to the next. Before, every dot stood at the edge of its entry and the first one was cut in half.
- The dot has a row of its own, so the entries are 24 px taller.
- The vertical and Gantt layouts look the same as before.
