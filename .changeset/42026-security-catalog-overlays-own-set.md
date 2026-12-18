---
'@objectstack/cli': patch
'@objectstack/objectql': patch
---

fix(cli): `os migrate security-catalog-overlays` leaves another namespace's own permission set alone, and deletes each listed row at the address naming it

Clause-②: yes (widening)
Metadata-protocol: none

Package `crm` ships the permission set X, and package `hr` of another namespace keeps its own stored permission set X. The cold boot never refuses `hr`'s set: a permission set bound to a package of another namespace is that package's own. The step listed it anyway, as a row "the cold boot refuses", and `--apply` either deleted it (another package's own set removed) or, once a delete naming no package of such a name is refused `409`, failed on it, printed that the cold boot still refuses it, and exited 1. Beside it, the step could no longer delete a package-unbound copy of X that the boot does refuse: it deleted by the bare name, which that refusal covers, so the boot stayed refused.

Now the step judges each stored row with the cold boot's own per-row reading, exported by `@objectstack/objectql` as `findStoredSecurityCatalogRowHolders` (beside `findPackageHeldSecurityCatalogNames`), so it leaves alone a permission set stored for a package that declares a namespace of its own (not the holder's, not a shared one such as `base`, not the holder's customization package), unless the platform requests that name itself. A set stored for a holder's customization package is judged by its base package, whichever of two packages shipping the name registered first: where two packages of different namespaces ship the name, the set stored for the customization package of the one registered second is still listed, although the cold boot does not refuse it. `--apply` deletes each listed row through the usual, audited metadata delete, naming the row's package when it has one. The JSON `heldBy` of a row now names the packages the boot holds that row against.

One kind of row is removed another way: a copy of a permission set that belongs to no package, where another namespace's package keeps its own set of the same name. `--apply` asks the usual delete first; it refuses that copy, because without a package the name has two owners, so the step then removes the copy directly from the metadata store and says so under the row (JSON `doorRefusal`, the refusal it got). That removal leaves no entry in the metadata audit log and sends no change notification to open editors or watchers; the item's history still records it, under the step's name (`os migrate security-catalog-overlays`) and no operator's identity, as for every row the step removes. Any other refusal of the usual delete leaves the row in place and reports it as not deleted. Every other row is removed as before: through the usual delete, audited, or, for a legacy plural spelling or a capability, directly from the store as the step always did.

Nothing to change for an operator: run the step as before. A deployment whose only matching rows were other namespaces' own permission sets now previews nothing and exits 0.
