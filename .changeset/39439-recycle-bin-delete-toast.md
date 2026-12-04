---
'@object-ui/core': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(core, app-shell): the delete toast says the record went to the recycle bin; a position's Add holder leaves out people who already hold it

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who deletes one record from a list or a record page, and an administrator adding holders to a position in Setup.

- **Deleting one record now says where it went.** When the delete's answer carries a recycle-bin entry, the success toast reads `Lead "Ada" moved to the recycle bin` (and its translation in every built-in language) instead of `Lead "Ada" deleted`, for every caller. Before, only a person allowed to restore their own deletes learned anything, through the toast's Undo. Undo is unchanged: it is still offered only to that person. A delete whose answer carries no entry (a platform object, a deployment without a recycle bin, a data source that answers none) keeps the old toast, word for word. The confirm question is not changed, and the toast names no restore-until date, which the delete's answer does not carry.
- **`recordDelete.run` and the record page now always pass `onRecycleBinEntry` to `DataSource.delete`** for a one-record delete, not only when Undo can be offered. The ObjectStack adapter sends the same request either way; an adapter whose backend has no recycle bin never calls it. A batch delete is unchanged.
- **New `recordDelete.recycledText`** gives the recycle-bin sentence; two new keys, `objectActions.movedToRecycleBinNamed` and `objectActions.movedToRecycleBin`, are in every built-in language pack.
- **Setup → position → Add holder offers only people who do not hold the position yet**; the picker's title says holders are not listed, and when every member already holds it the picker stays closed and says so. This is the shape a permission set's Add user already has.
