---
"@object-ui/plugin-form": patch
"@object-ui/plugin-detail": patch
"@object-ui/fields": patch
"@objectstack/spec": patch
---

Clause-②: no (a renderer default for one field type; no published key)
Metadata-protocol: none

An `address` field now takes the whole row on derived New and Edit forms, the way a `textarea` does, instead of one cell of a two-, three- or four-column grid where its five inputs stacked into a tall, narrow block beside empty cells. The detail view gives it the whole row too, so a record reads the address at the same width in view and edit. Inside the field, street keeps its own row and city, state, postal code and country sit four across once the field is wide (two by two when it is narrow, as before); input ids, order, values and labels are unchanged. An authored `span` or `colSpan` still wins. `location` and `geolocation` keep one cell: their editors are coordinate inputs and buttons and draw no map. The `FormFieldSchema.span` description in `@objectstack/spec` now names `address` among the types `'auto'` gives the full column count; no key, value or shape changes. (objectstack#41097)
