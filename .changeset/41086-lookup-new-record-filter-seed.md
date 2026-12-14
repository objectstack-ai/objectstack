---
'@object-ui/fields': patch
---

fix(fields): a lookup's "+ New" opens the nested create with the values its `{ $record }` filters name

Clause-②: no
Metadata-protocol: none

A lookup whose `lookupFilters` compare a field to a value of the record being edited (`{ field: 'plant', operator: 'eq', value: { $record: 'plant' } }`) now carries that value into the record its "+ New" creates. Picking a plant on a new Certification and then choosing "+ New" in its empty Production Lines dropdown opens the Production Line form with that plant already filled in, and the saved line is selected in the field. Before, only the field's `dependsOn` values were filled in, so the new line started with no plant. The one-field inline create, used where no form dialog can open, sends the same values. Only `eq` entries are carried, and an entry that resolves to nothing carries nothing.
