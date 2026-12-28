---
'@objectstack/skills': patch
---

docs(skills): the data-hooks reference shows the result an `afterDelete` hook is passed

Clause-②: no
Metadata-protocol: none

The `result` listing of `objectstack-data`'s `references/data-hooks.md` showed `{ success: true, id: '123' }` for `afterDelete`. The engine passes `true` on a delete by id, and the deleted record, id included, is `ctx.previous`. A hook written from the page read an id that is not there.

The listing now shows `true` and points to `ctx.previous.id`. It also says the bulk (`multi`) case for both write entries: the hook runs once per matched row; on a delete `ctx.result` is unset, on an update it is that row's stored values with the payload laid over them. A hook is never passed the affected count, which only the caller receives. The `ctx.result` row of the sandbox table no longer calls the value an object.

The same page said the result an `afterUpdate` hook is passed carries only the fields the write touched, and told the author to query the record again. By id the engine passes the whole record after the write. The sandbox table and Gotcha 1 now say so, and say that only `ctx.input` is partial. By id the result is `null` when the update moves the row out of the caller's scope; the `afterUpdate` listing entry and the gotcha say that too, and name `ctx.previous.id` for the row. The copy-paste example reads `position_id` off `ctx.result` in place of a second query and no longer asks for `api.read`.

The page is two tokens under its former ceiling, and its ceiling is lowered to match. Nothing an author can write changes.
