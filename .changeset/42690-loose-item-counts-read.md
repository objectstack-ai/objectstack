---
'@objectstack/spec': minor
'@objectstack/rest': minor
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@objectstack/console': patch
---

perf(console): Setup's installed-apps page asks the server how many items belong to no package, instead of downloading every writable metadata type whole

Clause-②: yes (widening)
Metadata-protocol: added

A new read, `GET /api/v1/meta/_loose-counts`, answers per metadata type how many items belong to no package: `counts` holds one `{ type, count }` for every type that takes a runtime write, a zero included, and `uncounted` names each type whose list could not be built or that the caller may not list. It is declared as `GetLooseItemCountsResponseSchema` in `@objectstack/spec/api`, mounted by the REST server behind `metadata.endpoints.maintenance`, and answered in the shared `{ success, data }` envelope. A count is the number of rows the caller's own `GET /api/v1/meta/:type` list holds that are bound to no package and are not a record the platform registered, so an item the caller may not open is not in it. The read has the admission of every `/meta` route and refuses any query parameter `400 VALIDATION_ERROR`. A metadata store that is down answers `503`, never a zero.

`isLooseMetadataItem` and `isPackageLessMetadataItem`, the reading of one served item the counts and the console's "Loose" lists share, are exported from `@objectstack/spec/api` and `@objectstack/spec/browser-safe`.

The "N items belong to no package" banner on Setup's installed-apps page now asks this read once, after the page's own list has loaded. It used to read the type list and then one whole list per writable type. The banner, its numbers and its links are unchanged. A type the console hides rows of (`view`) is still read as a list when it has a loose item.

Nothing to do on upgrade.
