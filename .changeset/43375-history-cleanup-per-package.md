---
'@objectstack/metadata': patch
---

fix(metadata): the metadata history cleanup keeps each package's own versions of a dashboard, report, app, page, hook, book or analytics cube

Clause-②: no
Metadata-protocol: none

When two packages each hold an item of one name, the history cleanup with a `maxVersions` limit counted the versions of both together, so enough saves of one package's item made the cleanup delete the other package's versions, and that item could no longer be rolled back to them. The limit now counts each package's versions on their own for `dashboard`, `report`, `app`, `page`, `hook`, `book` and `analytics_cube`, as it already did for skills, actions, permission sets and the other types stored per package. `getCleanupStats()` counts the same way as the delete.

A name that one package holds keeps the versions it kept before. A version saved before the platform recorded which package wrote it is counted as before: it stays while it is among the latest `maxVersions` versions of the name, whichever package saved the newer ones. Where two packages hold a name, the history table can now keep up to `maxVersions` versions for each of them.
