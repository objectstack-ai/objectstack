---
'@object-ui/app-shell': patch
---

fix(console): Studio edits the settings of a table a field group places, and turning the table off no longer blocks the save

Clause-②: no
Metadata-protocol: none

- In Studio's field layout, the panel of a group that places a related table now edits that table's own settings: initial rows, table columns, form columns, inline edit, amount field and the reason why its rows stay editable during an approval, with the labels and help texts the object form declares. Before, no control on the page showed them.
- Setting the group's table to "None" removes these settings in the same change. They used to stay behind, and the server refused the save.
- Placing another child's table removes them too, since they describe the first child.
