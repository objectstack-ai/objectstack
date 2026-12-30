---
"@object-ui/app-shell": patch
---

fix(ui): relabelling a saved field in Studio no longer renames it

Clause-②: yes (widening)
Metadata-protocol: none

A field's API name follows its label while the field is new. Studio guessed "new" from how the name is spelled, so a saved select field named `status`, a saved date field named `date`, or a saved `field_10` was renamed when somebody changed its label, and Save then removed the published field together with its data. A saved field now keeps its API name when its label changes. The name of a new field still follows its label until the first save, and the API name box still renames a saved field on purpose.

`MetadataInspectorProps` has a new optional `savedItem`: a function that returns the item as it was last loaded or saved. A host that mounts the object field inspector itself passes it to get the same protection; without it the inspector works as before.
