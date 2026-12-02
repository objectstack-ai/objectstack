---
'@objectstack/objectql': minor
---

feat(objectql): `ObjectQL#planReadScope` scopes a pointer column by a caller-run read of its target object, in one statement

Clause-②: yes (widening)
Metadata-protocol: none

A new public method on the engine, for in-process callers (a server door, a plugin): `planReadScope(object, target, { where, context })` answers the `$in` comparand that scopes a column of `object` to the ids of the `target` records the caller reads and `where` matches. Placed in a read's `where` on `object` under the same context, that read reaches a SQL driver as one statement, `column IN (SELECT id FROM target WHERE ...)`, with no id list read first and no cap:

```ts
const scope = await engine.planReadScope('sys_comment', 'account', { where: { status: 'open' }, context });
const threads = await engine.find('sys_comment', { where: { object_name: 'account', record_id: { $in: scope } }, context });
```

It is the planned read a single-valued nested-relation condition already runs, offered for a column that is not a declared relation (such as the platform-stamped `sys_comment.record_id`). The target is read as the caller: its object permission, row-level rules and field permissions apply, and a `where` on a field the caller cannot read is refused `PERMISSION_DENIED`, never answered empty. The outcomes are a relation condition's: the planned leaf where it is provably the same read; otherwise the ids the caller reads, refused `INVALID_FILTER` past the engine's cap of 1,000 rather than cut off; refused `INVALID_FILTER` before anything is read when the driver of `object` cannot compile the subquery (MongoDB, OData). Nothing a request can write changes: this is no filter operator and no wire key, and a JSON copy of the returned leaf placed in a `where` is refused as before.
