---
'@object-ui/components': patch
'@object-ui/app-shell': patch
---

fix(components, app-shell): a drawer at the bottom of the screen takes the keyboard focus when it opens

Clause-②: no
Metadata-protocol: none

A `drawer` component, and an action that opens its target in a bottom drawer, left the focus on the button that opened them. Pressing Tab then walked the page behind the drawer, and a screen reader stayed on that page.

The drawer now takes the focus itself when it opens, Tab and Shift+Tab stay inside it, and closing it gives the focus back to what opened it. No field in the drawer is focused at the start, so a phone does not raise its keyboard over the content.
