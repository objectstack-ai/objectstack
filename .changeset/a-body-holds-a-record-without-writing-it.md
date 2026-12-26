---
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/runtime': patch
'@objectstack/lint': patch
'@objectstack/cli': patch
---

feat(objectql,spec,runtime): a hook or action body can hold a record until its transaction ends, without writing to it

Clause-②: yes (widening)
Metadata-protocol: none

- `ctx.api.object(name).find()` and `.findOne()` take `lockRows: true`. The read waits for a transaction that is changing one of the records, answers what it stored, and makes every later writer of them wait until the body's transaction ends. Nothing is written: no update hook runs, `updated_at` does not move and the history shows no entry. A body that sent an empty `update` only to hold a record can use this instead.
- Several records are held in id order, whatever the query's order is, so two bodies that hold the same records do not deadlock. One call holds at most 500.
- Refused, never answered unlocked: without a transaction (`428 PRECONDITION_REQUIRED`), on an object outside the default datasource (`501 NOT_IMPLEMENTED`), and on a driver without row locks (the same: MongoDB, the in-memory driver, Turso's remote transport). SQLite runs the same body.
- A body needs `api.write` beside `api.read` for it (`403 INSUFFICIENT_PRIVILEGES` otherwise), and the user it runs for must be allowed to edit the record (`403 PERMISSION_DENIED` otherwise). Either way no record is held. `os build` infers the grant, and the authoring check warns when it is missing.
- In-process callers pass it to the engine as the third argument of `find` / `findOne` (`ReadLockOptions`). It is not a query key, so no request can carry it.
