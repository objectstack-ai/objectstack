---
'@objectstack/cli': patch
'@objectstack/objectql': patch
---

fix(cli): `os migrate security-catalog-overlays` leaves another namespace's own permission set alone, and never sends a delete that would reach it

Clause-②: yes (widening)
Metadata-protocol: none

Package `crm` ships the permission set X, and package `hr` of another namespace keeps its own stored permission set X. The cold boot never refuses `hr`'s set: a permission set bound to a package of another namespace is that package's own. The step listed it anyway, as a row "the cold boot refuses", and `--apply` either deleted it (another package's own set removed) or, once a delete naming no package of such a name is refused `409`, failed on it, printed that the cold boot still refuses it, and exited 1. Beside it, the step could no longer delete a package-unbound copy of X that the boot does refuse: it deleted by the bare name, which that refusal covers, so the boot stayed refused.

Now the step judges each stored row with the cold boot's own per-row reading, exported by `@objectstack/objectql` as `findStoredSecurityCatalogRowHolders` (beside `findPackageHeldSecurityCatalogNames`), so it leaves alone a permission set stored for a package that declares a namespace of its own (not the holder's, not a shared one such as `base`, not the holder's customization package), unless the platform requests that name itself. A set stored for a holder's customization package is judged by its base package, whichever of two packages shipping the name registered first: where two packages of different namespaces ship the name, the set stored for the customization package of the one registered second is still listed, although the cold boot does not refuse it. `--apply` deletes each listed row that belongs to a package through the usual, audited metadata delete, naming that package. The JSON `heldBy` of a row now names the packages the boot holds that row against.

A copy of a permission set or position that belongs to no package has no package to name, and the usual delete naming no package removes that copy only while no package's own row of that name is stored; otherwise it would reach that package's row instead, or be refused. So `--apply`, once the rows that belong to a package are done, reads the stored rows of each such name again. When none that belongs to a package is left, the copy goes through the usual, audited delete. When a package's own row of that name is still stored (enabled or disabled, such as another namespace's package's own set, which the step never lists), the step never sends that delete: it removes the copy directly from the metadata store and says why under the row (JSON `reason`, naming the packages whose rows are stored). That removal leaves no entry in the metadata audit log and sends no change notification to open editors or watchers; the item's history still records it, under the step's name (`os migrate security-catalog-overlays`) and no operator's identity, as for every row the step removes. A refusal of the usual delete leaves the row in place and reports it as not deleted. A legacy plural spelling or a capability is removed directly from the store, as the step always did.

Nothing to change for an operator: run the step as before. A deployment whose only matching rows were other namespaces' own permission sets now previews nothing and exits 0.
