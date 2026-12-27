---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a rollback naming no package puts a deleted item back into the package it was deleted from

Clause-②: no
Metadata-protocol: none

Save an item into a writable package, delete it, then roll it back without naming a package (`POST /api/v1/meta/:type/:name/rollback`, in process `rollbackMetaItem`). The item came back bound to no package, so the package's own list left it out. It now comes back in the package its version records, as the rollback that names the package restores it, and the answer's `message` names that package.

This covers the types whose saved versions record their package, among them `skill`, `agent`, `flow`, `dataset`, `dashboard`, `report`, `page`, `app`, `hook`, `action`, `permission` and `email_template`. A `position` or a `translation` version records no package and is restored as before, unless every package holding the name is disabled: then the rollback is refused until the package is enabled.

No rollback that was accepted is refused now, and none that was refused is accepted. The item is still restored bound to no package where:

- the version records no package: the environment's own item, or a version saved before the package was recorded;
- the package was uninstalled or disabled since, or can no longer be written to;
- the package's own checks refuse the version now, for example because the package dropped a dependency the item needs. The server log says so.

An item an earlier rollback left bound to no package is not moved. To put it into its package, delete it and roll it back once more, to a version saved in that package.
