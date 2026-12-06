---
'@objectstack/objectql': patch
'@objectstack/rest': patch
'@objectstack/client': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(recycle-bin): an overview of every deleted record whose recycle bin the admin manages, newest first, with per-object counts

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: an administrator opening Setup → Recycle bin. The page used to open empty until an object was picked; it now opens on the deleted records of every object whose recycle bin the administrator manages, with each object's count beside it in the list. The boundary is the maintainer's ruling: only objects whose bin the admin manages, unreadable objects omitted, field-level masking applied, no purge-all.

- `@objectstack/objectql`: `ObjectQL.listRecycleBinOverview({ context, limit, offset, object, admit })` answers one page of the entries of every object whose `manageRecycleBin` the caller holds (read bounds it, `modifyAllRecords` implies it), newest first, and each object's entry count, in the caller's organization. The object set is built from the caller's effective permissions before any bin read, and both reads name exactly that set; no permission resolver, or one that throws, is refused `403 PERMISSION_DENIED`. `object` narrows the entries, never the counts; `admit` narrows the set, never widens it. Served unmasked, as `listRecycleBin`. New exported types `RecycleBinOverviewOptions`, `RecycleBinOverviewResult`, `RecycleBinObjectCount`.
- `@objectstack/rest`: `GET {data}/recycle-bin` serves it, with the closed query set `limit`, `offset`, `object`. Each object's API exposure narrows the set as the per-object listing gates it (`restore`), and every snapshot row is masked by its own object's queryable fields. It is the only new door: restore, purge and empty stay per object, and there is no cross-object empty. An engine without the overview answers `501`.
- `@objectstack/client`: `recycleBin.overview({ limit, offset, object })`.
- `@object-ui/app-shell`: the Recycle bin page opens on the overview (an Object column, Restore per entry under its own object, Load more, no Empty), shows each object's count in the list, and keeps the per-object page with its Empty when an object is picked. `CatalogAssignmentPage` takes two optional props, `renderUnpicked` and `entryBadge`; a page that passes neither renders as before.
- `@object-ui/i18n`: `recycleBin.page.allTitle`, `colObject`, `overviewEmpty`, `overviewLoadFailed` and the `entryCount` count family in every pack; `recycleBin.page.subtitle` now says the page opens on every managed object's records.
