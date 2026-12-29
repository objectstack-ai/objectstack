---
'@object-ui/app-shell': patch
---

feat(app-shell): the home key in an app is the ObjectOS mark, in one muted color

The key at the top left of an app, which opens the home, now shows the ObjectOS
mark instead of a grid icon. It is drawn in the muted text color of the icons
beside it, in light and in dark, and darkens or brightens with them under the
pointer. Its red dot, its name and its tooltip are as before.

A deployment that set its own logo keeps the grid icon there.

`ObjectOsMark` takes an optional `tone`: `brand`, the default, draws it as
before, and `mono` draws it in the text color around it.

Clause-②: yes (widening) — `ObjectOsMarkProps` of `@object-ui/app-shell` gains the optional `tone`
Metadata-protocol: none
