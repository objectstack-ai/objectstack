---
'@object-ui/components': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

feat(components,app-shell): the desktop sidebar's menu rows and group labels are 28 px high

Clause-②: no
Metadata-protocol: none

From 768 px up, every one-line menu row and group label of an open sidebar is 28 px high, so more of the menu fits on the screen: rows were 32 px in an app's menu, the workbench and Setup, and 36 px in Studio's. Text, icons and the 4 px between rows keep their size, and a row's badge and its menu button stay centred. Editing the menu keeps the same height, and so do the grey rows drawn while the console starts. The phone's rows, the collapsed icon rail and the two-line account row do not change. The height is one rule in `@object-ui/components`' `sidebar-fixes.css`, part of the published `style.css`; nothing to change on upgrade.
