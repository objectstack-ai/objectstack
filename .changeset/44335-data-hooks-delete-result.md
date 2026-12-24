---
'@objectstack/skills': patch
---

docs(skills): the data-hooks reference shows the result an `afterDelete` hook is passed

Clause-②: no
Metadata-protocol: none

The `result` listing of `objectstack-data`'s `references/data-hooks.md` showed `{ success: true, id: '123' }` for `afterDelete`. The engine passes `true` on a delete by id, and the deleted record, id included, is `ctx.previous`. A hook written from the page read an id that is not there.

The listing now shows `true` and points to `ctx.previous.id`. It also says the bulk (`multi`) case for both write entries: the hook runs once per matched row; on a delete `ctx.result` is unset, on an update it is that row's stored values with the payload laid over them. A hook is never passed the affected count, which only the caller receives. The `ctx.result` row of the sandbox table no longer calls the value an object.

The page stays inside its token ceiling. Nothing an author can write changes.
