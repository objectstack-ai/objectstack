---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the merged metadata list files a stored row's copy under the row's package column, never under the package its body names

Clause-②: no
Metadata-protocol: none

`getMetaItems` (`GET /api/v1/meta/:type`) lays the stored rows over the items the `metadata` service lists. On a hosted kernel that service holds a copy of each stored row it read, and its `list` answers that copy's body, so a body whose `_packageId` named another package than the row's package column put the copy in that package's slot: the row was listed twice (once under its column, once under the body's package), a list scoped to the body's package (`?package=`) served it as that package's item, and a row with no package column was listed as the body's package's. A skill bound to one app could be listed as another app's skill.

The merge now reads the service's items through `listPackageBindings` when the service offers it, and files each item a stored row holds under that row's column, as the stored rows themselves are served: a row bound to one package is listed once, under it, and a row with an empty column is listed under no package. An item no stored row holds keeps the package its registration files it under. A `metadata` service without `listPackageBindings` is read as before. The binding read is kept on the footing the service keeps `list` on: one answer per type, served again while the service's change counter (`revision`) stands and for no longer than the service memoizes `list`, so a read inside an open transaction (a flow re-sync during a package move) does not wait on the stored rows each time.
