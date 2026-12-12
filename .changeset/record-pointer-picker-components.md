---
'@object-ui/components': patch
---

feat(components): the form renderer hands a pointer-pair control its live record and its sibling writer

Clause-②: no
Metadata-protocol: none

The form renderer now gives the registered `field:record-pointer` control (the control `@object-ui/plugin-form` draws a `referenceVia` pointer pair with) the form's live values, the sibling-field writer and the data source. With them the control reads the pair's object half as the user changes it and writes both halves of the pair in one change. Every other registered widget receives exactly the props it received before.
