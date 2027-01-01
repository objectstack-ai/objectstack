---
'@object-ui/app-shell': minor
---

feat(app-shell): in Studio, a list of record fields on a flow step is picked from the record's fields instead of typed from memory

Clause-②: no
Metadata-protocol: none

On an approval step, **Exclude Users In Fields** now gives each entry the field picker the step's other fields have. It offers the fields of the object that starts the flow, and lists the fields that can name a person first. Any other name can still be typed, and a stored name the object no longer has stays on screen and can be removed. What is stored is unchanged: a list of field names.

This holds for every list of texts in a node type's configuration schema, also one inside a repeated item, whose `items` carry an `xRef`. A plugin that publishes such a list gets the matching picker in Studio without other changes.
