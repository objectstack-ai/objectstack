---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(ui): the flow designer offers Position among a notify step's recipients

Clause-②: no
Metadata-protocol: none

In the flow designer, a notification step's recipient can now be a position, picked from the list of positions. Before, an author had to choose Other and type `position:` and the position's name, and the setting "Only within the record's company", which works only with positions, had nothing to go with it. A flow that already names a position this way opens with that position picked, and saves back unchanged.
