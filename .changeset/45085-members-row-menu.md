---
'@object-ui/app-shell': patch
---

fix(ui): every action on a position's member is in reach on a laptop

Clause-②: no
Metadata-protocol: none

In Setup, a position's Members tab drew three buttons on every row, and on a 1366 px wide laptop with the side menu open the last one, Remove, was cut off by the edge of the table. The row now draws Edit and a menu that holds Move to another position and Remove. A row with a single action, such as End early or Add again, keeps it as a button. The note column is wider, so a one-sentence note takes three lines at most. The cards on a phone are unchanged.
