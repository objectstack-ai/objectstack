---
'@object-ui/app-shell': patch
---

fix(app-shell): Studio's action and dataset lists name the bound object by its label

Clause-②: no
Metadata-protocol: none

The action list's Object Name column and the dataset list's Object column showed the object's machine name. They now show the object's label in the reader's language, with the machine name on the cell's tooltip, the way the report list names its dataset. The rows of one list share one read of the object catalog. An object with no label, one the catalog does not hold, and a cell drawn before the read answers keep showing the machine name.
