---
'@object-ui/app-shell': patch
---

fix(app-shell): the column inspector of a list view reads the object named on the view container

Clause-②: no
Metadata-protocol: none

In Studio, a list view that names its object only on the container (`object` beside `list`) showed every column as "(not in object)", with API names in place of labels and no type icons. The column inspector read the object of the list body alone. It now reads the object where the view's own panel does: the list body first, then the container. Only a field the object lacks is marked. No view has to change.
