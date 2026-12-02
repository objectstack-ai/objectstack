---
'@objectstack/runtime': patch
---

fix(runtime): the MCP `list_metadata_items` rows for type `package` name the package

Clause-②: no
Metadata-protocol: none

`list_metadata_items` with `type: "package"` answered one row per installed package, and every row read `{ name: null, label: null, packageId: null, draft: false }`: a package item is an installed-package record whose id and display name sit on its `manifest`, and the row read only the item's top-level `name`, `label` and owning package. A package row now reads `name` and `packageId` from `manifest.id` (the id `get_metadata_item` reads the package by, and the value `save_metadata_draft`'s `package` names) and `label` from `manifest.name`. The row keeps its four keys; rows of every other type are unchanged.
