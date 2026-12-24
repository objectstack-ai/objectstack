---
'@object-ui/fields': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-list': patch
'@object-ui/app-shell': patch
---

fix(ui): in Arabic, the icons, notes and texts of the lookup list, the phone's list panels, the swimlane heads, the access pages and the package page stand on the right side of their text

Clause-②: no
Metadata-protocol: none

In the Arabic console:

- A lookup field's list has its magnifier at the start of the search box, clear of the typed text.
- On a phone, the rows of the filter panel start on the right.
- On a board with swimlanes, the count and the total of a column keep their gap to its name, and the arrow of a closed lane points where the reading goes.
- On the access overview and the permission set pages, table heads stand over their column, and a note such as "adjusted" keeps its gap to the text before it.
- The icons of the package page's menus and buttons keep the same gap to the label as in English.

A left-to-right console looks the same as before.
