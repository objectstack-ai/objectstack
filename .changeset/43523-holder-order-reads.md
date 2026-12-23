---
'@objectstack/metadata-protocol': patch
'@objectstack/cli': patch
---

fix(metadata-protocol,cli): the item a package ships is served in place of a stored row that customizes nothing, whichever was loaded first

Clause-②: no
Metadata-protocol: none

The metadata reads could answer one item in two ways, by whether the package that ships it was registered before or after the environment's stored rows were loaded.

- **A page, app, agent, tool, webhook, picklist, dataset, mapping, book, hook, API endpoint or AI context pack.** The environment may not override these types, so its stored row of a name a package ships, bound to no package, customizes nothing. A read by name that names no package, its preview and the execution read now serve the package's item whichever was loaded first. Before, they served the stored row when the package came after it: installing an app that ships an agent, a tool, a webhook or a picklist on a running server left an older row of the same name in place of the installed item. A preview still serves a pending draft where one is stored.
- **The `version` beside that item is `null`** where the read publishes one. It was the version of the stored row the answer leaves out.
- **`?layers=true` at the address of a package that stores its own item under a name another package ships.** The stored item is now reported in `overlay` and `effective`, and `code` is `null`. It also stood in `code`: for a dashboard, a report or an email template in one order of loading, for a page, an app and others in both. `packageId` and `provenance` are then absent, as they already are for a stored item whose name no package ships. A `flow` and an `action` answer as before.
- **`os migrate stored-references`** prints corrected advice for a row that names no package. Where the listed packages ship the item, save the customization into the pair of the one it is for and delete the row; where none of them ships it, the row stays refused until it is deleted.

No request that was accepted is now refused, and none that was refused is now accepted.
