---
'@object-ui/app-shell': patch
---

fix(ui): a table in an action window keeps its columns readable on a phone

A table that an action shows before it is confirmed (`preflight`) or as its answer (`resultDialog`) squeezed its columns to the width of a phone, so Chinese text stood one character a line. A short value now stays on its line, a long one wraps at a readable width, and a table wider than its box scrolls sideways with the same edge shadow as the other tables. Nothing changes on a wider screen for a table that fits.

Clause-②: no
Metadata-protocol: none
