---
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/objectql': minor
'@objectstack/plugin-security': minor
'@objectstack/plugin-sharing': patch
'@objectstack/lint': minor
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(security): a member deletes the records they own (`allowDeleteOwn`), and their own lines with them

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up — the permission text of `skills/` is a governed file and changes in the pull request that follows this one; `content/docs/permissions/permission-sets.mdx` carries the rule and is updated here

A new object grant, `allowDeleteOwn`, lets a person delete a record whose owner they are, and nobody else's. Unlike `allowDelete` it can be in a set every member holds. ADR-0148 D2, ADR-0090 D5.

```ts
objects: {
  crm_task: { allowRead: true, allowCreate: true, allowEdit: true, allowDeleteOwn: true, allowRestoreOwnDeleted: true },
}
```

- **The owner is the record's current `owner_id`.** Having created it, holding a share, a write depth or a queue does not count. A record without an owner, and an object without an owner column, stay with `allowDelete`.
- **One record, by its id, into the recycle bin.** A delete by filter and the permanent delete are not covered, nor is an object on an external datasource that a driver plugin serves, such as OData. `allowRestoreOwnDeleted` is the way back, and is a grant of its own.
- **The record's own `controlled_by_parent` lines go with it**, a colleague's included, and come back with it. The person must be able to edit the record. A line deleted on its own, and any other record the delete would take along, still need `allowDelete`.
- **All or nothing.** Every line, and every reference that would stop the delete, is checked before the first row is removed, so a refused delete has removed nothing, on a store without rollback too. A failure in the middle is the exception: a hook that refuses, as before, or the record given to somebody else while it is being deleted. It is rolled back where the delete is one transaction, and leaves the lines already removed gone where it is not: a database without transactions, or a record or a referring object outside the default datasource.
- `allowDelete` and `modifyAllRecords` imply it; it implies neither, so `can(object, 'delete')` and `/auth/me/permissions` answer as before. It is refused on the `'*'` entry and on a `guest` binding.

**What else says so.** `security/explain` names the grant when it denies `delete` on an object, and answers for one record by its owner. The access matrix snapshot has a `deleteOwn` column, written only when set. The position and object access readings of `ISecurityService` carry `allowDeleteOwn`. `os validate` still warns about an action that deletes as its caller, and says that the invokers may delete their own records alone.

**For a plugin that registers an engine middleware**: `registerMiddleware(fn, { judgesDelete: true })` marks one that can refuse a `delete` or narrow its rows. The engine asks the marked ones about every line before the first is removed; such a run ends in a `next()` that does nothing, so a marked middleware must not write, count or publish for a delete, before `next()` or after it. One that is not marked is asked when the row is deleted, as before.

No app has to change: nothing grants the new key until a set carries it, and a delete by a holder of `allowDelete` asks the store exactly what it asked before.
