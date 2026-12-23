---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a save made while a package is disabled is no longer refused over that package's definition of a field

Clause-②: no
Metadata-protocol: none

A view, form, dataset, report or dashboard that names a field added by a disabled package can still be saved, because the field is real and comes back when the package is enabled again. The save check read more than that field from the disabled package: where the package also redeclares a field the object already has, the check used the package's definition of it, while the object and every query use the owner's. A dataset summing a number field was refused `422 measure-aggregate-field-type-refused` for as long as a disabled package redeclared that field as text.

Such a field is now judged first as the object serves it. A body refused there is judged once more with the disabled package's definition, so an item saved while the package was on can still be renamed while it is off. Only a body wrong by both definitions is refused, with the refusal about the fields as served. Every body that saved before still saves, a misspelt field name is refused as before, and nothing changes while the package is enabled. A warning on the save now follows the definition that accepted the body: a kanban view grouped by a field that is text as served hears `list-view-kanban-group-field-uncategorical`, even where the disabled package makes that field a select.
