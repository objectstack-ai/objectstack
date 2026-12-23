---
'@object-ui/plugin-form': patch
---

fix(plugin-form): in a right-to-left language, a wizard form's progress line and arrows follow the page's direction

Clause-②: no
Metadata-protocol: none

In Arabic, the line between two steps of a wizard form now joins them. Before, it started on the outer side of a step, ran to the edge of the card and stopped short of the next step. The arrow in Next now points left and the arrow in Back points right, and the space beside an icon, a step's label and the step counter is on the correct side. Left to right nothing changes.
