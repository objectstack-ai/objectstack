---
'@object-ui/plugin-timeline': patch
---

Timeline: the title on every gantt bar can be read

Clause-②: no
Metadata-protocol: none

- A bar of a `variant: 'gantt'` timeline always wrote white text. On the yellow and green bars it reached only 1.91:1 and 2.22:1, and the other three stayed below 4.5:1. Each bar now carries the text colour that reads on its fill, at 4.5:1 or more in both themes, also under the pointer. The fills are unchanged.
- `TimelineGanttBar` sets the text colour and `TimelineGanttBarContent` takes it from the bar. If you give a bar a fill of your own through `className`, give it a text colour there too.
