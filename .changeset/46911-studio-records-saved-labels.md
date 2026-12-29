---
'@object-ui/app-shell': patch
---

fix(app-shell): the Studio records grid shows the labels just saved

On an object's Records tab in Studio, a field just added was headed with a name
made from its API name, and a renamed field kept its old label, until the page
was reloaded. After a Save that went live the grid now reads the object again,
in place: the scroll position, the sort, the search and a cell open for editing
stay as they were. A Save the server refused changes nothing in the grid.

Clause-②: no
Metadata-protocol: none
