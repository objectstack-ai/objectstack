---
'@object-ui/plugin-timeline': patch
---

Timeline: the months, row names, times and descriptions can be read in the dark theme

Clause-②: no
Metadata-protocol: none

- In a `variant: 'gantt'` timeline the month header and the column of row names kept a fixed light background in the dark theme while their text turned light, so neither could be read. Both backgrounds now follow the theme.
- The time of an entry, and the description on a horizontal timeline, were fixed greys that are too dark on a dark page. They now use the theme's text colours.
- The light theme looks the same.
