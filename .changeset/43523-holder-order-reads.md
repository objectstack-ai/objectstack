---
'@objectstack/metadata-protocol': patch
'@objectstack/cli': patch
---

A stored row that customizes nothing is no longer served, or versioned, in place of the item a package ships.

Clause-②: no
Metadata-protocol: none

The metadata reads could answer one item in two ways, by whether the package that ships it was registered before or after the environment's stored rows were loaded.

- **A page, an app, an agent, a tool, a webhook or another type the environment may not override.** Such a type's stored row that names no package customizes nothing. The read by name that names no package, its preview and the execution read now serve the package's own item in both orders. Before, they served the stored row when the package arrived after it: installing an app that ships an agent, a tool, a webhook or a picklist on a running server left the older row of the same name in place of the installed item. A preview still serves a pending draft where one is stored.
- **`version` beside that item is `null`.** It was the version of the stored row the read had left out.
- **`?layers=true` at a package's address.** When the package stores its own item under a name another package ships, that stored item is reported in `overlay` and `effective` only, and `code` is `null`. It also stood in `code` for some types in one order and for others in both. `packageId` and `provenance`, which describe the code layer, are then absent, as they already are for a stored item whose name no package ships. A `flow` and an `action` answer as before.
- **`os migrate stored-references`** prints corrected advice for a row that names no package. Such a row is listed when two or more packages ship the name, and the fix is to save the customization into the pair of the package it is for; where none of them ships it, the row stays refused until it is deleted.

No request that was accepted is refused, and none that was refused is accepted.
