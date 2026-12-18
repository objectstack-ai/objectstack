---
'@objectstack/cli': patch
'@objectstack/objectql': patch
---

fix(cli): `os migrate security-catalog-overlays` lists only the rows the cold boot refuses, and deletes each at the address naming it

Clause-②: yes (widening)
Metadata-protocol: none

Package `crm` ships the permission set X, and package `hr` of another namespace keeps its own stored permission set X. The cold boot never refuses `hr`'s set: a permission set bound to a package of another namespace is that package's own. The step listed it anyway, as a row "the cold boot refuses", and `--apply` either deleted it (another package's own set removed) or, once a delete naming no package of such a name is refused `409`, failed on it, printed that the cold boot still refuses it, and exited 1. Beside it, the step could no longer delete a package-unbound copy of X that the boot does refuse: it deleted by the bare name, which that refusal covers, so the boot stayed refused.

Now the step judges each stored row with the cold boot's own per-row reading, exported by `@objectstack/objectql` as `findStoredSecurityCatalogRowHolders` (beside `findPackageHeldSecurityCatalogNames`), so it lists exactly the rows the boot refuses and never another namespace's own permission set. `--apply` deletes each listed row at the address that names it: a row bound to a package through the metadata delete naming that package, and a row bound to no package through the metadata repository by its own unbound binding (one history tombstone, as for a legacy plural or a capability row; no audit row). The JSON `heldBy` of a row now names the packages the boot holds that row against.

Nothing to change for an operator: run the step as before. A deployment whose only matching rows were other namespaces' own permission sets now previews nothing and exits 0.
