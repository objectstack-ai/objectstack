---
'@object-ui/plugin-gantt': patch
---

fix(plugin-gantt): in a right-to-left page the chart opens on its bars, and previous, next and today move it

Clause-②: no
Metadata-protocol: none

In Arabic a Gantt chart opened on the empty end of its time axis, and previous, next and today changed nothing on it: the chart measures its scroll position from the left, and a right-to-left page counts it from the right. The chart now opens on the dates it opens on in English, and the buttons, the header and the scrollbar follow. Left-to-right languages are unchanged.
