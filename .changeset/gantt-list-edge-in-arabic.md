---
"@object-ui/plugin-gantt": patch
---

fix(plugin-gantt): in Arabic the strip that resizes a Gantt chart's task list lies on the list's edge

Clause-②: no
Metadata-protocol: none

In a right-to-left page the task list stands on the right, but the strip kept
its distance from the left, so it lay across the timeline and a drag changed the
list's width the wrong way round. The strip now lies on the edge between the list
and the timeline, and dragging it into the timeline widens the list. Left-to-right
pages are unchanged.
