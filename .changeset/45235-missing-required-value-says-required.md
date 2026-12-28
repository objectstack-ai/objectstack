---
'@object-ui/app-shell': patch
---

fix(ui): a required value left empty in Studio says it is required

Clause-②: no
Metadata-protocol: none

A create or edit form in Studio read "Invalid type: expected object, received undefined" for a required value that was left empty, unless the value was plain text. It now reads "This field is required." for every type: an object, a list, a choice, a fixed value or a value with several shapes, in English and Chinese. A refused save or publish that names such a value reads the same. A missing text keeps "Required text value", and a value of the wrong type keeps the sentence that names both types.
