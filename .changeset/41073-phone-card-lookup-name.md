---
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
---

Clause-②: no
Metadata-protocol: none

A list's phone card now shows the name of a person or record in its body lines and title when the view shows no column for that field. The card reads the object's highlight fields and its name field whether or not a column shows them, but the list only asked the server to resolve the references among its shown columns, so a task's assignee on the "Assigned to Me" list read as a raw user id with the unresolved marker. Both the list's fetch and the grid's own fetch now resolve those fields as well. A reference the reader is not allowed to see still shows the restricted face, not the id.
