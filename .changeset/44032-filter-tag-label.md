---
'@object-ui/app-shell': patch
---

fix(app-shell): the filter tag on a data page names the field by its label

Clause-②: no
Metadata-protocol: none

A list opened with a filter in its address shows that filter as a tag above the list. The tag now names the field by the label the object declares, as the column header does. Before, an app with no translation for that label showed the field's API name, such as `f_checkboxes`. A translated field still shows its translation, and a filter on a key that is no field of the object, such as a path through a relation, still shows the key.
