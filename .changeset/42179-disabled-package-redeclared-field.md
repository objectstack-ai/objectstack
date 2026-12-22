---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a save made while a package is disabled no longer judges a field by that package's definition of it

Clause-②: no
Metadata-protocol: none

A view, form, dataset, report or dashboard that names a field added by a disabled package can still be saved, because the field is real and comes back when the package is enabled again. The save check read more than that field from the disabled package: where the package also redeclares a field the object already has, the check used the package's definition of it, while the object and every query use the owner's. A dataset summing a number field was refused `422 measure-aggregate-field-type-refused` for as long as a disabled package redeclared that field as text, and the reverse was accepted and then refused when queried.

Only the fields the disabled package alone adds are now read from it. Every field the object still serves is judged as the object serves it. A misspelt field name is refused as before, and nothing changes while the package is enabled.
