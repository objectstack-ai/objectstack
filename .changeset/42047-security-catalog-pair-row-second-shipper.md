---
'@objectstack/objectql': patch
'@objectstack/cli': patch
---

fix(cli): `os migrate security-catalog-overlays` no longer lists a customized permission set the cold boot does not refuse

Clause-②: no
Metadata-protocol: none

When two packages of different namespaces both ship a permission set of one name, and the customer customized it in the customization pair (`<base>.custom`) of the package registered second, the cold boot does not refuse that stored row: hydration grafts the envelope of the package the pair-scoped lookup answers, the one registered first, and keeps it only when the pair is that package's. The upgrade step judged the row by its base in either registration order, so it listed the row as held against the base, and `--apply` deleted the customization.

`findStoredSecurityCatalogRowHolders` now derives the stamp a pair's row wears the way hydration grafts it, from the same registry lookup, so the step lists exactly what the boot refuses in both registration orders. Where the base registered first, the row is listed and deleted as before. Nothing an author can write changes.
