---
'@object-ui/app-shell': patch
---

fix(studio): the flow header drops "Off by default · review before enabling" once the flow is switched on

Clause-②: no
Metadata-protocol: none

The caption sits in the flow switch's title and in a line read to screen readers. It stayed after the switch was turned on, beside "Switched on", so the header contradicted itself. It now shows only while the flow is off; switched on, the title is the plain "turn off" hint.
