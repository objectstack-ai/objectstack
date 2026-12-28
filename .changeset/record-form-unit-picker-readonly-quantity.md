---
'@object-ui/plugin-form': patch
---

fix(plugin-form): a record form draws the unit picker for a unit field that only a read-only quantity names

Clause-②: no
Metadata-protocol: none

A `text` field that a quantity's `unitConfig.unitField` names is a unit code field, and a record form draws it as the unit picker. When the quantity was `readonly: true`, the create and edit pages drew a plain text box instead, so a person had to know that kilometres are `KMT`, and a wrong word was refused only when saving. The form asked only the fields it draws, and it does not draw a read-only quantity. Every record form layout (simple, sectioned, tabbed, wizard, modal and drawer) now asks all of the object's fields, as lists and the record page already do. The read-only quantity stays off the form, and a unit field beside a quantity that can be typed is drawn as before.
