---
'@object-ui/plugin-list': patch
'@object-ui/app-shell': patch
---

fix(list): a column that a view declares hidden stands among the hidden ones in View settings, and can be shown

Clause-②: no
Metadata-protocol: none

- A list view's column with `hidden: true` was listed in View settings as shown, and Show did nothing. It now stands among the hidden columns; Show draws it and Hide takes it away again. An export leaves it out while it is hidden.
- Saving the view keeps the reader's choice: a column they showed is drawn by the saved view. One that stays hidden keeps its label and width in the view.
