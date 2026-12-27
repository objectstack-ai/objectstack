---
'@object-ui/plugin-chatbot': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-view': patch
---

fix(ui): in Arabic, the icons of the list, board, view and comment menus stand on the right side of their text

Clause-②: no
Metadata-protocol: none

In the Arabic console:

- The icons in the menus of a list row, a list cell, a board lane, a view tab and a comment stand at the row's edge with the same gap to the label as in English.
- The tick of the default view stands at the far end of its row, and the magnifier of the view manager at the start of its search box.
- The toolbar of a comment opens at the far end of the comment, clear of the author's name.
- A view tab keeps its padding and the gap to its menu button on the right sides.

A left-to-right console looks the same as before.
