---
'@object-ui/plugin-timeline': patch
---

fix(plugin-timeline): in Arabic the bars of a timeline block stand under their own dates

Clause-②: no
Metadata-protocol: none

- With `variant: 'gantt'`, a bar is placed from the side the page reads from, as the dates above it are. Before, the dates ran from the right and the bars from the left, so a bar stood under the wrong dates.
- The dividing lines beside the row labels and the dates stand between the columns in Arabic too.
- With `variant: 'horizontal'`, the line beside an entry leads to the next entry in Arabic. Before, it led back to the one before.
- Left-to-right languages look the same as before.
