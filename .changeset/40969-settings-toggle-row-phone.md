---
'@object-ui/console': patch
---

fix(console): a changed settings switch stays on screen on a phone

Clause-②: no
Metadata-protocol: none

On a Setup settings page, a switch row whose value was changed carries a Modified badge, the default value, Reset to default and the scope beside its label. On a phone that line did not wrap, so it pushed the switch past the right edge of the screen, where it could not be tapped. The line now wraps under the label and the switch keeps its place on the right. On a wide screen the row looks the same, with a little more room between the description and the switch.
