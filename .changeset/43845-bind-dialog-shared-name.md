---
'@object-ui/app-shell': patch
---

fix(studio): the dialog that binds an agent's account keeps its Bind button on a small screen

Clause-②: no
Metadata-protocol: none

The dialog never grows taller than the window: on a small screen the list of accounts gets shorter and scrolls, so the Bind button stays on screen.
